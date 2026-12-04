'use strict';

// ═══════════════════════════════════════════════════════════════
//  ai_diagnosis.js — Analyse IA du diagnostic (Claude, API Anthropic)
//
//  Quand le boîtier a fini son diagnostic complet (branchement du câble, rescan), le
//  backend envoie à Claude : véhicule, VIN, codes défaut, freeze frame, moniteurs, valeurs
//  actuelles et autotests du mode 06. Claude renvoie un diagnostic structuré : gravité,
//  causes probables classées, vérifications à faire, pièces, conseils.
//
//  Clé : ANTHROPIC_API_KEY dans les variables d'environnement (Render > Environment).
//  Sans clé, l'analyse est désactivée et rien n'est envoyé.
//  Coût : une analyse par voiture et par état (mêmes défauts = résultat gardé), plafonnée
//  à AI_MAX_PER_HOUR / AI_MAX_PER_DAY analyses automatiques.
// ═══════════════════════════════════════════════════════════════

const { Anthropic } = require('@anthropic-ai/sdk');

const MODEL = 'claude-opus-5-5';
const MAX_PER_HOUR = Number(process.env.AI_MAX_PER_HOUR || 10);
const MAX_PER_DAY = Number(process.env.AI_MAX_PER_DAY || 30);
const SETTLE_MS = 8000;      // même état pendant 8 s : VIN décodé, véhicule renvoyé au boîtier
const KEEP_RESULTS = 30;     // résultats gardés (cache par état de la voiture)

const SYSTEM = `Tu es un diagnosticien automobile expérimenté qui assiste un mécanicien d'atelier. Tu reçois les données lues par un boîtier OBD-II branché sur la voiture : identification du véhicule, codes défaut avec leur statut et le calculateur qui les signale, freeze frame, moniteurs de préparation, valeurs actuelles et autotests du mode 06.

Croise ces données pour classer les causes probables, de la plus à la moins probable, en tenant compte de la marque, du modèle, du moteur et du carburant. Pour chaque cause, donne des vérifications concrètes à faire à l'atelier (quoi mesurer, avec quel outil, quelle valeur attendre) et les pièces concernées.

Une valeur null n'a pas été lue : ne la suppose pas ; si elle compte pour conclure, cite-la dans donnees_a_verifier. Un test du mode 06 hors limites est un indice fort, même sans code défaut. Les valeurs actuelles peuvent être lues contact mis moteur arrêté (régime 0) : tiens-en compte. Sans défaut ni anomalie, dis-le simplement et indique ce qui mérite d'être surveillé.

Réponds en français, de façon concise et directe : le mécanicien lit sur un téléphone.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['gravite', 'peut_rouler', 'resume', 'causes', 'actions_immediates', 'conseils_conduite', 'donnees_a_verifier'],
  properties: {
    gravite: { type: 'string', enum: ['aucun_probleme', 'a_surveiller', 'a_reparer', 'urgent'] },
    peut_rouler: { type: 'string', enum: ['oui', 'avec_precaution', 'non'] },
    resume: { type: 'string' },
    causes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['titre', 'probabilite', 'explication', 'verifications', 'pieces'],
        properties: {
          titre: { type: 'string' },
          probabilite: { type: 'string', enum: ['haute', 'moyenne', 'faible'] },
          explication: { type: 'string' },
          verifications: { type: 'array', items: { type: 'string' } },
          pieces: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    actions_immediates: { type: 'array', items: { type: 'string' } },
    conseils_conduite: { type: 'string' },
    donnees_a_verifier: { type: 'array', items: { type: 'string' } }
  }
};

let client = null;
let hooks = { store: null, save: () => {}, broadcast: () => {}, vehicle: () => ({}), busy: () => false };

const state = {
  status: 'idle',          // idle | waiting | running | done | error
  error: '',
  result: null,            // dernier résultat affiché
  runningKey: '',
  pendingKey: '',
  pendingSince: 0,
  autoRuns: []             // horodatage des analyses automatiques (plafond horaire / journalier)
};

function configured() {
  // ANTHROPIC_API_KEY (Render) ; AI_DIAGNOSIS=on pour un PC connecté par « ant auth login »
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.AI_DIAGNOSIS === 'on');
}

function autoEnabled() {
  return hooks.store ? hooks.store.aiAuto !== false : true;
}

function init(h) {
  hooks = { ...hooks, ...h };
  const saved = hooks.store && Array.isArray(hooks.store.aiDiagnoses) ? hooks.store.aiDiagnoses : [];
  if (saved.length) {
    state.result = saved[0];
    state.status = 'done';
  }
}

function view() {
  return {
    configured: configured(),
    auto: autoEnabled(),
    model: MODEL,
    status: configured() ? state.status : 'disabled',
    error: state.error,
    result: state.result
  };
}

function known(x) {
  return x && x !== 'Inconnu' && x !== '—' ? x : null;
}

function testLine(t) {
  const u = t.unit ? ` ${t.unit}` : (t.scaled ? '' : ' (brut)');
  return `${t.monitor} — ${t.test} : ${t.value}${u} (limites ${t.min} à ${t.max})`;
}

// Données envoyées à Claude. null = non lu par le boîtier.
function buildContext(frame, vehicle) {
  const f = frame || {};
  const v = vehicle || {};
  const m06 = Array.isArray(f.mode06) ? f.mode06 : [];
  return {
    vehicule: {
      marque: known(v.make),
      modele: known(v.model),
      annee: known(v.year),
      moteur: known(v.engine),
      carburant: v.fuel || null,
      boite: v.gearbox === 'auto' ? 'automatique' : 'manuelle',
      nombre_de_rapports: v.gears || null,
      vin: f.ecu_vin || v.vin || null,
      vin_lu_dans_la_voiture: Boolean(f.ecu_vin),
      decodage_vin_par_le_boitier: f.vin_make
        ? { constructeur: f.vin_make, pays: f.vin_country || null, annee_probable: f.vin_year }
        : null
    },
    liaison: { protocole: f.proto || null, calculateurs_qui_repondent: f.ecus ?? null },
    voyant_moteur_allume: Boolean(f.mil),
    defauts: (f.dtc || []).map((d) => ({
      code: d.code,
      statut: d.status,
      calculateur: d.ecu_name || d.ecu || null,
      origine: d.origin,
      description: d.desc || null,
      ...(d.ftb ? { type_de_defaut_uds: d.ftb } : {})
    })),
    freeze_frame: f.ff_dtc
      ? { code: f.ff_dtc, regime_tr_min: f.ff_rpm, vitesse_km_h: f.ff_spd, temp_eau_c: f.ff_tmp, charge_pct: f.ff_load }
      : null,
    moniteurs_true_si_ok: f.readiness_known
      ? {
          rates_allumage: f.sys_mis, catalyseur: f.sys_cat, sondes_o2: f.sys_o2, egr: f.sys_egr,
          evap: f.sys_evap, air_secondaire: f.sys_air, moteur_diesel: f.diesel
        }
      : 'non lus',
    valeurs_actuelles: {
      moteur_tournant: f.engine_running,
      regime_tr_min: f.rpm, vitesse_km_h: f.speed, temp_eau_c: f.temp, temp_huile_c: f.oil_temp,
      charge_pct: f.load, papillon_pct: f.tps, debit_air_g_s: f.maf, pression_admission_kpa: f.map,
      avance_deg: f.ign, correction_courte_pct: f.stft, correction_longue_pct: f.ltft,
      sonde_o2_v: f.o2, batterie_v: f.volt, carburant_pct: f.fuel_level, air_exterieur_c: f.amb_temp,
      pression_rampe_bar: f.frp
    },
    mode06: m06.length
      ? {
          tests_lus: m06.length,
          hors_limites: m06.filter((t) => !t.pass).map(testLine),
          dans_les_limites: m06.filter((t) => t.pass).map(testLine)
        }
      : 'non lu (voiture non CAN, ou autotests non disponibles)'
  };
}

// État de la voiture qui justifie une nouvelle analyse : véhicule, défauts, voyant,
// autotests hors limites. Les valeurs actuelles (qui bougent sans cesse) n'en font pas partie.
function analysisKey(frame, vehicle) {
  const f = frame || {};
  const v = vehicle || {};
  const dtcs = (f.dtc || []).map((d) => `${d.code}:${d.status}`).sort().join(',');
  const fails = (f.mode06 || []).filter((t) => !t.pass).map((t) => `${t.mid}.${t.tid}`).sort().join(',');
  return [f.ecu_vin || v.vin || '', known(v.make) || '', known(v.model) || '', known(v.engine) || '',
    dtcs, f.mil ? 'MIL' : '', fails].join('|');
}

function remember(result) {
  state.result = result;
  if (!hooks.store) return;
  const list = (hooks.store.aiDiagnoses || []).filter((r) => r.key !== result.key);
  list.unshift(result);
  hooks.store.aiDiagnoses = list.slice(0, KEEP_RESULTS);
  hooks.save();
}

function errorText(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Clé API Anthropic invalide (ANTHROPIC_API_KEY)';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Clé API sans accès à ce modèle';
  if (err instanceof Anthropic.RateLimitError) return 'Trop de demandes à l’IA : réessayez dans une minute';
  if (err instanceof Anthropic.BadRequestError) return `Requête refusée par l’API : ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return 'Serveur IA injoignable (réseau)';
  if (err instanceof Anthropic.APIError) return `Erreur de l’API (${err.status}) : ${err.message}`;
  return err && err.message ? err.message : String(err);
}

// Lance une analyse. reason : 'auto' (branchement / rescan) ou 'manuel' (bouton).
async function analyze(frame, reason) {
  if (!configured()) throw new Error('Analyse IA désactivée : ANTHROPIC_API_KEY absente');
  const vehicle = hooks.vehicle();
  const key = analysisKey(frame, vehicle);
  const context = buildContext(frame, vehicle);

  state.status = 'running';
  state.error = '';
  state.runningKey = key;
  hooks.broadcast(view());
  const started = Date.now();
  try {
    if (!client) client = new Anthropic();
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // Refus d'un filtre de sécurité : la même demande repart sur le modèle recommandé
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: `Données lues par le boîtier (JSON) :\n${JSON.stringify(context, null, 1)}` }]
    });

    if (response.stop_reason === 'refusal') throw new Error('L’IA a refusé cette analyse');
    if (response.stop_reason === 'max_tokens') throw new Error('Réponse de l’IA incomplète (trop longue)');
    const text = response.content.find((b) => b.type === 'text');
    if (!text) throw new Error('Réponse de l’IA sans texte');
    const diagnosis = JSON.parse(text.text);

    const result = {
      key,
      reason,
      created_at: new Date().toISOString(),
      duration_s: Math.round((Date.now() - started) / 1000),
      model: response.model,
      vehicle: [known(vehicle.make), known(vehicle.model), known(vehicle.year)].filter(Boolean).join(' ') || null,
      vin: context.vehicule.vin,
      dtc_codes: (frame.dtc || []).map((d) => d.code),
      mode06_failed: context.mode06.hors_limites ? context.mode06.hors_limites.length : 0,
      usage: { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens },
      diagnosis
    };
    remember(result);
    state.status = 'done';
    console.log(`[IA] Diagnostic (${reason}) : ${diagnosis.gravite} — ${result.vehicle || 'véhicule inconnu'} — ` +
      `${result.usage.input_tokens} + ${result.usage.output_tokens} jetons, ${result.duration_s} s`);
    return result;
  } catch (err) {
    state.status = 'error';
    state.error = errorText(err);
    console.warn('[IA] Analyse impossible :', state.error);
    throw err;
  } finally {
    state.runningKey = '';
    hooks.broadcast(view());
  }
}

function underQuota(now) {
  state.autoRuns = state.autoRuns.filter((t) => now - t < 24 * 3600 * 1000);
  const lastHour = state.autoRuns.filter((t) => now - t < 3600 * 1000).length;
  return lastHour < MAX_PER_HOUR && state.autoRuns.length < MAX_PER_DAY;
}

// Appelé à chaque trame du boîtier. Analyse automatique quand le boîtier a fini un
// diagnostic complet (diag_seq ≥ 1) et que l'état de la voiture est nouveau.
function onFrame(frame) {
  if (!configured() || !autoEnabled() || !frame || !frame.obd_ready) return;
  if (!(frame.diag_seq >= 1) || state.runningKey || hooks.busy()) return;
  const vehicle = hooks.vehicle();
  const key = analysisKey(frame, vehicle);
  if (state.result && state.result.key === key) return;

  // Même état déjà analysé (voiture rebranchée, défauts inchangés) : résultat gardé, sans appel
  const cached = hooks.store && (hooks.store.aiDiagnoses || []).find((r) => r.key === key);
  if (cached) {
    state.result = cached;
    state.status = 'done';
    state.error = '';
    hooks.broadcast(view());
    return;
  }

  const now = Date.now();
  if (state.pendingKey !== key) {
    state.pendingKey = key;
    state.pendingSince = now;
    if (state.status !== 'waiting') {
      state.status = 'waiting';
      hooks.broadcast(view());
    }
    return;
  }
  if (now - state.pendingSince < SETTLE_MS) return;
  if (!underQuota(now)) {
    if (state.error !== 'Plafond d’analyses automatiques atteint') {
      state.status = 'error';
      state.error = 'Plafond d’analyses automatiques atteint';
      hooks.broadcast(view());
    }
    return;
  }
  state.autoRuns.push(now);
  state.pendingKey = '';
  analyze(frame, 'auto').catch(() => {});
}

function setAuto(enabled) {
  if (hooks.store) {
    hooks.store.aiAuto = Boolean(enabled);
    hooks.save();
  }
  hooks.broadcast(view());
}

module.exports = { init, view, onFrame, analyze, setAuto, configured, buildContext, analysisKey };
