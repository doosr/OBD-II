'use strict';

// ═══════════════════════════════════════════════════════════════
//  ai_diagnosis.js — Analyse IA du diagnostic (Groq, API compatible OpenAI)
//
//  Quand le boîtier a fini son diagnostic complet (branchement du câble, rescan), le
//  backend envoie à l'IA : véhicule, VIN, codes défaut, freeze frame, moniteurs, valeurs
//  actuelles et autotests du mode 06. L'IA renvoie un diagnostic structuré : gravité,
//  causes probables classées, vérifications à faire, pièces, conseils.
//
//  Clé : GROQ_API_KEY dans les variables d'environnement (Render > Environment).
//  Modèle : GROQ_MODEL (par défaut openai/gpt-oss-120b).
//  Sans clé, l'analyse est désactivée et rien n'est envoyé.
//  Coût / quota : une analyse par voiture et par état (mêmes défauts = résultat gardé),
//  plafonnée à AI_MAX_PER_HOUR / AI_MAX_PER_DAY analyses automatiques.
// ═══════════════════════════════════════════════════════════════

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const TIMEOUT_MS = 90000;
const MAX_OUTPUT_TOKENS = Number(process.env.AI_MAX_OUTPUT_TOKENS || 4096);   // raisonnement + réponse
const EFFORT = ['low', 'medium', 'high'].includes(process.env.AI_REASONING_EFFORT) ? process.env.AI_REASONING_EFFORT : 'medium';
const MAX_PER_HOUR = Number(process.env.AI_MAX_PER_HOUR || 10);
const MAX_PER_DAY = Number(process.env.AI_MAX_PER_DAY || 30);
const SETTLE_MS = 8000;      // même état pendant 8 s : VIN décodé, véhicule renvoyé au boîtier
const KEEP_RESULTS = 30;     // résultats gardés (cache par état de la voiture)

const SYSTEM = `Tu es un diagnosticien automobile expérimenté qui assiste un mécanicien d'atelier. Tu reçois les données lues par un boîtier OBD-II branché sur la voiture : identification du véhicule, codes défaut avec leur statut et le calculateur qui les signale, freeze frame, moniteurs de préparation, valeurs actuelles et autotests du mode 06.

Croise ces données pour classer les causes probables, de la plus à la moins probable, en tenant compte de la marque, du modèle, du moteur et du carburant. Pour chaque cause, donne des vérifications concrètes à faire à l'atelier (quoi mesurer, avec quel outil, quelle valeur attendre) et les pièces concernées.

Ne cite que les chiffres présents dans les données ; pour une valeur de référence (résistance, pression…), dis qu'elle est à confirmer dans la documentation constructeur. Un ralenti de 650 à 900 tr/min est normal. Écris les pièces en clair (« Bobine d'allumage cylindre 1 »). Une valeur null n'a pas été lue : ne la suppose pas ; si elle compte pour conclure, cite-la dans donnees_a_verifier. Un test du mode 06 hors limites est un indice fort, même sans code défaut. Les valeurs actuelles peuvent être lues contact mis moteur arrêté (régime 0) : tiens-en compte. Sans défaut ni anomalie, dis-le simplement et indique ce qui mérite d'être surveillé.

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
  return Boolean(process.env.GROQ_API_KEY);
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

// Données envoyées à l'IA. null = non lu par le boîtier.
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
      boite: v.gearbox === 'cvt' ? 'variation continue (CVT)' : v.gearbox === 'auto' ? 'automatique' : 'manuelle',
      nombre_de_rapports: v.gears || null,
      vin: f.ecu_vin || v.vin || null,
      vin_lu_dans_la_voiture: Boolean(f.ecu_vin),
      kilometrage_km: f.odometer ?? null,   // compteur lu dans la voiture (01 A6), null si non disponible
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
      avance_deg: f.ign, correction_carburant_court_terme_pct: f.stft, correction_carburant_long_terme_pct: f.ltft,
      sonde_o2_v: f.o2, batterie_v: f.volt, niveau_reservoir_pct: f.fuel_level, air_exterieur_c: f.amb_temp,
      pression_rampe_bar: f.frp
    },
    mode06: m06.length
      ? {
          tests_lus: m06.length,
          hors_limites: m06.filter((t) => !t.pass).map(testLine),
          // tests bons : 24 au plus, pour rester sous la limite de jetons par minute de Groq
          dans_les_limites: m06.filter((t) => t.pass).slice(0, 24).map(testLine)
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

class GroqError extends Error {
  constructor(status, body) {
    const e = (body && body.error) || {};
    super(e.message || `HTTP ${status}`);
    this.status = status;
    this.code = e.code || '';
  }
}

function errorText(err) {
  if (err instanceof GroqError) {
    if (err.status === 401) return 'Clé API Groq invalide (GROQ_API_KEY)';
    if (err.status === 403) return 'Clé API Groq sans accès à ce modèle';
    if (err.status === 404) return `Modèle inconnu chez Groq : ${MODEL} (GROQ_MODEL)`;
    if (err.status === 413) return 'Demande trop longue pour la limite Groq (jetons par minute) : réessayez dans une minute';
    if (err.status === 429) return 'Quota Groq atteint : réessayez dans une minute';
    if (err.status === 400) return `Requête refusée par Groq : ${err.message}`;
    if (err.status >= 500) return `Groq indisponible (${err.status}) : réessayez plus tard`;
    return `Erreur Groq (${err.status}) : ${err.message}`;
  }
  return err && err.message ? err.message : String(err);
}

// Un appel à l'API Chat Completions de Groq. responseFormat : json_schema strict, ou json_object.
async function callGroq(messages, responseFormat) {
  const body = {
    model: MODEL,
    messages,
    temperature: 0.2,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    response_format: responseFormat,
    // gpt-oss raisonne avant de répondre (AI_REASONING_EFFORT : low, medium, high)
    ...(/^openai\/gpt-oss/.test(MODEL) ? { reasoning_effort: EFFORT } : {})
  };
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new Error('L’IA n’a pas répondu à temps');
    throw new Error('Serveur IA injoignable (réseau)');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new GroqError(res.status, json);
  if (!json || !Array.isArray(json.choices) || !json.choices[0]) throw new Error('Réponse de l’IA illisible');
  return json;
}

// Demande le diagnostic : sortie structurée stricte (schéma imposé). Si le modèle ne la gère
// pas, ou si sa réponse sort du schéma (erreur 400), nouvel essai en mode JSON simple.
async function requestDiagnosis(context) {
  const user = { role: 'user', content: `Données lues par le boîtier (JSON) :\n${JSON.stringify(context, null, 1)}` };
  try {
    return await callGroq(
      [{ role: 'system', content: SYSTEM }, user],
      { type: 'json_schema', json_schema: { name: 'diagnostic', strict: true, schema: SCHEMA } }
    );
  } catch (err) {
    if (!(err instanceof GroqError) || err.status !== 400) throw err;
    console.warn(`[IA] Sortie structurée refusée (${err.code || err.message}) : nouvel essai en mode JSON simple`);
    const system = `${SYSTEM}\n\nRéponds uniquement par un objet JSON conforme à ce schéma JSON :\n${JSON.stringify(SCHEMA)}`;
    return callGroq([{ role: 'system', content: system }, user], { type: 'json_object' });
  }
}

const strOr = (x, d = '') => (typeof x === 'string' ? x : d);
const strList = (x) => (Array.isArray(x) ? x.filter((s) => typeof s === 'string') : []);
const oneOf = (x, list, d) => (list.includes(x) ? x : d);

// Remet la réponse au format attendu par l'application (utile en mode JSON simple).
function normalizeDiagnosis(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('Réponse de l’IA hors format');
  const p = SCHEMA.properties;
  const pc = p.causes.items.properties;
  return {
    gravite: oneOf(d.gravite, p.gravite.enum, 'a_surveiller'),
    peut_rouler: oneOf(d.peut_rouler, p.peut_rouler.enum, 'avec_precaution'),
    resume: strOr(d.resume),
    causes: (Array.isArray(d.causes) ? d.causes : []).filter((c) => c && typeof c === 'object').map((c) => ({
      titre: strOr(c.titre, 'Cause'),
      probabilite: oneOf(c.probabilite, pc.probabilite.enum, 'moyenne'),
      explication: strOr(c.explication),
      verifications: strList(c.verifications),
      pieces: strList(c.pieces)
    })),
    actions_immediates: strList(d.actions_immediates),
    conseils_conduite: strOr(d.conseils_conduite),
    donnees_a_verifier: strList(d.donnees_a_verifier)
  };
}

// Lance une analyse. reason : 'auto' (branchement / rescan) ou 'manuel' (bouton).
async function analyze(frame, reason) {
  if (!configured()) throw new Error('Analyse IA désactivée : GROQ_API_KEY absente');
  const vehicle = hooks.vehicle();
  const key = analysisKey(frame, vehicle);
  const context = buildContext(frame, vehicle);

  state.status = 'running';
  state.error = '';
  state.runningKey = key;
  hooks.broadcast(view());
  const started = Date.now();
  try {
    const response = await requestDiagnosis(context);
    const choice = response.choices[0];
    if (choice.finish_reason === 'length') throw new Error('Réponse de l’IA incomplète (trop longue)');
    const content = choice.message && choice.message.content;
    if (!content) throw new Error('Réponse de l’IA vide');
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error('Réponse de l’IA illisible (JSON invalide)');
    }
    const diagnosis = normalizeDiagnosis(parsed);
    const usage = response.usage || {};

    const result = {
      key,
      reason,
      created_at: new Date().toISOString(),
      duration_s: Math.round((Date.now() - started) / 1000),
      model: response.model || MODEL,
      vehicle: [known(vehicle.make), known(vehicle.model), known(vehicle.year)].filter(Boolean).join(' ') || null,
      vin: context.vehicule.vin,
      dtc_codes: (frame.dtc || []).map((d) => d.code),
      mode06_failed: context.mode06.hors_limites ? context.mode06.hors_limites.length : 0,
      usage: { input_tokens: usage.prompt_tokens || 0, output_tokens: usage.completion_tokens || 0 },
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
