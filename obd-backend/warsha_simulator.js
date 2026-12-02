/**
 * warsha_simulator.js — Simulateur dédié à Warsha (Supabase rpc/push_obd_data)
 *
 * Envoie exactement ce que le boîtier ESP32 envoie (mêmes champs, mêmes règles) :
 *  - une lecture par seconde, valeurs brutes (Warsha fait toute l'analyse) ;
 *  - null pour une valeur que la voiture ne fournit pas, jamais 0 ;
 *  - "dtc" toujours un tableau ;
 *  - un dernier envoi rpm 0 / speed 0 à l'arrêt du moteur, puis plus rien.
 * N'écrit dans aucune table : uniquement rpc/push_obd_data.
 * Indépendant de l'ancien simulateur (/api/obd/simulator), qui ne suit pas ce format.
 *
 * ⚠ WARSHA_DEVICE_SECRET peut être celui du boîtier de la voiture de test :
 *   ne jamais faire tourner ce simulateur et le boîtier en même temps.
 *
 * Ligne de commande (depuis obd-backend/) :
 *   node warsha_simulator.js                      trajet complet (~5 min) puis arrêt moteur
 *   node warsha_simulator.js --dry --once         affiche une lecture, n'envoie rien
 *   node warsha_simulator.js --once               envoie une seule lecture (test du secret)
 *   node warsha_simulator.js --scenario misfire   trajet avec ratés d'allumage (P0300, P0301)
 *   Options : --scenario trip|idle|misfire|overheat   --fuel diesel|petrol
 *             --loop (trajet en boucle)   --minutes N (durée max)   --dry   --once
 *   Ctrl+C : envoi final rpm 0 (arrêt moteur) puis sortie.
 *
 * API (server.js) : GET  /api/warsha-sim
 *                   POST /api/warsha-sim  { enabled, scenario, fuel, loop, minutes }  (x-admin-token)
 *
 * Variables d'environnement (.env) :
 *   WARSHA_DEVICE_SECRET   secret de l'appareil dans Warsha (obligatoire, sauf --dry)
 *   WARSHA_SUPABASE_URL    défaut : SUPABASE_URL
 *   WARSHA_SUPABASE_ANON   défaut : SUPABASE_ANON_KEY
 *   WARSHA_VIN             VIN de la voiture de test (sinon null)
 *   WARSHA_MAKE / WARSHA_MODEL / WARSHA_YEAR / WARSHA_ENGINE   (sinon "Inconnu", ignoré par Warsha)
 */
'use strict';

const SCENARIOS = ['trip', 'idle', 'misfire', 'overheat'];
const FUELS = ['diesel', 'petrol'];

const PERIOD_MS = 1000;          // groupe rapide + envoi
const SLOW_EVERY = 10;           // groupe lent : toutes les 10 lectures
const HTTP_TIMEOUT_MS = 5000;

// Véhicules types : régime par km/h pour chaque rapport (1 à 5)
const CARS = {
  petrol: { idle: 800, upshift: 2700, downshift: 1300, k: [0, 125, 70, 46, 34, 27], disp: 1.6, protocol: 'CAN 11b/500k' },
  diesel: { idle: 820, upshift: 2300, downshift: 1250, k: [0, 112, 62, 40, 30, 24], disp: 1.9, protocol: 'CAN 11b/500k' }
};

// Trajet : 'hold' = vitesse stable N s, 'to' = vers une vitesse à 'rate' km/h par seconde
const DRIVE = [
  { hold: 20, label: 'ralenti après démarrage' },
  { to: 50, rate: 2.5, label: 'démarrage' },
  { hold: 25, label: 'ville 50 km/h' },
  { to: 30, rate: 2, label: 'ralentissement' },
  { to: 63, rate: 11, label: 'accélération brusque' },     // ≈ 3 m/s²
  { to: 90, rate: 2, label: 'insertion route' },
  { hold: 40, label: 'route 90 km/h' },
  { to: 45, rate: 14, label: 'freinage brusque' },         // ≈ 3,9 m/s²
  { to: 0, rate: 3, label: 'arrêt' },
  { hold: 15, label: 'feu rouge' },
  { to: 70, rate: 2.2, label: 'redémarrage' },
  { hold: 30, label: 'route 70 km/h' },
  { to: 0, rate: 2.5, label: 'arrivée' },
  { hold: 10, label: 'ralenti avant arrêt' }
];

// ─── État (une seule simulation à la fois) ───────────────────
let sim = null;
const logLines = [];

function log(msg) {
  const line = `[WARSHA-SIM] ${new Date().toLocaleTimeString('fr-FR')} ${msg}`;
  console.log(line);
  logLines.push(line);
  if (logLines.length > 30) logLines.shift();
}

function config() {
  return {
    url: String(process.env.WARSHA_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    anon: process.env.WARSHA_SUPABASE_ANON || process.env.SUPABASE_ANON_KEY || '',
    secret: process.env.WARSHA_DEVICE_SECRET || '',
    vin: (process.env.WARSHA_VIN || '').toUpperCase(),
    make: process.env.WARSHA_MAKE || 'Inconnu',
    model: process.env.WARSHA_MODEL || 'Inconnu',
    year: process.env.WARSHA_YEAR || 'Inconnu',
    engine: process.env.WARSHA_ENGINE || 'Inconnu'
  };
}

function maskSecret(s) {
  return s && s.length > 10 ? `${s.slice(0, 4)}…${s.slice(-4)}` : (s ? '…' : '');
}

const noise = (amp) => (Math.random() * 2 - 1) * amp;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Arrondi à la résolution du capteur, comme le boîtier ; null reste null
function r(v, decimals) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** decimals;
  return Math.round(v * p) / p;
}

// ─── Corps envoyé à Warsha (même format que l'ESP32) ─────────
function buildBody(reading, cfg) {
  return {
    p_secret: cfg.secret,
    p_data: {
      rpm: r(reading.rpm, 0),
      speed: r(reading.speed, 0),
      tps: r(reading.tps, 1),
      load: r(reading.load, 1),
      maf: r(reading.maf, 2),
      temp: r(reading.temp, 0),
      volt: r(reading.volt, 2),
      map: r(reading.map, 0),
      ign: r(reading.ign, 1),
      stft: r(reading.stft, 1),
      ltft: r(reading.ltft, 1),
      o2: r(reading.o2, 3),
      fuel_level: r(reading.fuel_level, 1),
      oil_temp: r(reading.oil_temp, 0),
      ambient_temp: r(reading.ambient_temp, 0),
      fuel_rail: r(reading.fuel_rail, 1),
      ff_rpm: r(reading.ff.rpm, 0),
      ff_spd: r(reading.ff.spd, 0),
      ff_tmp: r(reading.ff.tmp, 0),
      ff_load: r(reading.ff.load, 1),
      sys_mis: reading.sys.mis,
      sys_cat: reading.sys.cat,
      sys_o2: reading.sys.o2,
      sys_egr: reading.sys.egr,
      obd_ready: true,
      dtc: [...reading.dtc],
      vin: cfg.vin.length === 17 ? cfg.vin : null,
      protocol: reading.protocol,
      make: cfg.make,
      model: cfg.model,
      year: cfg.year,
      engine: cfg.engine,
      ts: reading.ts
    }
  };
}

// ─── Physique simplifiée ─────────────────────────────────────
function currentStep() {
  return sim.steps[sim.stepIdx];
}

function nextStep() {
  sim.stepIdx++;
  sim.stepT = 0;
  if (sim.stepIdx >= sim.steps.length && sim.loop) sim.stepIdx = 1;   // en boucle : sans le ralenti à froid
}

// Avance d'une seconde ; renvoie l'accélération (km/h par seconde)
function move() {
  const st = currentStep();
  if (!st) return 0;
  if (st.hold !== undefined) {
    sim.stepT++;
    if (sim.stepT >= st.hold) nextStep();
    return 0;
  }
  const diff = st.to - sim.speed;
  const dv = Math.sign(diff) * Math.min(Math.abs(diff), st.rate);
  sim.speed = Math.max(0, sim.speed + dv);
  if (Math.abs(st.to - sim.speed) < 0.01) nextStep();
  return dv;
}

function updateGear(car, a) {
  sim.shifting = false;
  const braking = a < 0;
  if (sim.speed < 2 || (braking && sim.speed < 15)) {   // à l'arrêt, ou embrayage enfoncé en fin de freinage
    sim.gear = 0;
    return;
  }
  if (sim.gear === 0) sim.gear = braking ? 2 : 1;
  const rpmIn = (g) => sim.speed * car.k[g];
  // En freinant : on rétrograde plus tard et jamais en 1re
  const down = braking ? 1000 : car.downshift;
  const minGear = braking ? 2 : 1;
  if (sim.gear < 5 && rpmIn(sim.gear) > car.upshift) { sim.gear++; sim.shifting = true; }
  else if (sim.gear > minGear && rpmIn(sim.gear) < down) { sim.gear--; sim.shifting = true; }
}

function readFast(a) {
  const car = CARS[sim.fuel];
  updateGear(car, a);

  let rpm = sim.gear === 0 ? car.idle : Math.max(car.idle, sim.speed * car.k[sim.gear]);
  if (sim.shifting) rpm = (rpm + sim.prevRpm) / 2;              // passage de rapport
  rpm += sim.scenario === 'misfire' && sim.gear === 0 ? noise(120) : noise(20);
  sim.prevRpm = rpm;

  let tps, load;
  if (sim.shifting)       { tps = 0; load = 8; }
  else if (a > 0.3)       { tps = clamp(12 + a * 7, 0, 90); load = clamp(40 + a * 6 + sim.speed * 0.1, 0, 98); }
  else if (a < -0.3)      { tps = 0; load = sim.speed > 15 ? 4 : 18; }   // frein moteur, injection coupée
  else if (sim.speed < 2) { tps = 0; load = 21 + noise(1.5); }            // ralenti
  else                    { tps = 10 + sim.speed * 0.08 + noise(1); load = 24 + sim.speed * 0.22 + noise(2); }

  // Débit d'air : cylindrée × régime × remplissage (diesel : pas de papillon, turbo)
  const ve = sim.fuel === 'diesel' ? 0.9 + (load / 100) * 0.6 : 0.12 + (load / 100) * 0.85;
  const maf = (rpm / 120) * car.disp * ve * 1.184;

  return { rpm, speed: sim.speed, tps, load, maf };
}

function readSlow(fast) {
  const diesel = sim.fuel === 'diesel';
  const target = sim.scenario === 'overheat' && sim.tick > 60 ? 114 : 90;
  sim.temp += (target - sim.temp) * (target > 100 ? 0.12 : 0.08);
  sim.fuelLevel = Math.max(5, sim.fuelLevel - 0.08);
  sim.slow = {
    temp: sim.temp,
    volt: 14.1 + noise(0.1),
    map: diesel ? 100 + Math.max(0, fast.load - 25) * 1.2 : 30 + fast.load * 0.7,   // diesel : pression atmo. + turbo
    ign: diesel ? null : 8 + (fast.rpm / 1000) * 6 - fast.load * 0.1,   // souvent absent sur diesel
    stft: (sim.scenario === 'misfire' ? 8 : 0) + noise(2),
    ltft: -2.3,
    o2: diesel ? null : 0.45 + noise(0.38),
    fuel_level: sim.fuelLevel,
    oil_temp: sim.temp + 3,
    ambient_temp: 24,
    fuel_rail: diesel ? 25000 + fast.load * 900 : null
  };
}

function faults() {
  if (sim.scenario === 'misfire') {
    sim.dtc = ['P0300', 'P0301'];
    sim.sys.mis = false;
    if (!sim.ff.rpm) sim.ff = { rpm: 780, spd: 0, tmp: 86, load: 31 };
  } else if (sim.scenario === 'overheat' && sim.temp > 105 && !sim.dtc.length) {
    sim.dtc = ['P0217'];
    sim.ff = { rpm: sim.prevRpm, spd: sim.speed, tmp: sim.temp, load: 60 };
    log('Défaut P0217 (surchauffe) enregistré — freeze frame figé');
  }
}

function reading(fast) {
  return {
    ...fast,
    ...sim.slow,
    ff: sim.ff,
    sys: sim.sys,
    dtc: sim.dtc,
    protocol: CARS[sim.fuel].protocol,
    ts: Date.now()
  };
}

// ─── Envoi : jamais de file, la lecture la plus récente remplace celle en attente ─
async function post(body, s) {
  const sim = s;   // la simulation de cet envoi (pas celle qui a pu démarrer depuis)
  const cfg = sim.cfg;
  const t0 = Date.now();
  try {
    const res = await fetch(`${cfg.url}/rest/v1/rpc/push_obd_data`, {
      method: 'POST',
      headers: {
        apikey: cfg.anon,
        Authorization: `Bearer ${cfg.anon}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    });
    const ms = Date.now() - t0;
    sim.stats.lastCode = res.status;
    if (res.ok) {
      sim.stats.ok++;
      const d = body.p_data;
      log(`✓ HTTP ${res.status} en ${ms} ms | ${sim.label} | rpm ${d.rpm} km/h ${d.speed} rapport ${sim.gear || 'N'}`);
      return;
    }
    const text = await res.text();
    sim.stats.failed++;
    sim.stats.lastError = text.slice(0, 300);
    if (/Unknown device secret/i.test(text)) {
      sim.stats.unknownSecret++;
      log(`✗ HTTP ${res.status} : secret ${maskSecret(cfg.secret)} inconnu de Warsha (WARSHA_DEVICE_SECRET)`);
      if (sim.stats.unknownSecret >= 3) stop('secret inconnu de Warsha', false);
    } else {
      log(`✗ HTTP ${res.status} — corps refusé : ${text.slice(0, 300)}`);
      log(`  Corps envoyé : ${JSON.stringify({ ...body, p_secret: maskSecret(body.p_secret) })}`);
    }
  } catch (err) {
    sim.stats.failed++;
    sim.stats.lastError = err.message;
    log(`✗ Réseau : ${err.message} — lecture abandonnée`);
  }
}

function send(body, s = sim) {
  s.stats.built++;
  if (s.dry) {
    console.log(JSON.stringify({ ...body, p_secret: maskSecret(body.p_secret) || '(WARSHA_DEVICE_SECRET non défini)' }, null, 2));
    return;
  }
  if (s.inFlight) {
    if (s.pending) s.stats.replaced++;
    s.pending = body;
    return;
  }
  s.inFlight = post(body, s).finally(() => {
    s.inFlight = null;
    if (s.pending) {
      const next = s.pending;
      s.pending = null;
      s.stats.built--;            // déjà comptée
      send(next, s);
    }
  });
}

// Attend la fin de l'envoi en cours et de celui en attente
async function drain(s) {
  while (s.inFlight) await s.inFlight.catch(() => {});
}

// ─── Boucle ──────────────────────────────────────────────────
function tick() {
  if (!sim || !sim.active) return;
  const step = currentStep();
  const overTime = sim.maxTicks && sim.tick >= sim.maxTicks;
  if (!step || overTime) {
    stop(overTime ? 'durée atteinte' : 'fin du trajet', true);
    return;
  }
  sim.label = step.label;
  const a = move();
  const fast = readFast(a);
  if (sim.tick % SLOW_EVERY === 0) readSlow(fast);
  faults();
  sim.last = reading(fast);
  send(buildBody(sim.last, sim.cfg));
  sim.tick++;
  if (sim.once) stop('lecture unique', false);
}

/**
 * Démarre une simulation. Lève une erreur si la configuration est incomplète.
 * options : { scenario, fuel, loop, minutes, dry, once }
 */
function start(options = {}) {
  if (sim && sim.active) throw new Error('Simulateur Warsha déjà en cours');
  const scenario = options.scenario || 'trip';
  const fuel = options.fuel || 'diesel';
  if (!SCENARIOS.includes(scenario)) throw new Error(`Scénario inconnu : ${scenario} (${SCENARIOS.join(', ')})`);
  if (!FUELS.includes(fuel)) throw new Error(`Carburant inconnu : ${fuel} (${FUELS.join(', ')})`);

  const cfg = config();
  const dry = Boolean(options.dry);
  if (!dry) {
    if (!cfg.secret) throw new Error('WARSHA_DEVICE_SECRET non défini (.env ou variables d\'environnement)');
    if (!cfg.url || !cfg.anon) throw new Error('URL ou clé Supabase manquante (WARSHA_SUPABASE_URL / SUPABASE_URL, WARSHA_SUPABASE_ANON / SUPABASE_ANON_KEY)');
  }

  const minutes = Number(options.minutes) || 0;
  const loop = Boolean(options.loop);
  let steps;
  if (scenario === 'idle') {
    steps = [{ hold: loop ? Infinity : (minutes || 3) * 60, label: 'ralenti' }];
  } else {
    steps = DRIVE.slice();
  }

  let done;
  sim = {
    active: true,
    scenario, fuel, loop, dry,
    once: Boolean(options.once),
    cfg,
    steps, stepIdx: 0, stepT: 0,
    maxTicks: minutes > 0 && scenario !== 'idle' ? minutes * 60 : 0,
    tick: 0, speed: 0, gear: 0, prevRpm: CARS[fuel].idle, shifting: false,
    temp: 62, fuelLevel: 62,
    slow: {},
    dtc: [],
    sys: { mis: true, cat: true, o2: true, egr: true },
    ff: { rpm: null, spd: null, tmp: null, load: null },
    label: '',
    last: null,
    inFlight: null, pending: null,
    stats: { built: 0, ok: 0, failed: 0, replaced: 0, unknownSecret: 0, lastCode: null, lastError: null },
    startedAt: new Date().toISOString(),
    finished: new Promise((resolve) => { done = resolve; })
  };
  sim.resolveFinished = done;

  log(`Démarrage : scénario ${scenario}, ${fuel === 'diesel' ? 'diesel' : 'essence'}${loop ? ', en boucle' : ''}` +
      `${dry ? ', SANS ENVOI (--dry)' : `, secret ${maskSecret(cfg.secret)}`}`);
  if (!dry) log('⚠ Ne pas faire tourner le boîtier de la voiture de test en même temps (même secret)');

  tick();
  if (sim && sim.active) sim.timer = setInterval(tick, PERIOD_MS);
  return status();
}

/**
 * Arrête la simulation. engineOff = envoi final rpm 0 / speed 0 (arrêt moteur), comme le boîtier.
 */
function stop(reason = 'arrêt demandé', engineOff = true) {
  if (!sim || !sim.active) return status();
  const s = sim;
  s.active = false;
  if (s.timer) clearInterval(s.timer);
  s.timer = null;

  if (engineOff && s.last) {
    const final = { ...s.last, rpm: 0, speed: 0, ts: Date.now() };
    s.label = 'arrêt moteur';
    send(buildBody(final, s.cfg), s);
  }
  drain(s).then(() => {
    log(`Arrêt (${reason})${engineOff && s.last ? ' — envoi final rpm 0' : ''} | ` +
        `${s.stats.ok} reçue(s) par Warsha, ${s.stats.failed} échec(s), ${s.stats.replaced} remplacée(s)`);
    s.resolveFinished(s.stats);
  });
  return status();
}

function status() {
  if (!sim) return { active: false, configured: Boolean(config().secret), log: logLines.slice(-10) };
  return {
    active: sim.active,
    configured: Boolean(sim.cfg.secret),
    scenario: sim.scenario,
    fuel: sim.fuel,
    loop: sim.loop,
    dry: sim.dry,
    step: sim.label,
    seconds: sim.tick,
    speed: Math.round(sim.speed),
    gear: sim.gear,
    startedAt: sim.startedAt,
    stats: { ...sim.stats },
    log: logLines.slice(-10)
  };
}

module.exports = { start, stop, status, buildBody, SCENARIOS, FUELS };

// ─── Ligne de commande ───────────────────────────────────────
if (require.main === module) {
  try { require('dotenv').config({ path: require('path').join(__dirname, '.env') }); } catch (e) {}

  const argv = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const [key, inline] = argv[i].replace(/^--/, '').split('=');
    const takesValue = ['scenario', 'fuel', 'minutes'].includes(key);
    opts[key] = takesValue ? (inline !== undefined ? inline : argv[++i]) : true;
  }
  if (opts.help || opts.h) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 33).join('\n'));
    process.exit(0);
  }

  try {
    start({
      scenario: opts.scenario,
      fuel: opts.fuel,
      loop: opts.loop,
      minutes: opts.minutes,
      dry: opts.dry,
      once: opts.once
    });
  } catch (err) {
    console.error(`[WARSHA-SIM] ✗ ${err.message}`);
    process.exit(1);
  }

  process.on('SIGINT', () => {
    if (sim && sim.active) {
      stop('Ctrl+C', true);
    } else {
      process.exit(0);
    }
  });
  sim.finished.then((stats) => process.exit(stats.failed > 0 && stats.ok === 0 && !sim.dry ? 1 : 0));
}
