// ═══════════════════════════════════════════════════════════════════════════════
//  trip_stats.js — Statistiques de parcours pour le rapport expert (PDF)
//
//  Chaque trame reçue est intégrée dans l'accumulateur du test en cours (voiture
//  diagnostiquée) : temps moteur tournant / roulant / ralenti, distance, régime × charge,
//  régime × vitesse, carburant estimé, zone verte (plage économique de drive_profile),
//  freinages, rapports, alertes (surchauffe, tension…) et codes défaut vus pendant le test.
//
//  Les trames du simulateur vont dans un accumulateur à part (« :sim ») : un rapport ne les
//  mélange jamais avec une vraie voiture, et les signale quand il n'a qu'elles.
//
//  Carburant (fuel_rate.js) : estimé pour les moteurs essence, depuis le débit d'air (MAF) ou,
//  sans débitmètre, la pression collecteur × cylindrée × régime, et les corrections de mélange ;
//  coupure d'injection en décélération = 0. Diesel : pas d'estimation (le mélange n'est pas
//  fixe), la valeur est « non disponible ». Consommation calculée sur la partie des parcours où
//  l'estimation existe (km.fuel, sec.idleFuel) : des parcours anciens sans estimation ne la
//  bloquent pas.
// ═══════════════════════════════════════════════════════════════════════════════

// Colonnes régime (tr/min) et lignes charge (%) / vitesse (km/h) des tableaux croisés
const RPM_EDGES = [800, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 5000];
const LOAD_EDGES = [10, 20, 30, 40, 50, 60, 70, 80, 90];
const SPEED_EDGES = [2, 10, 30, 50, 70, 90, 110, 130];

const GAP_MS = 15000;          // plus long sans trame : trou dans les données, pas intégré
const MAX_TRIPS = 60;          // accumulateurs gardés (les plus anciens partent)
const MAX_EVENTS = 80;
const HARSH_BRAKE = 3.5;       // m/s², décélération d'un freinage brusque
const HARSH_ACCEL = 3.0;       // m/s², accélération brusque
const LONG_IDLE_S = 300;       // ralenti de plus de 5 minutes
const fuelEstimate = require('./fuel_rate');
const CO2_KG_PER_L = { gasoline: 2.31, diesel: 2.64 };
// Valeurs lues par le boîtier : mini / moyenne / maxi sur la période (rapport, « Données lues »).
// Moyenne par trame ; couple et puissance moteur calculés par drive_profile (frame.drive).
const PID_KEYS = ['rpm', 'speed', 'temp', 'oil_temp', 'volt', 'load', 'map', 'tps', 'maf', 'o2', 'stft', 'ltft', 'frp', 'ign',
  'fuel_level', 'amb_temp', 'torque_nm', 'power_kw'];
function pidValue(frame, key) {
  if (key === 'torque_nm' || key === 'power_kw') return num(frame.drive?.[key]);
  return num(frame[key]);
}

// Alertes surveillées pendant le parcours : entrée / sortie avec hystérésis, valeur extrême
const ALERTS = {
  overheat: {
    label: 'Surchauffe moteur (liquide > 105 °C)', unit: '°C', worst: 'max',
    value: (f) => f.temp, on: (x) => x > 105, off: (x) => x < 102
  },
  lowVolt: {
    label: 'Tension basse moteur tournant (< 12,4 V)', unit: 'V', worst: 'min', running: true,
    value: (f) => f.volt, on: (x) => x < 12.4, off: (x) => x > 12.6
  },
  highVolt: {
    label: 'Surtension de charge (> 15,0 V)', unit: 'V', worst: 'max',
    value: (f) => f.volt, on: (x) => x > 15.0, off: (x) => x < 14.8
  },
  overRev: {
    label: 'Régime élevé', unit: 'tr/min', worst: 'max',
    value: (f) => f.rpm,
    on: (x, ctx) => x > ctx.revLimit, off: (x, ctx) => x < ctx.revLimit - 200
  },
  overSpeed: {
    label: 'Vitesse supérieure à 130 km/h', unit: 'km/h', worst: 'max',
    value: (f) => f.speed, on: (x) => x > 130, off: (x) => x < 127
  },
  mil: {
    label: 'Voyant moteur (MIL) allumé', unit: '', worst: null,
    value: (f) => (typeof f.mil === 'boolean' ? (f.mil ? 1 : 0) : null), on: (x) => x === 1, off: (x) => x === 0
  }
};

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const grid = (rows, cols) => Array.from({ length: rows }, () => new Array(cols).fill(0));
function bandIndex(edges, v) {
  let i = 0;
  while (i < edges.length && v >= edges[i]) i += 1;
  return i;
}
const { fuelKind } = fuelEstimate;

// Parcours enregistrés avant le calcul « sur la partie estimée » : leur distance et leur ralenti
// avec estimation valent l'ensemble s'ils étaient estimés sur au moins 90 % du temps moteur
const covered = (t) => t.sec.engine > 0 && t.sec.fuelEst >= 0.9 * t.sec.engine;
const kmFuelOf = (t) => (t.km.fuel !== undefined ? t.km.fuel : covered(t) ? t.km.total : 0);
const idleFuelOf = (t) => (t.sec.idleFuel !== undefined ? t.sec.idleFuel : covered(t) ? t.sec.idle : 0);
function defaultBand(fuel) {
  return fuelKind(fuel) === 'diesel' ? { lo: 1300, hi: 2000 } : { lo: 1500, hi: 2500 };
}

function newTrip(id, test, simulated, frame) {
  return {
    id,
    testId: test?.id || '',
    simulated,
    vin: test?.vin || '',
    make: test?.make || frame.make || '',
    model: test?.model || frame.model || '',
    year: test?.year || frame.year || '',
    fuelType: frame.fuel || '',
    startedAt: frame.isoTime,
    endedAt: frame.isoTime,
    frames: 0,
    sec: { data: 0, engine: 0, moving: 0, idle: 0, green: 0, above: 0, below: 0, lugging: 0, fullLoad: 0,
      footOff: 0, footKnown: 0, brakeKnown: 0, fuelEst: 0, warmUp: null },
    km: { total: 0, green: 0, above: 0 },
    fuel: { l: 0, green: 0, above: 0, idle: 0, moving: 0 },
    revs: 0,
    max: { speed: null, rpm: null, decel: null, accel: null, temp: null, oil: null },
    count: { stops: 0, harshBrake: 0, harshAccel: 0, brakePress: 0, clutchPress: 0, greenExceed: 0, shifts: 0, longIdle: 0, starts: 0 },
    volt: { minRun: null, maxRun: null, sumRun: 0, secRun: 0, minOff: null },
    sums: { load: 0, loadSec: 0, stft: 0, ltft: 0, trimSec: 0 },
    odo: { first: null, last: null },
    band: defaultBand(frame.fuel),
    grids: {
      tLoad: grid(LOAD_EDGES.length + 1, RPM_EDGES.length + 1),
      tSpeed: grid(SPEED_EDGES.length + 1, RPM_EDGES.length + 1),
      fLoad: grid(LOAD_EDGES.length + 1, RPM_EDGES.length + 1),
      fSpeed: grid(SPEED_EDGES.length + 1, RPM_EDGES.length + 1)
    },
    gears: { time: {}, starts: {}, optimal: 0, optimalKnown: 0 },
    dtc: {},
    alerts: {},
    pids: {},   // clé → [mini, maxi, somme, nombre]
    events: [],
    last: null,
    _p: null   // état interne entre deux trames
  };
}

function pushEvent(trip, ev) {
  trip.events.push(ev);
  if (trip.events.length > MAX_EVENTS) trip.events.splice(0, trip.events.length - MAX_EVENTS);
}

// frame : trame normalisée (server.js), frame.drive déjà calculé (drive_profile).
// test : store.currentTest. opts.brake : pédale de frein appuyée (true / false / null).
function onFrame(store, frame, test, opts = {}) {
  if (!frame || !test?.id) return false;
  if (!Array.isArray(store.tripStats)) store.tripStats = [];
  const simulated = frame.source === 'simulator';
  const id = `${test.id}${simulated ? ':sim' : ''}`;
  let trip = store.tripStats.find((t) => t.id === id);
  if (!trip) {
    trip = newTrip(id, test, simulated, frame);
    store.tripStats.push(trip);
    if (store.tripStats.length > MAX_TRIPS) store.tripStats.splice(0, store.tripStats.length - MAX_TRIPS);
  }
  // Identité du test (VIN appris, véhicule complété en cours de test)
  if (test.vin) trip.vin = test.vin;
  if (test.make) trip.make = test.make;
  if (test.model) trip.model = test.model;
  if (test.year) trip.year = test.year;
  if (frame.fuel) trip.fuelType = frame.fuel;

  const ts = frame.ts || Date.now();
  const p = trip._p;
  const dtMs = p ? ts - p.ts : 0;
  const ok = Boolean(p) && dtMs > 0 && dtMs <= GAP_MS;
  const dt = ok ? dtMs / 1000 : 0;

  trip.frames += 1;
  trip.endedAt = frame.isoTime;

  const rpm = num(frame.rpm), speed = num(frame.speed), load = num(frame.load), tps = num(frame.tps);
  const temp = num(frame.temp), volt = num(frame.volt);
  const running = rpm !== null ? rpm > 300 : frame.engine_running === true;
  const moving = speed !== null && speed >= 2;
  const band = frame.drive?.band && num(frame.drive.band.lo) && num(frame.drive.band.hi)
    ? { lo: frame.drive.band.lo, hi: frame.drive.band.hi }
    : defaultBand(trip.fuelType);
  trip.band = band;
  const kind = fuelKind(trip.fuelType);
  const revLimit = kind === 'diesel' ? 4000 : 5500;
  trip.revLimit = revLimit;

  // Papillon fermé appris : plus petite ouverture vue moteur tournant
  const st = p ? { ...p } : { tpsMin: null, codes: [], harsh: '', idleSince: null, longIdleCounted: false,
    wasMoving: null, startPending: false, gear: null, brake: null, inGreen: null, warmFrom: null };
  if (running && tps !== null) st.tpsMin = st.tpsMin === null ? tps : Math.min(st.tpsMin, tps);
  const footOff = tps !== null && st.tpsMin !== null && tps <= st.tpsMin + 2;
  // Carburant de cette trame (aussi envoyé en direct au site : frame.fuel_lh)
  const fr = running
    ? fuelEstimate.fuelRate(frame, { kind, dispL: num(frame.disp_l), footOff })
    : { lh: null, why: 'off' };
  frame.fuel_lh = fr.lh;
  frame.fuel_src = fr.src || '';
  frame.fuel_why = fr.why || '';
  if (trip.km.fuel === undefined) trip.km.fuel = kmFuelOf(trip);
  if (trip.sec.idleFuel === undefined) trip.sec.idleFuel = idleFuelOf(trip);

  // Valeurs maxi / relevés (même sans intervalle intégrable)
  if (speed !== null) trip.max.speed = Math.max(trip.max.speed ?? 0, speed);
  if (rpm !== null) trip.max.rpm = Math.max(trip.max.rpm ?? 0, rpm);
  if (temp !== null) trip.max.temp = trip.max.temp === null ? temp : Math.max(trip.max.temp, temp);
  if (num(frame.oil_temp) !== null) trip.max.oil = Math.max(trip.max.oil ?? -99, frame.oil_temp);
  if (frame.odometer != null && num(frame.odometer) !== null) {
    if (trip.odo.first === null) trip.odo.first = frame.odometer;
    trip.odo.last = frame.odometer;
  }
  if (volt !== null) {
    if (running) {
      trip.volt.minRun = trip.volt.minRun === null ? volt : Math.min(trip.volt.minRun, volt);
      trip.volt.maxRun = trip.volt.maxRun === null ? volt : Math.max(trip.volt.maxRun, volt);
    } else {
      trip.volt.minOff = trip.volt.minOff === null ? volt : Math.min(trip.volt.minOff, volt);
    }
  }
  if (!trip.pids) trip.pids = {};   // parcours enregistrés avant cet ajout
  for (const key of PID_KEYS) {
    const x = pidValue(frame, key);
    if (x === null) continue;
    const a = trip.pids[key];
    if (!a) trip.pids[key] = [x, x, x, 1];
    else { a[0] = Math.min(a[0], x); a[1] = Math.max(a[1], x); a[2] += x; a[3] += 1; }
  }
  trip.last = {
    at: frame.isoTime, mil: frame.mil, readiness_known: frame.readiness_known, ecus: frame.ecus,
    proto: frame.proto, elm: frame.elm,
    sys: { mis: frame.sys_mis, cat: frame.sys_cat, o2: frame.sys_o2, egr: frame.sys_egr, evap: frame.sys_evap, air: frame.sys_air }
  };

  // Distance de l'intervalle (vitesse moyenne entre les deux trames)
  const v0 = p && num(p.speed) !== null ? p.speed : speed;
  const vAvg = speed !== null && v0 !== null ? (speed + v0) / 2 : speed;
  const dKm = ok && vAvg !== null ? (vAvg * dt) / 3600 : 0;
  // Distance de ce pas, pour le kilométrage estimé (server.js : relevé au compteur + km roulés)
  frame.trip_dkm = ok && (rpm !== null || speed !== null) ? dKm : 0;

  if (ok && (rpm !== null || speed !== null)) {
    trip.sec.data += dt;
    trip.km.total += dKm;
    if (moving) trip.sec.moving += dt;
    if (running) {
      trip.sec.engine += dt;
      if (rpm !== null) trip.revs += (rpm / 60) * dt;
      if (speed !== null && !moving) trip.sec.idle += dt;
      if (load !== null) { trip.sums.load += load * dt; trip.sums.loadSec += dt; if (load >= 90) trip.sec.fullLoad += dt; }
      if (num(frame.stft) !== null && num(frame.ltft) !== null) {
        trip.sums.stft += frame.stft * dt; trip.sums.ltft += frame.ltft * dt; trip.sums.trimSec += dt;
      }
      if (volt !== null) { trip.volt.sumRun += volt * dt; trip.volt.secRun += dt; }
      if (opts.brake === true || opts.brake === false) trip.sec.brakeKnown += dt;

      // Carburant
      const rate = fr.lh;
      const litres = rate !== null ? (rate * dt) / 3600 : 0;
      if (rate !== null) {
        trip.sec.fuelEst += dt;
        trip.km.fuel += dKm;
        trip.fuel.l += litres;
        if (moving) trip.fuel.moving += litres; else { trip.fuel.idle += litres; trip.sec.idleFuel += dt; }
        if (fr.src === 'map') trip.sec.fuelMap = (trip.sec.fuelMap || 0) + dt;
      } else if (fr.why === 'need_disp') {
        trip.sec.needDisp = (trip.sec.needDisp || 0) + dt;
      }

      // Tableaux croisés (temps moteur tournant, carburant)
      if (rpm !== null) {
        const c = bandIndex(RPM_EDGES, rpm);
        if (load !== null) {
          const r = bandIndex(LOAD_EDGES, load);
          trip.grids.tLoad[r][c] += dt;
          if (rate !== null) trip.grids.fLoad[r][c] += litres;
        }
        if (speed !== null) {
          const r = bandIndex(SPEED_EDGES, speed);
          trip.grids.tSpeed[r][c] += dt;
          if (rate !== null) trip.grids.fSpeed[r][c] += litres;
        }
      }

      // Zone verte (plage de régime économique), véhicule roulant
      if (moving && rpm !== null) {
        const zone = rpm < band.lo ? 'below' : rpm > band.hi ? 'above' : 'green';
        trip.sec[zone] += dt;
        if (zone === 'green') { trip.km.green += dKm; if (rate !== null) trip.fuel.green += litres; }
        if (zone === 'above') { trip.km.above += dKm; if (rate !== null) trip.fuel.above += litres; }
        if (zone === 'below' && load !== null && load > 70 && speed > 20) trip.sec.lugging += dt;
        if (zone === 'above' && st.inGreen !== 'above') trip.count.greenExceed += 1;
        st.inGreen = zone;
      }
      if (moving && tps !== null && st.tpsMin !== null) {
        trip.sec.footKnown += dt;
        if (footOff) trip.sec.footOff += dt;
      }
    }

    // Mise en température : temps moteur tournant pour passer de < 60 °C à 70 °C
    if (temp !== null && running) {
      if (st.warmFrom === null && trip.sec.warmUp === null && temp < 60) st.warmFrom = trip.sec.engine - dt;
      if (st.warmFrom !== null && temp >= 70) { trip.sec.warmUp = trip.sec.engine - st.warmFrom; st.warmFrom = null; }
    }

    // Accélération entre deux trames proches (vitesse OBD au km/h près)
    if (speed !== null && p && num(p.speed) !== null && dt >= 0.7 && dt <= 3) {
      const a = ((speed - p.speed) / 3.6) / dt;
      if (a < 0) trip.max.decel = Math.max(trip.max.decel ?? 0, -a);
      if (a > 0) trip.max.accel = Math.max(trip.max.accel ?? 0, a);
      if (a <= -HARSH_BRAKE && st.harsh !== 'brake') { trip.count.harshBrake += 1; st.harsh = 'brake'; }
      else if (a >= HARSH_ACCEL && st.harsh !== 'accel') { trip.count.harshAccel += 1; st.harsh = 'accel'; }
      else if (a > -2 && a < 2) st.harsh = '';
    }

    // Ralenti long
    if (running && speed !== null && !moving) {
      if (st.idleSince === null) { st.idleSince = trip.sec.idle - dt; st.longIdleCounted = false; }
      if (!st.longIdleCounted && trip.sec.idle - st.idleSince >= LONG_IDLE_S) { trip.count.longIdle += 1; st.longIdleCounted = true; }
    } else if (moving) {
      st.idleSince = null;
    }

    // Codes défaut présents pendant l'intervalle
    for (const code of st.codes) {
      const d = trip.dtc[code];
      if (d) { d.sec += dt; d.km += dKm; }
    }
  }

  // Arrêts, démarrages, rapport au démarrage
  if (speed !== null) {
    if (st.wasMoving === true && speed < 2) trip.count.stops += 1;
    if (st.wasMoving === false && speed >= 2) { st.startPending = true; trip.count.starts += 1; }
    st.wasMoving = speed >= 2;
  }
  const gear = frame.drive?.gear_state === 'gear' && frame.drive.gear > 0 ? frame.drive.gear : null;
  if (gear !== null && moving) {
    if (ok) trip.gears.time[gear] = (trip.gears.time[gear] || 0) + dt;
    if (st.startPending && speed < 25) { trip.gears.starts[gear] = (trip.gears.starts[gear] || 0) + 1; st.startPending = false; }
    // Changement compté quand le nouveau rapport tient 2 trames (lecture qui hésite, embrayage)
    if (st.gear === null || gear === st.gear) { st.gearCand = null; st.gearCandN = 0; }
    else if (gear === st.gearCand) st.gearCandN += 1;
    else { st.gearCand = gear; st.gearCandN = 1; }
    const settled = st.gear === null || gear === st.gear || st.gearCandN >= 2;
    if (settled && st.gear !== null && gear !== st.gear) trip.count.shifts += 1;
    const opt = frame.drive?.optimal_gear;
    if (ok && opt) { trip.gears.optimalKnown += dt; if (opt === gear) trip.gears.optimal += dt; }
    if (settled) st.gear = gear;
  }
  if (speed !== null && speed >= 25) st.startPending = false;

  // Pédale de frein : appuis comptés par le boîtier à chaque lecture (opts.brakePresses : rien de perdu
  // entre deux envois), sinon au passage relâchée → appuyée d'une trame à l'autre (ancien firmware)
  if (Number.isInteger(opts.brakePresses)) trip.count.brakePress += opts.brakePresses;
  else if (opts.brake === true && st.brake === false) trip.count.brakePress += 1;
  if (opts.brake === true || opts.brake === false) st.brake = opts.brake;
  // Embrayage : seulement compté par le boîtier
  if (Number.isInteger(opts.clutchPresses)) trip.count.clutchPress = (trip.count.clutchPress || 0) + opts.clutchPresses;

  // Codes défaut : apparition, durée, distance
  const codes = (frame.dtc || []).map((d) => d.code).filter(Boolean);
  for (const d of frame.dtc || []) {
    if (!d.code) continue;
    let e = trip.dtc[d.code];
    if (!e) {
      e = trip.dtc[d.code] = {
        code: d.code, desc: d.desc || '', system: d.system || '', severity: d.severity || '', ecu: d.ecu_name || '',
        status: d.status || '', firstAt: frame.isoTime, firstOdo: frame.odometer ?? null, lastAt: frame.isoTime,
        n: 0, sec: 0, km: 0
      };
      pushEvent(trip, { at: frame.isoTime, kind: 'dtc', label: `Code défaut ${d.code}${d.desc ? ` — ${d.desc}` : ''}`, value: '', odo: frame.odometer ?? null });
    }
    if (!st.codes.includes(d.code)) e.n += 1;
    e.lastAt = frame.isoTime;
  }
  st.codes = codes;

  // Alertes
  const ctx = { revLimit };
  for (const [key, def] of Object.entries(ALERTS)) {
    const x = num(def.value(frame));
    if (x === null) continue;
    const a = trip.alerts[key] || (trip.alerts[key] = { count: 0, sec: 0, km: 0, extreme: null, active: false });
    const eligible = !def.running || running;
    if (a.active) {
      if (ok) { a.sec += dt; a.km = (a.km || 0) + dKm; }
      if (def.worst === 'max') a.extreme = Math.max(a.extreme ?? x, x);
      if (def.worst === 'min') a.extreme = Math.min(a.extreme ?? x, x);
      if (!eligible || def.off(x, ctx)) a.active = false;
    } else if (eligible && def.on(x, ctx)) {
      a.active = true;
      a.count += 1;
      if (def.worst) a.extreme = a.extreme === null ? x : (def.worst === 'max' ? Math.max(a.extreme, x) : Math.min(a.extreme, x));
      pushEvent(trip, { at: frame.isoTime, kind: key, label: key === 'overRev' ? `${def.label} (> ${revLimit} tr/min)` : def.label,
        value: def.unit ? `${String(Math.round(x * 10) / 10).replace('.', ',')} ${def.unit}` : '', odo: frame.odometer ?? null });
    }
  }

  st.ts = ts;
  st.speed = speed;
  trip._p = st;
  // Moyenne du test en cours, en direct (tableau de bord) : litres et km de la partie estimée
  frame.trip_fuel = { l: Math.round(trip.fuel.l * 1000) / 1000, km: Math.round(trip.km.fuel * 1000) / 1000 };
  return true;
}

// ─── Fusion de plusieurs parcours (rapport sur une période) ───────────────────
function addGrid(a, b) {
  return a.map((row, r) => row.map((v, c) => v + (b?.[r]?.[c] || 0)));
}
function maxOf(a, b) { return a === null ? b : b === null ? a : Math.max(a, b); }
function minOf(a, b) { return a === null ? b : b === null ? a : Math.min(a, b); }

function merge(trips) {
  if (!trips.length) return null;
  const sorted = [...trips].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const out = JSON.parse(JSON.stringify({ ...sorted[0], _p: null }));
  out.id = sorted.length === 1 ? sorted[0].id : 'all';
  out.sec.warmUp = sorted.map((t) => t.sec.warmUp).find((x) => x !== null && x !== undefined) ?? null;
  for (const t of sorted.slice(1)) {
    out.startedAt = out.startedAt < t.startedAt ? out.startedAt : t.startedAt;
    out.endedAt = out.endedAt > t.endedAt ? out.endedAt : t.endedAt;
    out.frames += t.frames;
    for (const k of new Set([...Object.keys(out.sec), ...Object.keys(t.sec)])) {
      if (k !== 'warmUp') out.sec[k] = (out.sec[k] || 0) + (t.sec[k] || 0);
    }
    for (const k of Object.keys(out.km)) out.km[k] += t.km[k] || 0;
    for (const k of Object.keys(out.fuel)) out.fuel[k] += t.fuel[k] || 0;
    out.revs += t.revs;
    for (const k of Object.keys(out.max)) out.max[k] = maxOf(out.max[k], t.max[k]);
    for (const k of Object.keys(out.count)) out.count[k] += t.count[k] || 0;
    out.volt.minRun = minOf(out.volt.minRun, t.volt.minRun);
    out.volt.maxRun = maxOf(out.volt.maxRun, t.volt.maxRun);
    out.volt.minOff = minOf(out.volt.minOff, t.volt.minOff);
    out.volt.sumRun += t.volt.sumRun; out.volt.secRun += t.volt.secRun;
    for (const k of Object.keys(out.sums)) out.sums[k] += t.sums[k] || 0;
    if (out.odo.first === null) out.odo.first = t.odo.first;
    if (t.odo.last !== null) out.odo.last = t.odo.last;
    for (const g of Object.keys(out.grids)) out.grids[g] = addGrid(out.grids[g], t.grids[g]);
    for (const [g, s] of Object.entries(t.gears.time)) out.gears.time[g] = (out.gears.time[g] || 0) + s;
    for (const [g, n] of Object.entries(t.gears.starts)) out.gears.starts[g] = (out.gears.starts[g] || 0) + n;
    out.gears.optimal += t.gears.optimal; out.gears.optimalKnown += t.gears.optimalKnown;
    for (const [code, d] of Object.entries(t.dtc)) {
      const e = out.dtc[code];
      if (!e) out.dtc[code] = { ...d };
      else { e.n += d.n; e.sec += d.sec; e.km += d.km; e.lastAt = d.lastAt > e.lastAt ? d.lastAt : e.lastAt; }
    }
    for (const [k, a] of Object.entries(t.alerts)) {
      const e = out.alerts[k];
      if (!e) out.alerts[k] = { ...a };
      else {
        e.count += a.count; e.sec += a.sec; e.km = (e.km || 0) + (a.km || 0);
        e.extreme = ALERTS[k]?.worst === 'min' ? minOf(e.extreme, a.extreme) : maxOf(e.extreme, a.extreme);
      }
    }
    out.pids = out.pids || {};
    for (const [k, a] of Object.entries(t.pids || {})) {
      const e = out.pids[k];
      if (!e) out.pids[k] = [...a];
      else { e[0] = Math.min(e[0], a[0]); e[1] = Math.max(e[1], a[1]); e[2] += a[2]; e[3] += a[3]; }
    }
    out.events = out.events.concat(t.events);
    out.band = t.band || out.band;
    out.last = t.last || out.last;
  }
  out.events.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  out.km.fuel = sorted.reduce((s, t) => s + kmFuelOf(t), 0);
  out.sec.idleFuel = sorted.reduce((s, t) => s + idleFuelOf(t), 0);
  out.tripCount = sorted.length;
  return out;
}

// ─── Indicateurs du rapport ───────────────────────────────────────────────────
const pct = (a, b) => (b > 0 ? (100 * a) / b : null);
const per100 = (n, km) => (km >= 1 ? (100 * n) / km : null);

function summarize(t) {
  if (!t) return null;
  const kind = fuelKind(t.fuelType);
  const km = t.km.total;
  const enoughKm = km >= 0.5;
  // Carburant estimé sur au moins 90 % du temps moteur tournant : tous les indicateurs.
  // Sinon, sur une partie (anciens parcours sans estimation, cylindrée saisie en cours de route) :
  // consommation moyenne calculée sur cette partie seulement (fuelCoverPct)
  const fuelOk = kind === 'gasoline' && t.sec.engine > 30 && t.sec.fuelEst >= 0.9 * t.sec.engine;
  const kmFuel = kmFuelOf(t);
  const idleFuel = idleFuelOf(t);
  const fuelPart = !fuelOk && kind === 'gasoline' && t.sec.fuelEst >= 120 && kmFuel >= 0.5;
  const fuelAny = fuelOk || fuelPart;
  // Pourquoi pas de consommation : 'diesel' | 'electric' | 'few' (estimation commencée, pas encore
  // 2 min et 0,5 km) | 'need_disp' (pression collecteur lue, cylindrée inconnue) | 'no_air' (ni débit
  // d'air ni pression collecteur) ; '' si estimée. Les parcours d'avant l'estimation ne comptent ni
  // dans fuelEst ni dans needDisp : une estimation ou une cylindrée manquante, même courte, l'emporte.
  const fuelWhy = kind !== 'gasoline' ? kind
    : fuelAny ? ''
      : t.sec.fuelEst > 0 ? 'few'
        : (t.sec.needDisp || 0) > 0 ? 'need_disp'
          : t.sec.engine > 30 ? 'no_air' : 'few';
  // (1) pas possible sur cette voiture (diesel, électrique, ni débit d'air ni cylindrée), (2) trop peu de données
  const fuelNa = fuelWhy && fuelWhy !== 'few' ? 1 : 2;
  const fuelL100Part = fuelPart ? (100 * t.fuel.l) / kmFuel : null;
  const l100 = (l, k) => (fuelOk && k >= 0.5 ? (100 * l) / k : null);
  const gearTotal = Object.values(t.gears.time).reduce((s, x) => s + x, 0);
  const brakeOk = t.sec.engine > 0 && t.sec.brakeKnown >= 0.8 * t.sec.engine;
  const sumGrid = (g) => g.reduce((s, row) => s + row.reduce((a, b) => a + b, 0), 0);
  const toPct = (g) => {
    const total = sumGrid(g);
    return total > 0 ? g.map((row) => row.map((v) => (100 * v) / total)) : null;
  };
  return {
    kind,
    simulated: t.simulated,
    tripCount: t.tripCount || 1,
    startedAt: t.startedAt,
    endedAt: t.endedAt,
    frames: t.frames,
    band: t.band,
    distanceKm: km,
    odoFirst: t.odo.first,
    odoLast: t.odo.last,
    engineSec: t.sec.engine,
    movingSec: t.sec.moving,
    idleSec: t.sec.idle,
    dataSec: t.sec.data,
    avgSpeedEngine: t.sec.engine > 0 ? km / (t.sec.engine / 3600) : null,
    avgSpeedMoving: t.sec.moving > 0 ? km / (t.sec.moving / 3600) : null,
    idlePct: pct(t.sec.idle, t.sec.engine),
    maxSpeed: t.max.speed,
    maxRpm: t.max.rpm,
    revsPer100: enoughKm ? (100 * t.revs) / km : null,
    // Carburant (estimé)
    fuelOk,
    fuelNa,
    fuelWhy,
    fuelPart,
    // 'map' : surtout depuis la pression collecteur ; 'maf' : débit d'air
    fuelSrc: t.sec.fuelEst > 0 ? ((t.sec.fuelMap || 0) > 0.5 * t.sec.fuelEst ? 'map' : 'maf') : '',
    fuelCoverPct: pct(t.sec.fuelEst, t.sec.engine),
    fuelL: fuelOk ? t.fuel.l : null,
    fuelL100: fuelOk ? l100(t.fuel.l, km) : fuelL100Part,
    fuelLh: fuelAny && t.sec.fuelEst > 0 ? t.fuel.l / (t.sec.fuelEst / 3600) : null,
    fuelIdleLh: fuelAny && idleFuel > 60 ? t.fuel.idle / (idleFuel / 3600) : null,
    fuelMovingL100: fuelOk ? l100(t.fuel.moving, km) : fuelPart ? (100 * t.fuel.moving) / kmFuel : null,
    fuelIdlePct: fuelOk ? pct(t.fuel.idle, t.fuel.l) : null,
    fuelGreenPct: fuelOk ? pct(t.fuel.green, t.fuel.l) : null,
    fuelAbovePct: fuelOk ? pct(t.fuel.above, t.fuel.l) : null,
    fuelGreenL100: l100(t.fuel.green, t.km.green),
    fuelAboveL100: l100(t.fuel.above, t.km.above),
    co2gkm: fuelOk && enoughKm ? (t.fuel.l * CO2_KG_PER_L[kind] * 1000) / km
      : fuelL100Part !== null ? fuelL100Part * CO2_KG_PER_L[kind] * 10 : null,
    co2kg: fuelOk ? t.fuel.l * CO2_KG_PER_L[kind] : null,
    // Zone verte (véhicule roulant)
    greenPct: pct(t.sec.green, t.sec.moving),
    abovePct: pct(t.sec.above, t.sec.moving),
    belowPct: pct(t.sec.below, t.sec.moving),
    greenKmPct: pct(t.km.green, km),
    aboveKmPct: pct(t.km.above, km),
    greenExceedPer100: per100(t.count.greenExceed, km),
    luggingPct: pct(t.sec.lugging, t.sec.moving),
    fullLoadPct: pct(t.sec.fullLoad, t.sec.engine),
    avgLoad: t.sums.loadSec > 0 ? t.sums.load / t.sums.loadSec : null,
    // Anticipation
    footOffPct: t.sec.footKnown > 30 ? pct(t.sec.footOff, t.sec.footKnown) : null,
    harshBrakePer100: per100(t.count.harshBrake, km),
    harshAccelPer100: per100(t.count.harshAccel, km),
    maxDecel: t.max.decel,
    maxAccel: t.max.accel,
    brakeOk,
    brakePer100: brakeOk ? per100(t.count.brakePress, km) : null,
    brakePerStop: brakeOk && t.count.stops > 0 ? t.count.brakePress / t.count.stops : null,
    stopsPer100: per100(t.count.stops, km),
    longIdle: t.count.longIdle,
    // Rapports
    gearOk: gearTotal > 30,
    gearTimePct: gearTotal > 30
      ? Object.fromEntries(Object.entries(t.gears.time).map(([g, s]) => [g, (100 * s) / gearTotal]))
      : null,
    gearStarts: Object.keys(t.gears.starts).length ? t.gears.starts : null,
    shiftsPer100: gearTotal > 30 ? per100(t.count.shifts, km) : null,
    optimalPct: t.gears.optimalKnown > 30 ? pct(t.gears.optimal, t.gears.optimalKnown) : null,
    // Santé moteur
    tempMax: t.max.temp,
    oilMax: t.max.oil,
    warmUpSec: t.sec.warmUp,
    voltMinRun: t.volt.minRun,
    voltMaxRun: t.volt.maxRun,
    voltAvgRun: t.volt.secRun > 0 ? t.volt.sumRun / t.volt.secRun : null,
    voltMinOff: t.volt.minOff,
    stftAvg: t.sums.trimSec > 0 ? t.sums.stft / t.sums.trimSec : null,
    ltftAvg: t.sums.trimSec > 0 ? t.sums.ltft / t.sums.trimSec : null,
    last: t.last,
    // Valeurs lues : mini / moyenne / maxi et nombre de lectures
    pids: Object.fromEntries(Object.entries(t.pids || {}).filter(([, a]) => a[3] > 0)
      .map(([k, a]) => [k, { min: a[0], max: a[1], avg: a[2] / a[3], n: a[3] }])),
    // Alertes, codes, évènements
    alerts: Object.entries(ALERTS).map(([key, def]) => {
      const a = t.alerts[key];
      const label = key === 'overRev' && t.revLimit ? `${def.label} (> ${t.revLimit} tr/min)` : def.label;
      return { key, label, unit: def.unit, count: a?.count || 0, sec: a?.sec || 0, km: a?.km ?? null, extreme: a?.extreme ?? null };
    }),
    dtcs: Object.values(t.dtc).sort((a, b) => String(a.firstAt).localeCompare(String(b.firstAt))),
    events: t.events,
    // Tableaux croisés en % du total
    grids: {
      tLoad: toPct(t.grids.tLoad),
      tSpeed: toPct(t.grids.tSpeed),
      fLoad: fuelOk ? toPct(t.grids.fLoad) : null,
      fSpeed: fuelOk ? toPct(t.grids.fSpeed) : null
    }
  };
}

// Liste courte des parcours d'une voiture (choix de la période sur la page Rapports)
function tripList(trips) {
  return [...trips]
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .map((t) => ({
      id: t.id, testId: t.testId, simulated: t.simulated, startedAt: t.startedAt, endedAt: t.endedAt,
      km: Math.round(t.km.total * 10) / 10, engineSec: Math.round(t.sec.engine), frames: t.frames
    }));
}

const BANDS = {
  rpm: RPM_EDGES,
  load: LOAD_EDGES,
  speed: SPEED_EDGES
};

module.exports = { onFrame, merge, summarize, tripList, fuelKind, BANDS, ALERTS, PID_KEYS };
