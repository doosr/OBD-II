try { require('dotenv').config(); } catch (e) {}

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const { WebSocketServer } = require('ws');

const { loadStore, saveStore, loadRemote, flushAll, remoteStatus } = require('./storage');
const catalog = require('./catalog_service');
const supabaseService = require('./supabase_service');
const warshaSim = require('./warsha_simulator');
const { decodeMode06 } = require('./mode06');
const ai = require('./ai_diagnosis');
const ecuModules = require('./ecu_modules');
const dtcClear = require('./dtc_clear');
const driveProfile = require('./drive_profile');
const moduleTables = require('./module_tables');
const pedals = require('./pedals');
const profiles = require('./vehicle_profiles');
const fuelEstimate = require('./fuel_rate');
const tripStats = require('./trip_stats');
const gpsTrack = require('./gps_track');
const weatherNow = require('./weather_now');
const roadNow = require('./road_now');
const { renderReportPdf } = require('./report_pdf');
const brandLogos = require('./brand_logos');
const { techSheet } = require('./tech_sheet');

const PORT = process.env.PORT || 3001;
const app = express();
app.set('trust proxy', 1); // Nécessaire derrière le reverse proxy Render (X-Forwarded-For)
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const store = loadStore();
// Aussi après la lecture de la copie Supabase (storage.loadRemote), qui remplace le contenu du store
function initStore() {
  fillGearbox(store.activeVehicle);   // store sans type de boîte : déduit du moteur (« 7DCT »…)
  profiles.remember(store, store.activeVehicle);   // fiche de la voiture active (gardée par VIN)
  if (!store.currentTest) store.currentTest = newTestFor(store.activeVehicle);   // test (voiture diagnostiquée) en cours
}
initStore();

// Analyse IA du diagnostic (Groq) : lancée quand le boîtier a fini son diagnostic complet
ai.init({
  store,
  save: () => saveStore(store),
  broadcast: (view) => broadcastWs({ type: 'ai_diagnosis', ai: view }),
  vehicle: () => store.activeVehicle,
  busy: () => Boolean(autoVehicle.decoding)   // VIN en cours de décodage : on attend le véhicule
});

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  // Adresse du site (sans le chemin des pages) envoyée aux autres sites : les tuiles de la carte
  // OpenStreetMap sont refusées (403 « Access blocked ») sans elle. Défaut de helmet : no-referrer.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-device-secret', 'x-admin-token']
}));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('tiny'));

// Rate limiter souple (exempt /api/obd/ingest et /api/obd/live pour le polling ESP32 1.5s)
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/vehicles', generalLimiter);
app.use('/api/vin', generalLimiter);
app.use('/api/dtc', generalLimiter);
// Position du téléphone : une toutes les 2 s, une marge pour plusieurs téléphones derrière la même adresse
app.use('/api/gps', rateLimit({ windowMs: 60 * 1000, max: 240, standardHeaders: true, legacyHeaders: false }));

// ─── État Temps Réel (In-Memory Stream) ────────────────────────────────────────
const MAX_STREAM_POINTS = 120;
const telemetryStream = [];
let latestTelemetry = null;
let lastIngestTimestamp = 0;
let lastBoxTimestamp = 0;      // dernière trame d'un vrai boîtier (pas du simulateur)
let totalFramesIngested = 0;
let lastDtcSignature = '';

const bridgeState = {
  active: false,
  espUrl: 'http://192.168.4.1',
  intervalMs: 1500,
  timer: null,
  lastError: null,
  lastSuccessAt: null
};

const simState = {
  active: false,
  scenario: 'normal',
  phase: 0,
  timer: null
};

// Valeur capteur : le premier champ présent l'emporte ; null (non lu par le boîtier),
// absent ou invalide = null. Jamais de valeur inventée (12,6 V, 65 % de carburant…).
function numOrNull(...candidates) {
  for (const v of candidates) {
    if (v === undefined) continue;
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// Compteur kilométrique lu dans la voiture par le boîtier (01 A6, surtout voitures de 2019
// et après). null = non lu ou voiture sans ce PID : jamais une estimation.
function odometerOrNull(v) {
  const km = numOrNull(v);
  return km !== null && km >= 0 && km <= 2e6 ? km : null;
}

// Kilométrage relevé au compteur par l'atelier, pour les voitures qui ne le donnent pas par OBD
// (PID 01 A6, surtout les voitures de 2019 et après) : store.odometerManual[VIN] = { km, at }.
// À part des fiches (vehicle_profiles.js) : un « Enregistrer Véhicule » ne l'efface pas.
const MAX_ODOMETER_READINGS = 500;
function odometerReadings() {
  if (!store.odometerManual || typeof store.odometerManual !== 'object' || Array.isArray(store.odometerManual)) store.odometerManual = {};
  return store.odometerManual;
}
// driven : km mesurés par le boîtier (vitesse OBD) depuis la saisie ; estKm = relevé + driven
function manualOdometer(vin) {
  const r = odometerReadings()[String(vin || '').toUpperCase().trim()];
  if (!r || !Number.isFinite(r.km)) return null;
  const driven = Number(r.driven) || 0;
  return { km: r.km, at: r.at, driven: Math.round(driven * 10) / 10, estKm: Math.round(r.km + driven) };
}
// Kilométrage estimé en direct : la distance de la trame (trip_stats.js, frame.trip_dkm) s'ajoute au
// relevé de la voiture active (pas celle du simulateur) ; la trame porte odo_est / odo_driven pour
// le tableau de bord. Rien si la voiture donne son vrai compteur (PID 01 A6).
function addDrivenKm(frame) {
  if (frame.odometer != null) return;
  const r = odometerReadings()[String(store.activeVehicle.vin || '').toUpperCase().trim()];
  if (!r || !Number.isFinite(r.km)) return;
  const d = Number(frame.trip_dkm);
  if (d > 0 && d < 5 && frame.source !== 'simulator') r.driven = (Number(r.driven) || 0) + d;
  const driven = Number(r.driven) || 0;
  frame.odo_est = Math.round(r.km + driven);
  frame.odo_driven = Math.round(driven * 10) / 10;
}

// ─── Normalisation & Enrichissement d'une trame OBD ────────────────────────────
// Description envoyée par le boîtier : null si absente ou si ce n'est qu'une catégorie de code
function boxDescription(desc) {
  const d = String(desc || '').trim();
  if (d.length <= 4) return null;
  if (/^Code (generique|specifique|spécifique|combine|chassis|carrosserie|reseau|inconnu|constructeur)/i.test(d)) return null;
  return d;
}

function normalizeObdFrame(rawBody, source = 'esp32') {
  const payload = (rawBody && rawBody.p_data && typeof rawBody.p_data === 'object')
    ? rawBody.p_data
    : (rawBody || {});

  const vehicleMake = payload.make && payload.make !== 'Inconnu'
    ? String(payload.make)
    : store.activeVehicle.make;
  const vehicleModel = payload.model && payload.model !== 'Inconnu'
    ? String(payload.model)
    : store.activeVehicle.model;
  const vehicleYear = payload.year && payload.year !== '—'
    ? String(payload.year)
    : store.activeVehicle.year;
  const vehicleEngine = payload.engine && payload.engine !== '—'
    ? String(payload.engine)
    : store.activeVehicle.engine;

  const rawDtcs = Array.isArray(payload.dtc) ? payload.dtc : (Array.isArray(payload.dtc_codes) ? payload.dtc_codes : []);
  const enrichedDtcs = rawDtcs.map(item => {
    const code = (typeof item === 'string' ? item : item?.code || '').toUpperCase().trim();
    if (!code) return null;
    const resolved = catalog.resolveDtc(code, vehicleMake);
    const extra = (typeof item === 'object' && item) ? item : {};
    return {
      ...resolved,
      // Description du boîtier si c'en est une vraie ; sinon celle du serveur. Depuis le 2026-12-07
      // le boîtier n'a plus ses tables et n'envoie qu'une catégorie (« Code generique moteur/emissions SAE »)
      desc: boxDescription(extra.desc) || resolved.desc,
      // Détail envoyé par l'ESP32 : statut, calculateur, origine OBD / UDS
      status: extra.status || 'confirmed',
      ecu: extra.ecu || '',
      ecu_name: extra.ecu_name || '',
      origin: extra.origin || 'OBD',
      ftb: extra.ftb || ''
    };
  }).filter(Boolean);

  const frame = {
    ts: Date.now(),
    isoTime: new Date().toISOString(),
    source,
    obd_ready: payload.obd_ready !== undefined ? Boolean(payload.obd_ready) : true,
    conn_mode: payload.conn_mode || (source === 'simulator' ? 'Simulateur Backend' : 'Diaginov / ELM327'),
    obd_hint: String(payload.obd_hint || '').slice(0, 300),
    ip: String(payload.ip || '').slice(0, 40),
    baud: Number(payload.baud || 9600),
    proto: payload.proto || payload.protocol || 'ISO 15765-4 CAN 11b/500k',
    elm: payload.elm || 'ELM327 v1.5',
    engine_running: payload.engine_running !== undefined ? Boolean(payload.engine_running) : null,
    // Éco-conduite, calculée par le boîtier : conseil de rapport et rapport minimum à cette vitesse
    eco_shift: ['up', 'down', 'softer', 'ok'].includes(payload.eco_shift) ? payload.eco_shift : '',
    eco_gear: Number.isInteger(payload.eco_gear) && payload.eco_gear > 0 && payload.eco_gear <= 8 ? payload.eco_gear : 0,
    rpm: numOrNull(payload.rpm),
    speed: numOrNull(payload.speed),
    temp: numOrNull(payload.temp, payload.coolantTemp),
    volt: numOrNull(payload.volt, payload.battVolt),
    load: numOrNull(payload.load, payload.engineLoad),
    map: numOrNull(payload.map, payload.mapKpa),
    tps: numOrNull(payload.tps, payload.throttle),
    ign: numOrNull(payload.ign, payload.ignTiming),
    stft: numOrNull(payload.stft),
    ltft: numOrNull(payload.ltft),
    o2: numOrNull(payload.o2, payload.o2Voltage),
    maf: numOrNull(payload.maf, payload.mafGrams),
    fuel_level: numOrNull(payload.fuel_level, payload.fuelLevel),
    amb_temp: numOrNull(payload.amb_temp, payload.ambientTemp),
    oil_temp: numOrNull(payload.oil_temp, payload.oilTemp),
    frp: numOrNull(payload.frp, payload.fuelRailPres),
    odometer: odometerOrNull(payload.odometer),
    // Couple moteur (calculateur) : réel en % (PID 62), de référence en N·m (PID 63)
    tq: numOrNull(payload.tq),
    tq_ref: numOrNull(payload.tq_ref),
    // Rapport engagé lu dans la voiture (PID A4), brut : décodé par drive_profile.js
    a4_raw: /^[0-9A-F]{8}$/i.test(String(payload.a4 || '')) ? String(payload.a4).toUpperCase() : '',
    // Levier de boîte (lecture constructeur réglée par le site) : réglage annoncé par le boîtier
    // (null = firmware sans cette lecture), état (1 lu, 2 refusé, 3 pas de réponse, 4 impossible)
    // et réponse brute, décodés par drive_profile.js. Jamais envoyés à Warsha.
    lsig: typeof payload.lsig === 'string' ? payload.lsig.toUpperCase().slice(0, 30) : null,
    lv_st: [1, 2, 3, 4].includes(Number(payload.lv_st)) ? Number(payload.lv_st) : 0,
    lv_raw: /^[0-9A-F]{2,32}$/i.test(String(payload.lv || '')) ? String(payload.lv).toUpperCase() : '',
    // Contacteurs de frein et d'embrayage (pedals.js) : même principe que le levier
    bsig: typeof payload.bsig === 'string' ? payload.bsig.toUpperCase().slice(0, 30) : null,
    csig: typeof payload.csig === 'string' ? payload.csig.toUpperCase().slice(0, 30) : null,
    brk_st: [1, 2, 3, 4].includes(Number(payload.brk_st)) ? Number(payload.brk_st) : 0,
    brk_raw: /^[0-9A-F]{2,80}$/i.test(String(payload.brk || '')) ? String(payload.brk).toUpperCase() : '',
    clu_st: [1, 2, 3, 4].includes(Number(payload.clu_st)) ? Number(payload.clu_st) : 0,
    clu_raw: /^[0-9A-F]{2,80}$/i.test(String(payload.clu || '')) ? String(payload.clu).toUpperCase() : '',
    // État décodé dans le boîtier et appuis comptés depuis le contact (ped_sid : numéro du contact)
    brk_on: typeof payload.brk_on === 'boolean' ? payload.brk_on : null,
    clu_on: typeof payload.clu_on === 'boolean' ? payload.clu_on : null,
    brk_n: Number.isInteger(payload.brk_n) && payload.brk_n >= 0 ? payload.brk_n : null,
    clu_n: Number.isInteger(payload.clu_n) && payload.clu_n >= 0 ? payload.clu_n : null,
    ped_sid: Number.isInteger(payload.ped_sid) && payload.ped_sid > 0 ? payload.ped_sid : null,
    // Recherche d'adresse (SCAN_IDS) : avancement, puis identifiants qui ont répondu
    ids_seq: Number.isInteger(payload.ids_seq) ? payload.ids_seq : null,
    ids_req: typeof payload.ids_req === 'string' ? payload.ids_req.toUpperCase().slice(0, 40) : '',
    ids_tag: typeof payload.ids_tag === 'string' ? payload.ids_tag.slice(0, 8) : '',
    ids_run: payload.ids_run === true,
    ids_done: Number.isInteger(payload.ids_done) ? payload.ids_done : null,
    ids_n: Number.isInteger(payload.ids_n) ? payload.ids_n : null,
    ids_ok: Number.isInteger(payload.ids_ok) ? payload.ids_ok : null,
    ids_ref: Number.isInteger(payload.ids_ref) ? payload.ids_ref : null,
    ids_none: Number.isInteger(payload.ids_none) ? payload.ids_none : null,
    ids_more: payload.ids_more === true,
    ids_err: String(payload.ids_err || '').slice(0, 200),
    ids: typeof payload.ids === 'string' && payload.ids.length <= 4000 && /^[0-9A-F=,]*$/i.test(payload.ids) ? payload.ids.toUpperCase() : null,
    // Écoute du bus CAN (SCAN_CAN) : avancement, puis identifiants entendus (pedals.js)
    can_seq: Number.isInteger(payload.can_seq) ? payload.can_seq : null,
    can_tag: typeof payload.can_tag === 'string' ? payload.can_tag.slice(0, 8) : '',
    can_run: payload.can_run === true,
    can_done: Number.isInteger(payload.can_done) ? payload.can_done : null,
    can_n: Number.isInteger(payload.can_n) ? payload.can_n : null,
    can_ids: Number.isInteger(payload.can_ids) ? payload.can_ids : null,
    can_full: Number.isInteger(payload.can_full) ? payload.can_full : null,
    can_w: Number.isInteger(payload.can_w) ? payload.can_w : null,
    can_more: payload.can_more === true,
    can_err: String(payload.can_err || '').slice(0, 200),
    can: typeof payload.can === 'string' && payload.can.length <= 8000 && /^[0-9A-F:,]*$/i.test(payload.can) ? payload.can.toUpperCase() : null,
    ff_rpm: numOrNull(payload.ff_rpm),
    ff_spd: numOrNull(payload.ff_spd),
    ff_tmp: numOrNull(payload.ff_tmp),
    ff_load: numOrNull(payload.ff_load),
    ff_dtc: String(payload.ff_dtc || ''),
    mil: Boolean(payload.mil),
    diesel: Boolean(payload.diesel),
    readiness_known: Boolean(payload.readiness_known),
    ecus: Number(payload.ecus ?? 0),
    sys_mis: payload.sys_mis !== false,
    sys_cat: payload.sys_cat !== false,
    sys_o2: payload.sys_o2 !== false,
    sys_egr: payload.sys_egr !== false,
    sys_evap: payload.sys_evap !== false,
    sys_air: payload.sys_air !== false,
    vin: payload.vin || store.activeVehicle.vin || '',
    ecu_vin: VIN_RE.test(String(payload.ecu_vin || '')) ? String(payload.ecu_vin) : '',   // lu dans la voiture
    // VIN décodé par le boîtier, sans internet : constructeur, pays d'assemblage, année probable
    vin_make: String(payload.vin_make || '').slice(0, 40),
    vin_country: String(payload.vin_country || '').slice(0, 40),
    vin_year: Number.isInteger(payload.vin_year) && payload.vin_year >= 1980 && payload.vin_year <= 2040 ? payload.vin_year : null,
    // Mode 06 : autotests des moniteurs, décodés (moniteur, test, valeur, limites, résultat)
    mode06: decodeMode06(payload.m06),
    // +1 à chaque diagnostic complet du boîtier (connexion, rescan) : déclenche l'analyse IA
    diag_seq: Number.isInteger(payload.diag_seq) ? payload.diag_seq : null,
    // Calculateurs lus par le boîtier (ECM, ABS, SRS, BCM… adresses Ford) : présence, défauts, référence
    modules: ecuModules.decodeModules(payload.mods, vehicleMake, catalog.resolveDtc,
      moduleTables.lookup(moduleTables.tableFor(store.activeVehicle, store))),
    mod_seq: Number.isInteger(payload.mod_seq) ? payload.mod_seq : null,
    mod_err: String(payload.mod_err || '').slice(0, 200),
    mod_ecus: String(payload.mod_ecus || '').replace(/[^0-9A-F,]/gi, '').slice(0, 100),
    mod_ms: Number.isInteger(payload.mod_ms) && payload.mod_ms >= 0 ? payload.mod_ms : null,
    // Dernier effacement fait par le boîtier dans la voiture : résultat par code / calculateur
    clr_seq: Number.isInteger(payload.clr_seq) ? payload.clr_seq : null,
    clr_msg: String(payload.clr_msg || '').slice(0, 200),
    clear_results: dtcClear.decodeResults(payload.clr),
    make: vehicleMake,
    model: vehicleModel,
    year: vehicleYear,
    engine: vehicleEngine,
    fuel: payload.fuel || store.activeVehicle.fuel || 'gasoline',
    cyl: Number(payload.cyl || store.activeVehicle.cyl || 4),
    // Cylindrée (litres) : saisie (carte grise P.1) ou motorisation ; consommation sans débitmètre
    disp_l: fuelEstimate.displacementL(store.activeVehicle),
    // Boîte utilisée par le boîtier pour son conseil éco ; sinon celle du véhicule actif. Le
    // boîtier ne connaît que auto / manual : « auto » d'une voiture CVT reste « cvt » ici
    gearbox: payload.gearbox === 'auto' && store.activeVehicle.gearbox === 'cvt'
      ? 'cvt'
      : (['auto', 'manual'].includes(payload.gearbox) ? payload.gearbox : (validGearbox(store.activeVehicle.gearbox) || 'manual')),
    gears: payload.gears !== undefined ? validGears(payload.gears) : validGears(store.activeVehicle.gears),
    dtc: enrichedDtcs
  };

  return frame;
}

function broadcastWs(message) {
  const txt = JSON.stringify(message);
  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(txt);
    }
  });
}

// vehicle : identité imposée (voiture précédente, enregistrée quand un nouveau test commence)
function recordDiagnosticSession(frame, manual = false, notes = '', vehicle = null) {
  const who = vehicle || {
    vin: frame?.vin || store.activeVehicle.vin || '',
    make: frame?.make || store.activeVehicle.make,
    model: frame?.model || store.activeVehicle.model,
    year: frame?.year || store.activeVehicle.year,
    engine: frame?.engine || store.activeVehicle.engine
  };
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    created_at: new Date().toISOString(),
    source: frame ? frame.source : 'manual',
    test_id: store.currentTest?.id || '',   // test (voiture diagnostiquée) auquel appartient la session
    vin: who.vin || '',
    make: who.make,
    model: who.model,
    year: who.year,
    engine: who.engine,
    protocol: frame?.proto || 'OBD-II CAN',
    // null = non lu par le boîtier au moment de l'enregistrement
    rpm: frame?.rpm ?? null,
    speed: frame?.speed ?? null,
    temp: frame?.temp ?? null,
    volt: frame?.volt ?? null,
    load: frame?.load ?? null,
    odometer: frame?.odometer ?? null,   // km lus dans la voiture
    dtc_codes: (frame?.dtc || []).map(d => d.code || d),
    dtc_details: frame?.dtc || [],
    dtc_count: (frame?.dtc || []).length,
    cleared: false,
    cleared_at: null,
    manual,
    notes
  };
  store.diagnostics.unshift(entry);
  if (store.diagnostics.length > 200) store.diagnostics.length = 200;
  saveStore(store);
  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50), latestEntry: entry });
  
  // Sauvegarde asynchrone permanente dans Supabase Cloud
  supabaseService.saveDiagnosticSession(entry).catch(err => {
    console.warn('[SUPABASE] Erreur en arrière-plan:', err.message);
  });

  return entry;
}

// ─── Véhicule : VIN détecté par le boîtier ou saisi dans l'application ─────────
// Mode choisi dans l'application (store.vinMode) :
//  - 'auto' (défaut) : le boîtier lit le VIN (mode 09 02) à chaque connexion à la voiture.
//    Un VIN différent du véhicule actif = une autre voiture : décodage (WMI local + NHTSA +
//    tables PSA) et véhicule actif remplacé.
//  - 'manual' : le VIN est saisi dans l'application ; celui lu par le boîtier ne remplace
//    jamais le véhicule choisi (voiture sans VIN lisible, VIN de calculateur erroné…).
// Dans les deux cas le boîtier reçoit marque / modèle / année (SET_VEHICLE) pour sa page
// locale et ses envois Warsha. Warsha ne reçoit comme VIN que celui lu dans la voiture.
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
// newSheetVin : VIN dont la fiche vient d'être créée (voiture jamais vue avant)
const autoVehicle = { decoding: '', failedVin: '', failedAt: 0, syncedAt: 0, lastBoxVin: '', newSheetVin: '' };

function vinMode() {
  return store.vinMode === 'manual' ? 'manual' : 'auto';
}

// Véhicule actif tel qu'envoyé à l'application, avec le mode du VIN
function vehicleView() {
  // profileAt : date de la fiche gardée pour ce VIN (reprise quand le boîtier relit le VIN)
  // profileNew : fiche créée à l'arrivée de cette voiture (VIN jamais vu), pas reprise
  const saved = profiles.recall(store, store.activeVehicle.vin);
  const vin = String(store.activeVehicle.vin || '').toUpperCase();
  return {
    ...store.activeVehicle,
    vinMode: vinMode(),
    profileAt: saved ? saved.savedAt : null,
    profileNew: Boolean(saved) && Boolean(vin) && autoVehicle.newSheetVin === vin,
    // Cylindrée lue dans la motorisation (litres, 0 si absente ou ambiguë) : utilisée tant que la
    // cylindrée n'est pas saisie (consommation des moteurs sans débitmètre)
    dispAutoL: fuelEstimate.displacementFromText(store.activeVehicle.engine),
    // Kilométrage relevé au compteur (saisi sur le site) : { km, at } ou null
    odometerManual: manualOdometer(vin)
  };
}

function knownValue(x) {
  return Boolean(x) && x !== 'Inconnu' && x !== '—';
}

// Type de boîte : 'manual', 'auto' ou 'cvt' (variation continue, avec ou sans rapports simulés).
// '' si inconnu. Le boîtier ne connaît que auto / manual : une CVT lui est envoyée en « auto ».
// (fonctions déclarées : appelées par initStore au démarrage, avant cette ligne)
function validGearbox(g) {
  return ['manual', 'auto', 'cvt'].includes(g) ? g : '';
}
function boxGearbox(g) {
  return g === 'cvt' ? 'auto' : g;
}

// Type de boîte d'après un texte (transmission NHTSA, moteur « 1.5T 7DCT », « BVM5 »…) :
// 'cvt', 'auto', 'manual' ou '' (inconnu). AMT / robotisée = automatique pour le conducteur.
function gearboxFrom(text) {
  const t = String(text || '');
  if (/(?<![a-z])(?:e-?cvt|cvt|ivt|xtronic|multitronic|lineartronic)(?![a-z])/i.test(t)) return 'cvt';
  if (/automati|tiptronic|steptronic|(?<![a-z])(?:dct|dsg|bva|eat|edc|amt|at)(?![a-z])/i.test(t)) return 'auto';
  if (/manual|manuelle|(?<![a-z])(?:bvm|mt)(?![a-z])/i.test(t)) return 'manual';
  return '';
}

// Nombre de rapports : 4 à 10, 0 = non renseigné
function validGears(n) {
  const g = parseInt(n, 10);
  return g >= 4 && g <= 10 ? g : 0;
}

// Nombre de rapports d'après un texte (« 7DCT », « 6MT », « BVM5 », « EAT8 », « 6-speed »,
// « 5 vitesses »…) : 0 si absent. Pas de « 1.6 MT » (cylindrée) : chiffre précédé d'un point exclu.
function gearsFrom(text) {
  const t = String(text || '');
  const m = t.match(/(?<![\d.,])(\d{1,2})\s*-?\s*(?:speed|vitesses?|rapports?|dct|dsg|edc|amt|mt|at)(?![a-z])/i)
         || t.match(/(?<![a-z])(?:bvm|bva|eat|dsg|edc|dct|amt|mt|at)\s*-?\s*(\d{1,2})(?!\d)/i);
  return validGears(m && m[1]);
}

// Store d'avant le choix de la boîte (ou véhicule sans boîte connue) : déduite du moteur / modèle
function fillGearbox(v) {
  const text = `${v.engine || ''} ${v.model || ''}`;
  if (!validGearbox(v.gearbox)) v.gearbox = gearboxFrom(text) || 'manual';
  v.gears = validGears(v.gears) || gearsFrom(text);
  return v;
}

function fuelKey(decodedFuel, dieselFromCar) {
  if (dieselFromCar) return 'diesel';   // moniteurs OBD « allumage par compression »
  const f = String(decodedFuel || '').toLowerCase();
  if (/diesel|gazole|gasoil/.test(f)) return 'diesel';
  if (/electri/.test(f)) return 'electric';
  if (/hybri/.test(f)) return 'hybrid';
  if (/lpg|gpl/.test(f)) return 'lpg';
  return 'gasoline';
}

// Véhicule envoyé au boîtier : sans le pneu ni les rapports de boîte (inutiles au boîtier,
// trame plus courte)
function vehicleForBox() {
  const rest = { ...store.activeVehicle };
  Object.keys(driveProfile.cleanTransmission()).forEach((k) => delete rest[k]);
  rest.gearbox = boxGearbox(rest.gearbox);   // CVT : « auto » pour le boîtier (conseil sur l'accélérateur)
  rest.lsig = driveProfile.leverSignalFor(store.activeVehicle);   // levier de boîte à lire, '' = aucun
  Object.assign(rest, pedals.boxSignals(store, store.activeVehicle));   // contacteurs de frein / embrayage
  return rest;
}

// Une seule commande SET_VEHICLE en attente : la plus récente
function queueVehicleForBox() {
  const others = store.pendingCommands.filter(c => c.action !== 'SET_VEHICLE');
  store.pendingCommands.splice(0, store.pendingCommands.length, ...others, {
    id: Date.now(),
    action: 'SET_VEHICLE',
    payload: vehicleForBox(),
    createdAt: new Date().toISOString()
  });
}

// Nouveau véhicule actif : enregistré, envoyé au boîtier et à l'application
function setActiveVehicle(vehicle) {
  const prev = store.activeVehicle;
  profiles.remember(store, prev);   // la voiture qui s'en va garde sa fiche (pneu, rapports, puissance…)
  store.activeVehicle = vehicle;
  // VIN jamais enregistré : sa fiche est créée tout de suite (listée sur la page Rapports, reprise
  // au prochain branchement) ; « Enregistrer Véhicule » la complète ensuite
  const created = !profiles.recall(store, vehicle.vin) && profiles.remember(store, vehicle);
  autoVehicle.newSheetVin = created ? String(vehicle.vin || '').toUpperCase() : '';
  if (created) {
    console.log(`[FICHE] Nouvelle voiture enregistrée : ${vehicle.vin} (${[vehicle.make, vehicle.model].filter(knownValue).join(' ')})`);
  }
  // Autre voiture (autre VIN, autre marque) : la précédente est enregistrée, nouveau test
  if (store.autoNewTest && isOtherCar(prev, vehicle)) startNewTest('changement de véhicule', prev);
  else if (store.currentTest) Object.assign(store.currentTest, testIdentity(vehicle));   // même voiture : VIN appris…
  autoVehicle.syncedAt = Date.now();
  queueVehicleForBox();
  saveStore(store);
  broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
}

// VIN → véhicule. null si le VIN ne se décode pas.
// frame : trame de la voiture branchée (carburant diesel lu par OBD), {} pour un VIN saisi.
async function vehicleFromVin(vin, frame = {}) {
  // Voiture déjà connue (fiche gardée pour ce VIN) : reprise telle quelle, sans décodage
  const saved = profiles.recall(store, vin);
  if (profiles.complete(saved)) {
    return { source: 'fiche enregistrée', fromProfile: true, vehicle: profiles.vehicleFrom(saved, vin, emptyVehicle()) };
  }
  const result = await decodeVehicle(vin, frame);
  // Fiche incomplète (modèle pas encore choisi) : ses champs passent avant ceux du décodage
  if (saved && result) result.vehicle = profiles.vehicleFrom(saved, vin, result.vehicle);
  return result;
}

// Cylindrée en cm³ (50 à 10 000), 0 si absente
function cleanCc(x) {
  const n = Math.round(Number(x));
  return n >= 50 && n <= 10000 ? n : 0;
}

// Véhicule vide (valeurs par défaut) : base d'une fiche reprise
function emptyVehicle() {
  return {
    make: 'Inconnu', model: 'Inconnu', year: '—', engine: '—', fuel: 'gasoline', cyl: 4, displacementCc: 0, gearbox: 'manual', gears: 0,
    ...driveProfile.cleanSpecs({}), ...driveProfile.cleanTransmission({})
  };
}

async function decodeVehicle(vin, frame = {}) {
  const decoded = await decodeVinFull(vin);
  const v = decoded?.vehicle;
  if (!v) return null;
  // Le décodage local devine modèle, moteur et carburant à partir de la seule marque
  // (« Volkswagen Standard », liste de protocoles en guise de moteur…). Ici, seules les
  // valeurs venues de NHTSA ou des tables PSA sont gardées ; le reste reste « Inconnu ».
  const local = catalog.decodeVinServer(vin) || {};
  const notGuess = (val, guess) => (val && val !== guess ? val : '');
  const vModel = notGuess(v.model, local.model);
  const vEngine = notGuess(v.engineDesc, local.engine) || v.displacement || '';
  const vMake = v.make && v.make !== 'Autre' ? v.make : '';
  // Carburant : la voiture dit elle-même si elle est diesel (moniteurs OBD) ; sinon NHTSA / PSA
  const vFuel = frame.readiness_known && frame.diesel
    ? 'diesel'
    : fuelKey(notGuess(v.fuelType, local.fuel), false);

  const prev = store.activeVehicle;
  const brand = (x) => String(x || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)[0] || '';
  // Véhicule choisi à la main, sans VIN, de la même marque : c'est sans doute cette voiture.
  // On garde la saisie (souvent plus précise que le décodage) et on ajoute le VIN.
  const keepManual = !prev.vin && knownValue(prev.make) && brand(prev.make) === brand(vMake);
  const pick = (manual, fromVin, unknown) => (keepManual && knownValue(manual) ? manual : (fromVin || unknown));
  return {
    source: decoded.source,
    vehicle: {
      make: pick(prev.make, vMake, 'Inconnu'),
      model: pick(prev.model, vModel, 'Inconnu'),
      year: pick(prev.year, v.year ? String(v.year) : '', '—'),
      engine: pick(prev.engine, vEngine, '—'),
      fuel: keepManual && prev.fuel ? prev.fuel : vFuel,
      cyl: keepManual && prev.cyl ? Number(prev.cyl) : (Number(notGuess(v.cylinders, '4')) || 4),
      // Cylindrée : saisie gardée, sinon celle du décodage (NHTSA, tables PSA : « 1598 cm3 », « 1.4 L »)
      displacementCc: keepManual && cleanCc(prev.displacementCc)
        ? cleanCc(prev.displacementCc)
        : cleanCc(Math.round(fuelEstimate.displacementFromText(v.displacement) * 1000)),
      // Boîte : saisie gardée, sinon NHTSA (« Automatic », « CVT », nombre de rapports) ou
      // moteur (« 7DCT », « BVM5 »…), sinon manuelle / nombre de rapports non renseigné
      gearbox: keepManual && prev.gearbox ? prev.gearbox : (gearboxFrom(`${v.transmission || ''} ${vEngine}`) || 'manual'),
      gears: keepManual && validGears(prev.gears)
        ? validGears(prev.gears)
        : (validGears(v.transmissionSpeeds) || gearsFrom(`${v.transmission || ''} ${vEngine}`)),
      // Puissance du décodage (NHTSA, tables PSA) ; couple : saisi ou lu dans la voiture
      ...driveProfile.cleanSpecs(keepManual
        ? { powerKw: prev.powerKw || driveProfile.powerKwFromText(v.power), powerRpm: prev.powerRpm, torqueNm: prev.torqueNm, torqueRpm: prev.torqueRpm }
        : { powerKw: driveProfile.powerKwFromText(v.power) }),
      // Pneu et rapports saisis : gardés pour la même voiture (saisie sans VIN, ou même VIN)
      ...driveProfile.cleanTransmission(keepManual || String(prev.vin || '').toUpperCase() === vin ? prev : {}),
      vin
    }
  };
}

// VIN lu dans la voiture : champ "ecu_vin" du boîtier (ancien firmware : "vin")
function boxVinOf(p) {
  const vin = String((p.ecu_vin !== undefined ? p.ecu_vin : p.vin) || '').toUpperCase().trim();
  return VIN_RE.test(vin) ? vin : '';
}

async function syncVehicleWithBox(rawBody, frame) {
  const p = (rawBody && rawBody.p_data && typeof rawBody.p_data === 'object') ? rawBody.p_data : (rawBody || {});
  const vin = boxVinOf(p);
  if (vin) autoVehicle.lastBoxVin = vin;
  const activeVin = String(store.activeVehicle.vin || '').toUpperCase();
  const now = Date.now();

  // Mode automatique, VIN différent du véhicule actif : une autre voiture est branchée
  if (vinMode() === 'auto' && vin && vin !== activeVin) {
    // Un seul décodage à la fois ; après un échec, nouvel essai pour ce VIN une minute plus tard
    if (autoVehicle.decoding === vin) return;
    if (autoVehicle.failedVin === vin && now - autoVehicle.failedAt < 60000) return;
    autoVehicle.decoding = vin;
    const fail = () => { autoVehicle.failedVin = vin; autoVehicle.failedAt = Date.now(); };
    try {
      const result = await vehicleFromVin(vin, frame);
      if (!result) return fail();
      setActiveVehicle(result.vehicle);
      const a = store.activeVehicle;
      console.log(`[VIN] Véhicule détecté : ${vin} → ${a.make} ${a.model} ${a.year} (${result.source})`);
      // Nouvelle voiture : ses calculateurs sont lus avec les adresses de sa marque. Pas moteur
      // tournant : la lecture bloque le boîtier (environ 0,7 s par adresse, sans envoi Warsha).
      if (frame.engine_running !== true) {
        queueModuleScan(true);
        console.log(`[MODULES] Lecture demandée au boîtier : adresses ${moduleTables.tableFor(a, store).label}`);
      }
    } catch (err) {
      fail();
      console.warn('[VIN] Décodage automatique impossible :', err.message);
    } finally {
      autoVehicle.decoding = '';
    }
    return;
  }

  // Boîtier redémarré : il ne connaît plus marque / modèle, on les lui renvoie (au plus une
  // fois par minute). En automatique, seulement si c'est bien la même voiture (même VIN).
  const boxMake = String(p.make || '');
  const sameCar = vinMode() === 'manual' || (vin && vin === activeVin);
  // Boîte ou nombre de rapports différents (boîtier redémarré, ancien firmware) : conseil éco faux
  const gearboxDiffers = (['auto', 'manual'].includes(p.gearbox) && p.gearbox !== boxGearbox(store.activeVehicle.gearbox))
    || (p.gears !== undefined && validGears(p.gears) !== Math.min(validGears(store.activeVehicle.gears), 7))   // boîtier : 7 au plus
    // Lecture du levier différente (boîtier redémarré) ; absente = ancien firmware, rien à renvoyer
    || (typeof p.lsig === 'string' && p.lsig.toUpperCase() !== driveProfile.leverSignalFor(store.activeVehicle))
    // Contacteurs de frein / embrayage : même principe (repris du boîtier si le site les a perdus)
    || (() => {
      if (sameCar && pedals.adoptFromBox(store, store.activeVehicle, p)) {
        console.log(`[PÉDALES] Réglages repris du boîtier : frein ${p.bsig || '—'}, embrayage ${p.csig || '—'}`);
        // SET_VEHICLE déjà en attente (voiture décodée à l'instant, sans réglage) : refait avec ceux-ci
        if (store.pendingCommands.some(c => c.action === 'SET_VEHICLE')) queueVehicleForBox();
        saveStore(store);
      }
      const want = pedals.boxSignals(store, store.activeVehicle);
      return (typeof p.bsig === 'string' && p.bsig.toUpperCase() !== want.bsig)
        || (typeof p.csig === 'string' && p.csig.toUpperCase() !== want.csig);
    })();
  if (sameCar && (!knownValue(boxMake) || gearboxDiffers) && knownValue(store.activeVehicle.make) && now - autoVehicle.syncedAt > 60000) {
    autoVehicle.syncedAt = now;
    queueVehicleForBox();
    saveStore(store);
  }
}

// ─── Lecture des calculateurs (modules) envoyée par le boîtier ────────────────
// Une lecture = un nouveau "mod_seq". Gardée par véhicule (store.moduleScans, la plus
// récente en premier) pour la page Moniteurs et le rapport atelier.
let lastModSeq = null;
// Demande « Lire les calculateurs » du site : demandée → remise au boîtier → lecture reçue
let modScanRequest = null;   // { requestedAt, deliveredAt, doneAt }

// Lecture des calculateurs pour le boîtier, avec les adresses de la voiture active (marque
// d'après le VIN, ou liste corrigée à l'atelier). auto : lancée à la découverte d'un nouveau VIN.
function queueModuleScan(auto = false) {
  const table = moduleTables.tableFor(store.activeVehicle, store);
  const cmd = { id: Date.now(), action: 'SCAN_MODULES', payload: moduleTables.boxPayload(table), createdAt: new Date().toISOString() };
  store.pendingCommands = store.pendingCommands.filter(c => c.action !== 'SCAN_MODULES');
  store.pendingCommands.push(cmd);
  modScanRequest = { requestedAt: cmd.createdAt, deliveredAt: null, doneAt: null, auto, table: table.label, count: table.modules.length };
  saveStore(store);
  return cmd;
}

function modScanRequestView() {
  if (!modScanRequest) return null;
  const age = Date.now() - Date.parse(modScanRequest.requestedAt);
  return { ...modScanRequest, expired: !modScanRequest.deliveredAt && age > COMMAND_TTL_MS };
}

function recordModuleScan(frame) {
  const seq = frame.mod_seq;
  if (!Number.isInteger(seq) || seq <= 0) { lastModSeq = seq; return; }
  if (seq === lastModSeq) return;
  const firstSinceStart = lastModSeq === null;
  lastModSeq = seq;
  const scan = {
    id: Date.now(),
    seq,
    scannedAt: frame.isoTime,
    vin: frame.vin || '',
    make: frame.make,
    model: frame.model,
    year: frame.year,
    error: frame.mod_err,
    modules: frame.modules,
    // Adresses utilisées : celles de la marque, ou corrigées à l'atelier pour cette voiture
    table: (() => { const t = moduleTables.tableFor(store.activeVehicle, store); return { brand: t.brand, label: t.label, custom: t.custom }; })(),
    // Détail de la lecture : liaison avec la voiture au moment de la lecture
    detail: {
      proto: frame.proto || '',
      elm: frame.elm || '',
      conn: frame.conn_mode || '',
      volt: frame.volt ?? null,
      ecus: frame.mod_ecus || '',
      ms: frame.mod_ms
    }
  };
  // Backend redémarré : la lecture déjà enregistrée n'est pas dupliquée
  const prev = store.moduleScans[0];
  if (firstSinceStart && prev && prev.seq === seq && prev.vin === scan.vin &&
      prev.error === scan.error && JSON.stringify(prev.modules) === JSON.stringify(scan.modules)) return;
  if (modScanRequest && !modScanRequest.doneAt && modScanRequest.deliveredAt) modScanRequest.doneAt = scan.scannedAt;
  store.moduleScans.unshift(scan);
  if (store.moduleScans.length > 50) store.moduleScans.length = 50;
  saveStore(store);
  const sum = ecuModules.summarize(scan.modules);
  console.log(`[MODULES] Lecture n°${seq} : ${scan.error || `${sum.answering}/${sum.total} répondent, ${sum.faulty} en défaut`}`);
  broadcastWs({ type: 'modules_updated', scan });
}

// ─── Recherche d'adresse des contacteurs de pédales (pedals.js) ───────────────
// Demande du site : passe demandée → remise au boîtier → passe reçue (ids_seq)
let lastIdsSeq = null;
let pedalScanRequest = null;   // { key, tag, requestedAt, deliveredAt, doneAt, error }

function queuePedalScan(scan) {
  const cmd = { id: Date.now(), action: 'SCAN_IDS', payload: scan.payload, createdAt: new Date().toISOString() };
  // Le boîtier fait une recherche à la fois : une écoute du bus encore en attente est remplacée
  store.pendingCommands = store.pendingCommands.filter(c => c.action !== 'SCAN_IDS' && c.action !== 'SCAN_CAN');
  store.pendingCommands.push(cmd);
  pedalScanRequest = { key: scan.key, tag: scan.tag, requestedAt: cmd.createdAt, deliveredAt: null, doneAt: null, error: '' };
  saveStore(store);
  return cmd;
}

// Avancement pour la page : demande + passe en cours sur le boîtier
function pedalScanProgress() {
  const f = latestTelemetry || {};
  const req = pedalScanRequest
    ? { ...pedalScanRequest, expired: !pedalScanRequest.deliveredAt && Date.now() - Date.parse(pedalScanRequest.requestedAt) > COMMAND_TTL_MS }
    : null;
  const box = Number.isInteger(f.ids_seq) && f.ids_seq > 0
    ? { seq: f.ids_seq, key: f.ids_req, tag: f.ids_tag, running: f.ids_run, done: f.ids_done, n: f.ids_n, ok: f.ids_ok, err: f.ids_err }
    : null;
  return { request: req, box };
}

function recordPedalScan(frame) {
  const seq = frame.ids_seq;
  if (!Number.isInteger(seq) || seq <= 0 || frame.ids_run) return;
  if (seq === lastIdsSeq) return;
  lastIdsSeq = seq;
  const pass = pedals.recordScan(store, store.activeVehicle, frame);
  if (pedalScanRequest && !pedalScanRequest.doneAt && pedalScanRequest.key === frame.ids_req && pedalScanRequest.tag === frame.ids_tag) {
    pedalScanRequest.doneAt = frame.isoTime;
    pedalScanRequest.error = frame.ids_err || '';
  }
  if (!pass) return;
  saveStore(store);
  console.log(`[PÉDALES] Passe ${frame.ids_tag} ${frame.ids_req} : ${pass.err || `${Object.keys(pass.results).length} identifiant(s) lus, ${pass.refused} refus, ${pass.none} sans réponse`}`);
  broadcastWs({ type: 'pedals_updated' });
}

// Écoute du bus CAN : même principe (passe demandée → remise au boîtier → passe reçue, can_seq)
let lastCanSeq = null;
let canScanRequest = null;   // { tag, w, requestedAt, deliveredAt, doneAt, error }

function queueCanScan(scan) {
  const cmd = { id: Date.now(), action: 'SCAN_CAN', payload: scan.payload, createdAt: new Date().toISOString() };
  store.pendingCommands = store.pendingCommands.filter(c => c.action !== 'SCAN_CAN' && c.action !== 'SCAN_IDS');
  store.pendingCommands.push(cmd);
  canScanRequest = { tag: scan.tag, w: scan.payload.w, requestedAt: cmd.createdAt, deliveredAt: null, doneAt: null, error: '' };
  saveStore(store);
  return cmd;
}

function canScanProgress() {
  const f = latestTelemetry || {};
  const req = canScanRequest
    ? { ...canScanRequest, expired: !canScanRequest.deliveredAt && Date.now() - Date.parse(canScanRequest.requestedAt) > COMMAND_TTL_MS }
    : null;
  const box = Number.isInteger(f.can_seq) && f.can_seq > 0
    ? { seq: f.can_seq, tag: f.can_tag, running: f.can_run, done: f.can_done, n: f.can_n, ids: f.can_ids, full: f.can_full, w: f.can_w, err: f.can_err }
    : null;
  return { request: req, box };
}

function recordPedalCan(frame) {
  const seq = frame.can_seq;
  if (!Number.isInteger(seq) || seq <= 0 || frame.can_run) return;
  if (seq === lastCanSeq) return;
  lastCanSeq = seq;
  const pass = pedals.recordCanScan(store, store.activeVehicle, frame);
  if (canScanRequest && !canScanRequest.doneAt && canScanRequest.tag === frame.can_tag) {
    canScanRequest.doneAt = frame.isoTime;
    canScanRequest.error = frame.can_err || '';
  }
  if (!pass) return;
  saveStore(store);
  console.log(`[PÉDALES] Écoute ${frame.can_tag} : ${pass.err || `${pass.ids} identifiant(s) entendus, ${pass.full} écoute(s) débordée(s)`}`);
  broadcastWs({ type: 'pedals_updated' });
}

function pedalsView() {
  const v = store.activeVehicle;
  const f = latestTelemetry || {};
  const s = pedals.signalsFor(store, v);
  return {
    vehicle: { key: moduleTables.vehicleKey(v), make: v.make, model: v.model, year: v.year, vin: v.vin || '' },
    signals: { brake: s.brake, clutch: s.clutch },
    live: pedals.liveState(store, v, f),
    box: {
      online: Boolean(lastBoxTimestamp) && Date.now() - lastBoxTimestamp < 30000,
      obdReady: f.obd_ready === true,
      engineRunning: f.engine_running === true,
      firmware: f.bsig != null,
      brake: { st: f.brk_st || 0, raw: f.brk_raw || '' },
      clutch: { st: f.clu_st || 0, raw: f.clu_raw || '' }
    },
    scan: pedalScanProgress(),
    ranges: pedals.scansView(store, v),
    can: pedals.canView(store, v),
    canScan: canScanProgress(),
    services: pedals.SERVICES,
    passes: pedals.PASSES,
    maxIds: pedals.MAX_SCAN_IDS,
    suggestions: pedals.suggestions(v, store)
  };
}

// Dernière lecture des calculateurs pour un véhicule (VIN, sinon marque / modèle)
function latestModuleScan(targetVin, targetMakeLc, targetModelLc) {
  return store.moduleScans.find(s => matchesVehicle(s, targetVin, targetMakeLc, targetModelLc)) || null;
}

// ─── Test = diagnostic d'une voiture ─────────────────────────────────────────
// Quand la voiture change (VIN lu par le boîtier, VIN saisi, véhicule choisi), le test en
// cours est fermé : la dernière trame de la voiture précédente est enregistrée dans
// l'historique (« Fin du test »), puis un nouveau test commence pour la nouvelle voiture
// (courbes remises à zéro, défauts enregistrés sous le nouveau test). store.autoNewTest
// coupe ce comportement ; « Nouveau test » sur le site le fait à la demande.
let testLastFrame = null;    // dernière trame reçue pendant le test en cours (voiture du test)
let testFrameCount = 0;

function testIdentity(v = {}) {
  return { vin: v.vin || '', make: v.make || '', model: v.model || '', year: v.year || '' };
}

function newTestFor(vehicle) {
  const now = new Date();
  const id = `T-${now.toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
  return { id, startedAt: now.toISOString(), ...testIdentity(vehicle) };
}

function isOtherCar(a = {}, b = {}) {
  const va = String(a.vin || '').toUpperCase();
  const vb = String(b.vin || '').toUpperCase();
  if (VIN_RE.test(va) && VIN_RE.test(vb)) return va !== vb;
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ma = norm(a.make);
  const mb = norm(b.make);
  if (ma && mb && !ma.includes(mb) && !mb.includes(ma)) return true;   // autre marque
  // Ni l'un ni l'autre n'a de VIN : un autre modèle est une autre voiture
  if (!VIN_RE.test(va) && !VIN_RE.test(vb)) {
    const oa = norm(a.model);
    const ob = norm(b.model);
    return Boolean(oa && ob && oa !== ob);
  }
  return false;   // un VIN vient d'être appris pour la même marque : même voiture
}

// La trame appartient-elle à la voiture du test ? VIN lu dans la voiture = VIN du test.
// Sans VIN lu (voiture ancienne) ou VIN saisi à la main : oui. Test sans VIN et trame avec
// VIN : voiture pas encore identifiée (décodage en cours), pas comptée.
function frameBelongsToTest(frame) {
  if (vinMode() === 'manual' || !frame.ecu_vin) return true;
  return frame.ecu_vin === String(store.currentTest?.vin || '').toUpperCase();
}

function testView() {
  return { ...(store.currentTest || {}), frames: testFrameCount, autoNewTest: store.autoNewTest !== false };
}

// Ferme le test en cours (voiture prevVehicle) et en ouvre un pour store.activeVehicle
function startNewTest(reason, prevVehicle = store.activeVehicle) {
  const prevTest = store.currentTest;
  let saved = null;
  if (testLastFrame) {
    saved = recordDiagnosticSession(testLastFrame, false,
      `Fin du test ${prevTest?.id || ''} — ${reason}`.trim(),
      { vin: prevVehicle?.vin || '', make: prevVehicle?.make, model: prevVehicle?.model, year: prevVehicle?.year, engine: prevVehicle?.engine });
  }
  store.currentTest = newTestFor(store.activeVehicle);
  // La trame du moment compte pour le nouveau test si elle vient de la nouvelle voiture (même VIN)
  const newVin = String(store.activeVehicle.vin || '').toUpperCase();
  testLastFrame = latestTelemetry && newVin && latestTelemetry.ecu_vin === newVin ? latestTelemetry : null;
  testFrameCount = testLastFrame ? 1 : 0;
  telemetryStream.length = 0;   // courbes du nouveau test
  lastDtcSignature = '';        // ses défauts seront enregistrés sous le nouveau test
  store.lastClear = null;       // le résultat d'effacement de la voiture précédente ne la suit pas
  saveStore(store);
  const p = prevVehicle || {};
  console.log(`[TEST] ${prevTest?.id || '—'} (${[p.make, p.model].filter(Boolean).join(' ')}) enregistré${saved ? '' : ' (aucune donnée du boîtier)'} → ${store.currentTest.id} (${[store.activeVehicle.make, store.activeVehicle.model].filter(Boolean).join(' ')}) — ${reason}`);
  broadcastWs({ type: 'test_started', test: testView(), saved, reason, previous: prevTest || null });
  broadcastWs({ type: 'clear_state', clear: clearView() });
  return { test: store.currentTest, saved };
}

// ─── Effacement des codes défaut (dtc_clear.js) ──────────────────────────────
// Le site n'efface rien lui-même : la demande part au boîtier, qui efface dans la voiture,
// relit les défauts et renvoie le résultat (clr_seq). Jusque-là, l'effacement est « en cours ».
function clearView() {
  const p = store.clearPending;
  // Demande jamais reçue par le boîtier (débranché, hors ligne) : abandonnée après 2 min
  const expired = Boolean(p && !p.deliveredAt && Date.now() - Date.parse(p.at) > COMMAND_TTL_MS);
  return { pending: p || null, expired, last: store.lastClear || null };
}

async function requestClear({ targets = null, sessionId = null, label = '' } = {}) {
  const now = new Date().toISOString();
  const items = targets
    ? targets.map(t => ({ addr: t.tx, all: t.all, code: t.code, ftb: t.ftb, name: t.name }))
    : [{ addr: '*', all: true, full: true }];
  // Effacement complet via le pont HTTP local : résultat connu tout de suite
  if (!targets && bridgeState.active) {
    try {
      const r = await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/cleardtc`, { signal: AbortSignal.timeout(20000) });
      const text = (await r.text()).slice(0, 200);
      store.lastClear = { seq: null, at: now, msg: text, requested: items,
        results: [{ addr: '*', all: true, full: true, label: 'Tous les codes moteur (mode 04)', res: r.ok ? 1 : 0, ok: r.ok, nrc: 0, text: text || (r.ok ? 'Codes effacés' : 'Refusé') }] };
      store.clearPending = null;
      if (r.ok && sessionId) markSessionCleared(sessionId);
      saveStore(store);
      broadcastWs({ type: 'clear_state', clear: clearView() });
      return { relayedToBridge: true };
    } catch (e) { /* pont injoignable : la commande passe par la file */ }
  }
  // Une seule demande d'effacement en attente : la nouvelle remplace l'ancienne
  store.pendingCommands = store.pendingCommands.filter(c => c.action !== 'CLEAR_DTC');
  const cmd = { id: Date.now(), action: 'CLEAR_DTC', payload: targets ? dtcClear.payloadFor(targets) : null, createdAt: now };
  store.pendingCommands.push(cmd);
  store.clearPending = { at: now, label, items, sessionId: sessionId || null, deliveredAt: null };
  saveStore(store);
  broadcastWs({ type: 'clear_state', clear: clearView() });
  return { relayedToBridge: false, command: cmd };
}

function markSessionCleared(id) {
  const item = store.diagnostics.find(d => d.id === id);
  if (!item) return;
  item.cleared = true;
  item.cleared_at = new Date().toISOString();
  supabaseService.markDiagnosticCleared(id).catch(() => {});
  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50) });
}

// Résultat d'un effacement renvoyé par le boîtier (nouveau clr_seq)
let lastClrSeq = null;
function recordClearResult(frame) {
  const seq = frame.clr_seq;
  if (!Number.isInteger(seq) || seq <= 0) { lastClrSeq = seq; return; }
  if (seq === lastClrSeq) return;
  const firstSinceStart = lastClrSeq === null;
  lastClrSeq = seq;
  // Backend redémarré : un ancien résultat déjà connu, ou sans demande en cours, est ignoré
  if (firstSinceStart && (store.lastClear?.seq === seq || !store.clearPending)) return;
  const pending = store.clearPending;
  // Effacement complet (mode 04) : le message du boîtier dit pourquoi (moteur tournant, pas de réponse…)
  const results = frame.clear_results.map(r => (r.full && frame.clr_msg ? { ...r, text: frame.clr_msg } : r));
  store.lastClear = { seq, at: frame.isoTime, msg: frame.clr_msg, requested: pending?.items || [], results };
  store.clearPending = null;
  if (pending?.sessionId && results.length && results.every(r => r.ok)) markSessionCleared(pending.sessionId);
  saveStore(store);
  const okCount = results.filter(r => r.ok).length;
  console.log(`[CLEAR] Résultat n°${seq} : ${okCount}/${results.length} effacé(s)${frame.clr_msg ? ` — ${frame.clr_msg}` : ''}`);
  broadcastWs({ type: 'clear_state', clear: clearView() });
}

let lastDriveSave = 0;
let lastTripSave = 0;
let lastPedalCountSave = 0;

function processIncomingFrame(rawBody, source = 'esp32') {
  // Un vrai boîtier (ESP32, pont) parle : le simulateur s'arrête pour ne pas mélanger les données
  if (source !== 'simulator' && simState.active) {
    console.log(`[SIM] Arrêt automatique : données réelles reçues (${source})`);
    stopSimulator();
  }
  const frame = normalizeObdFrame(rawBody, source);
  // Contacteurs de frein / embrayage (réglés sur le site) : appuyé, relâché ou pourquoi pas lu, et
  // appuis comptés par le boîtier (additionnés ici par voiture, enregistrés au plus toutes les 30 s)
  let presses = { brake: null, clutch: null };
  if (source !== 'simulator') {
    presses = pedals.countPresses(store, store.activeVehicle, frame);
    if ((presses.brake || presses.clutch) && Date.now() - lastPedalCountSave > 30000) {
      lastPedalCountSave = Date.now();
      saveStore(store);
    }
    frame.pedals = pedals.liveState(store, store.activeVehicle, frame);
  }
  // Rapport engagé / optimal, couple, puissance (frame.drive) ; le simulateur n'apprend rien
  if (driveProfile.onFrame(frame, store, { learn: source !== 'simulator' }) && Date.now() - lastDriveSave > 30000) {
    lastDriveSave = Date.now();
    saveStore(store);
  }
  latestTelemetry = frame;
  if (frameBelongsToTest(frame)) {
    testLastFrame = frame;
    testFrameCount += 1;
    // Statistiques de parcours du test (rapport expert PDF) ; simulateur dans un accumulateur à part
    // (une erreur ici ne doit jamais bloquer la réception de la trame)
    try {
      const brake = frame.pedals ? pedals.pressedOf(frame.pedals).brake : null;
      const opts = { brake, brakePresses: presses.brake, clutchPresses: presses.clutch };
      if (tripStats.onFrame(store, frame, store.currentTest, opts) && Date.now() - lastTripSave > 30000) {
        lastTripSave = Date.now();
        saveStore(store);
      }
    } catch (e) {
      console.error('[TRIP] Statistiques de parcours :', e.message);
    }
  }
  try { addDrivenKm(frame); } catch (e) { console.error('[ODO] Kilométrage estimé :', e.message); }
  // Consommation en direct (tableau de bord) aussi pour une trame hors test
  if (frame.fuel_lh === undefined) {
    const fr = fuelEstimate.fuelRate(frame, { kind: fuelEstimate.fuelKind(frame.fuel), dispL: frame.disp_l, footOff: null });
    frame.fuel_lh = fr.lh;
    frame.fuel_src = fr.src || '';
    frame.fuel_why = fr.why || '';
  }
  lastIngestTimestamp = Date.now();
  if (source !== 'simulator') lastBoxTimestamp = lastIngestTimestamp;
  totalFramesIngested += 1;

  telemetryStream.push({
    t: frame.isoTime,
    rpm: frame.rpm,
    speed: frame.speed,
    temp: frame.temp,
    volt: frame.volt,
    load: frame.load,
    map: frame.map,
    tps: frame.tps,
    ign: frame.ign,
    o2: frame.o2,
    maf: frame.maf,
    stft: frame.stft,
    ltft: frame.ltft,
    frp: frame.frp,
    oil_temp: frame.oil_temp,
    fuel_level: frame.fuel_level,
    amb_temp: frame.amb_temp,
    // Couple calculé par le moteur (PID 62 × 63) : nuage couple × régime de la page Moteur & Boîte
    tq_nm: frame.drive?.torque_nm ?? null,
    // Rapport engagé et levier lu (boîte auto) : changements de rapport du jumeau numérique
    gear: frame.drive?.gear_state === 'gear' && frame.drive.gear > 0 ? frame.drive.gear : null,
    lv: frame.drive?.lever?.state === 'read' ? frame.drive.lever.pos || null : null,
    // Pédales : true appuyée, false relâchée, null pas lue
    brk: frame.pedals ? pedals.pressedOf(frame.pedals).brake : null,
    clu: frame.pedals ? pedals.pressedOf(frame.pedals).clutch : null
  });
  if (telemetryStream.length > MAX_STREAM_POINTS) {
    telemetryStream.shift();
  }

  // Copie vers Supabase (throttled 5s) : seulement pour le simulateur de ce backend.
  // Le boîtier ESP32 envoie lui-même à Warsha (rpc/push_obd_data, avec son propre secret) :
  // renvoyer ses trames ici les doublerait, dans l'ancien format et sous un autre appareil.
  if (source === 'simulator') {
    supabaseService.pushLiveTelemetry(frame).catch(() => {});
  } else {
    syncVehicleWithBox(rawBody, frame).catch(() => {});
    ai.onFrame(frame);
    recordModuleScan(frame);
    recordClearResult(frame);
    recordPedalScan(frame);
    recordPedalCan(frame);
  }

  // Enregistrement auto si nouveaux DTC détectés (hors doublons consécutifs)
  const dtcSig = frame.dtc.map(d => d.code).sort().join(',');
  if (dtcSig && dtcSig !== lastDtcSignature) {
    lastDtcSignature = dtcSig;
    recordDiagnosticSession(frame, false, 'Détection automatique temps réel');
  } else if (!dtcSig) {
    lastDtcSignature = '';
  }

  broadcastWs({
    type: 'telemetry',
    data: frame,
    stats: {
      totalFrames: totalFramesIngested,
      wsClients: wss.clients.size,
      bridgeActive: bridgeState.active,
      simActive: simState.active,
      simScenario: simState.scenario
    }
  });

  return frame;
}

function isDeviceOnline() {
  return lastIngestTimestamp > 0 && (Date.now() - lastIngestTimestamp) < 10000;
}

// ─── WebSocket Server (/ws) ────────────────────────────────────────────────────
wss.on('connection', (ws, req) => {
  const initPayload = {
    type: 'init',
    live: latestTelemetry,
    stream: telemetryStream,
    vehicle: vehicleView(),
    diagnostics: store.diagnostics.slice(0, 50),
    bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError },
    simulator: { active: simState.active, scenario: simState.scenario },
    deviceOnline: isDeviceOnline(),
    stats: { totalFrames: totalFramesIngested, wsClients: wss.clients.size },
    ai: ai.view(),
    test: testView(),
    clear: clearView()
  };
  ws.send(JSON.stringify(initPayload));

  ws.on('message', (msg) => {
    try {
      const parsed = JSON.parse(msg.toString());
      if (parsed.type === 'ingest' && parsed.data) {
        processIncomingFrame(parsed.data, parsed.source || 'ws-device');
      } else if (parsed.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    } catch (e) {}
  });
});

// ─── Pont HTTP vers ESP32 (Optionnel lorsque le backend est sur le LAN) ───────
async function pollEspBridgeOnce() {
  if (!bridgeState.active) return;
  try {
    const base = bridgeState.espUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/data`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    bridgeState.lastError = null;
    bridgeState.lastSuccessAt = new Date().toISOString();
    processIncomingFrame(data, 'esp32-bridge');
  } catch (err) {
    bridgeState.lastError = err.message;
    broadcastWs({
      type: 'bridge_status',
      bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError }
    });
  }
}

function startBridge(espUrl) {
  stopSimulator();
  if (espUrl) {
    bridgeState.espUrl = espUrl.startsWith('http') ? espUrl : `http://${espUrl}`;
  }
  if (bridgeState.timer) clearInterval(bridgeState.timer);
  bridgeState.active = true;
  bridgeState.lastError = null;
  pollEspBridgeOnce();
  bridgeState.timer = setInterval(pollEspBridgeOnce, bridgeState.intervalMs);
  broadcastWs({ type: 'bridge_status', bridge: { active: true, espUrl: bridgeState.espUrl, lastError: null } });
}

function stopBridge() {
  bridgeState.active = false;
  if (bridgeState.timer) {
    clearInterval(bridgeState.timer);
    bridgeState.timer = null;
  }
  broadcastWs({ type: 'bridge_status', bridge: { active: false, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError } });
}

// ─── Simulateur de Scénarios OBD-II Réalistes ──────────────────────────────────
function generateSimTick() {
  simState.phase += 0.14;
  const p = simState.phase;
  const v = store.activeVehicle;

  let rpm = Math.round(820 + Math.abs(Math.sin(p * 0.55)) * 2400 + Math.sin(p * 3) * 45);
  let speed = Math.round(Math.max(0, Math.sin(p * 0.45) * 95 + 25));
  let temp = Math.round(88 + Math.sin(p * 0.2) * 3);
  let volt = Number((14.1 + Math.sin(p * 0.7) * 0.2).toFixed(2));
  let load = Math.round(22 + (speed / 120) * 48);
  let map = Math.round(38 + load * 0.9);
  let tps = Math.round(12 + load * 0.55);
  let stft = Number((Math.sin(p * 1.4) * 2.3).toFixed(1));
  let ltft = Number((Math.cos(p * 0.4) * 1.6).toFixed(1));
  let o2 = Number((0.45 + Math.sin(p * 2.8) * 0.38).toFixed(3));
  let maf = Number((3.8 + (rpm / 1000) * 6.4).toFixed(1));
  let frp = Math.round(350 + load * 9);
  let dtc = [];
  let sys = { sys_mis: true, sys_cat: true, sys_o2: true, sys_egr: true, sys_evap: true, sys_air: true };
  // Freeze frame (mode 02) : état moteur figé au déclenchement du défaut
  let ff = { ff_rpm: 0, ff_spd: 0, ff_tmp: 0, ff_load: 0 };

  switch (simState.scenario) {
    case 'overheat':
      temp = Math.round(109 + Math.sin(p) * 3);
      dtc = ['P0128'];
      ff = { ff_rpm: 2350, ff_spd: 88, ff_tmp: 108, ff_load: 62 };
      break;
    case 'misfire':
      rpm = Math.round(740 + Math.sin(p * 5) * 190);
      stft = 11.4;
      sys.sys_mis = false;
      dtc = ['P0300', 'P0171'];
      ff = { ff_rpm: 780, ff_spd: 0, ff_tmp: 86, ff_load: 31 };
      break;
    case 'rail_pressure':
      frp = Math.round(115 + Math.sin(p) * 15);
      load = 78;
      dtc = ['P0087'];
      ff = { ff_rpm: 3100, ff_spd: 112, ff_tmp: 91, ff_load: 81 };
      break;
    case 'hybrid_hv':
      volt = 12.1;
      rpm = speed < 40 ? 0 : Math.round(1450 + Math.sin(p) * 300);
      dtc = ['P0D00'];
      ff = { ff_rpm: 0, ff_spd: 34, ff_tmp: 72, ff_load: 14 };
      break;
    default:
      break;
  }

  processIncomingFrame({
    rpm, speed, temp, volt, load, map, tps,
    ign: Math.round(12 + Math.sin(p) * 4),
    stft, ltft, o2, maf, frp,
    fuel_level: 68,
    amb_temp: 24,
    oil_temp: temp + 6,
    ...sys,
    ...ff,
    ff_dtc: dtc[0] || '',
    mil: dtc.length > 0,
    ecus: 1,
    readiness_known: true,
    obd_ready: true,
    conn_mode: `Simulateur (${simState.scenario})`,
    proto: 'ISO 15765-4 CAN 11b/500k',
    baud: 500000,
    elm: 'ELM327 v1.5 (Sim)',
    make: v.make,
    model: v.model,
    year: v.year,
    engine: v.engine,
    fuel: v.fuel,
    vin: v.vin,
    dtc
  }, 'simulator');
}

function startSimulator(scenario = 'normal') {
  stopBridge();
  simState.scenario = scenario || 'normal';
  simState.active = true;
  if (simState.timer) clearInterval(simState.timer);
  generateSimTick();
  simState.timer = setInterval(generateSimTick, 1200);
  broadcastWs({ type: 'simulator_status', simulator: { active: true, scenario: simState.scenario } });
}

function stopSimulator() {
  simState.active = false;
  if (simState.timer) {
    clearInterval(simState.timer);
    simState.timer = null;
  }
  broadcastWs({ type: 'simulator_status', simulator: { active: false, scenario: simState.scenario } });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ROUTES API OBD (ESP32 / Pont ──► Backend ──► Frontend)
// ═══════════════════════════════════════════════════════════════════════════════

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'obd-cloud-backend',
    uptime: Math.round(process.uptime()),
    brandsCount: catalog.getAllBrands().length,
    wsClients: wss.clients.size,
    deviceOnline: isDeviceOnline(),
    totalFramesIngested
  });
});

app.get('/api/info', (req, res) => {
  res.json({
    name: 'Inovaria OBD II Backend & WebSocket Hub',
    version: '2.0.0',
    architecture: 'Diaginov / ELM327 -> POST /api/obd/ingest -> WebSocket /ws -> Frontend Studio',
    endpoints: {
      ingest: 'POST /api/obd/ingest',
      live: 'GET /api/obd/live',
      diagnostics: 'GET/POST /api/obd/diagnostics',
      clearDiag: 'PATCH /api/obd/diagnostics/:id/clear',
      vehicle: 'GET/POST /api/obd/vehicle',
      commands: 'POST /api/obd/commands | GET /api/obd/commands/pending',
      bridge: 'POST /api/obd/bridge/start | POST /api/obd/bridge/stop',
      simulator: 'POST /api/obd/simulator',
      warshaSimulator: 'GET /api/warsha-sim | POST /api/warsha-sim',
      brands: 'GET /api/vehicles/brands | GET /api/vehicles/brands/:id',
      vin: 'GET /api/vin/:vin',
      dtc: 'GET /api/dtc/:code',
      reports: 'GET /api/reports/fleet | GET /api/reports/vehicle | GET/POST /api/reports/vehicle/pdf',
      ws: 'WS /ws'
    }
  });
});

const COMMAND_TTL_MS = 2 * 60 * 1000;
function isCommandFresh(cmd) {
  const created = Date.parse(cmd?.createdAt || '') || Number(cmd?.id) || 0;
  return Date.now() - created <= COMMAND_TTL_MS;
}

// ─── Mot de passe atelier (actions qui modifient l'état ou pilotent la voiture) ───
// ADMIN_TOKEN se définit dans les variables d'environnement Render, jamais dans le dépôt.
// En production / sur Render sans ADMIN_TOKEN, ces actions sont refusées (sécurité par défaut).
// Render définit toujours RENDER=true, même si NODE_ENV n'est pas configuré.
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '');
const ADMIN_REQUIRED = Boolean(ADMIN_TOKEN) ||
  process.env.NODE_ENV === 'production' ||
  Boolean(process.env.RENDER);

function adminTokenValid(provided) {
  if (!ADMIN_REQUIRED) return true;
  if (!ADMIN_TOKEN) return false;
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireAdmin(req, res, next) {
  if (adminTokenValid(req.headers['x-admin-token'])) return next();
  if (!ADMIN_TOKEN) {
    return res.status(503).json({
      success: false,
      code: 'ADMIN_TOKEN_NOT_CONFIGURED',
      error: 'Action bloquée : définissez ADMIN_TOKEN dans les variables d\'environnement du serveur.'
    });
  }
  return res.status(401).json({ success: false, code: 'ADMIN_TOKEN_REQUIRED', error: 'Mot de passe atelier requis.' });
}

app.get('/api/auth/check', (req, res) => {
  res.json({
    success: true,
    required: ADMIN_REQUIRED,
    configured: Boolean(ADMIN_TOKEN),
    valid: adminTokenValid(req.headers['x-admin-token'])
  });
});

// 1. Endpoint d'ingestion pour le système OBD (ESP32, pont Python USB, etc.)
app.post('/api/obd/ingest', (req, res) => {
  const providedSecret = req.headers['x-device-secret'] || req.body?.p_secret || req.body?.device_secret;
  if (process.env.STRICT_SECRET === 'true' && providedSecret !== store.deviceSecret) {
    return res.status(401).json({ success: false, error: 'Secret appareil invalide.' });
  }

  const frame = processIncomingFrame(req.body, req.body?.source || 'esp32');
  // Dépiler les commandes en attente pour l'ESP32.
  // Une commande plus vieille que COMMAND_TTL_MS est abandonnée : un effacement ou un
  // redémarrage demandé il y a longtemps ne doit pas s'exécuter au prochain branchement.
  const pending = store.pendingCommands.splice(0, store.pendingCommands.length);
  const commandsToDeliver = pending.filter(isCommandFresh);
  if (modScanRequest && !modScanRequest.deliveredAt && commandsToDeliver.some(c => c.action === 'SCAN_MODULES')) {
    modScanRequest.deliveredAt = new Date().toISOString();
  }
  if (pedalScanRequest && !pedalScanRequest.deliveredAt && commandsToDeliver.some(c => c.action === 'SCAN_IDS')) {
    pedalScanRequest.deliveredAt = new Date().toISOString();
  }
  if (canScanRequest && !canScanRequest.deliveredAt && commandsToDeliver.some(c => c.action === 'SCAN_CAN')) {
    canScanRequest.deliveredAt = new Date().toISOString();
  }
  if (store.clearPending && commandsToDeliver.some(c => c.action === 'CLEAR_DTC')) {
    store.clearPending.deliveredAt = new Date().toISOString();
    broadcastWs({ type: 'clear_state', clear: clearView() });
  }
  if (pending.length > 0) saveStore(store);
  if (pending.length > commandsToDeliver.length) {
    console.log(`[CMD] ${pending.length - commandsToDeliver.length} commande(s) périmée(s) ignorée(s)`);
  }

  res.json({
    success: true,
    receivedAt: frame.isoTime,
    dtcCount: frame.dtc.length,
    commands: commandsToDeliver
  });
});

// 2. Lecture de la dernière télémétrie + historique courbes
app.get('/api/obd/live', (req, res) => {
  res.json({
    success: true,
    online: isDeviceOnline(),
    bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError },
    simulator: { active: simState.active, scenario: simState.scenario },
    vehicle: vehicleView(),
    live: latestTelemetry,
    stream: telemetryStream,
    test: testView(),
    clear: clearView()
  });
});

// 2 bis. Position GPS du téléphone du conducteur (gps_track.js)
// Le téléphone envoie sa position sans mot de passe (comme le boîtier ses trames) ; la lecture
// des positions et des trajets demande le mot de passe atelier : c'est une donnée personnelle.
// Enregistrement : au plus toutes les 30 s pendant l'envoi, et toujours 30 s après la dernière
// position (le téléphone qui s'arrête d'envoyer laisse sa dernière position et la fin du trajet
// enregistrées : le PC les retrouve plus tard, même après un redémarrage du serveur).
let lastGpsSave = 0;
let gpsSaveTimer = null;
function saveGpsSoon() {
  const wait = 30000 - (Date.now() - lastGpsSave);
  if (wait <= 0) {
    lastGpsSave = Date.now();
    saveStore(store);
    return;
  }
  if (gpsSaveTimer) return;
  gpsSaveTimer = setTimeout(() => {
    gpsSaveTimer = null;
    lastGpsSave = Date.now();
    saveStore(store);
  }, wait);
}

app.post('/api/gps', (req, res) => {
  const fix = gpsTrack.parseFix(req.body);
  if (!fix) return res.status(400).json({ success: false, error: 'Position invalide.' });
  try {
    const r = gpsTrack.onFix(store, fix, { test: store.currentTest, frame: latestTelemetry });
    // Météo du lieu (pluie…) pour tous les écrans, sans coordonnées (weather_now.js)
    // Réponse du conducteur (« Il pleut » / « Il ne pleut pas ») : tous les écrans tout de suite
    if (weatherNow.setReport(req.body.wxReport) && weatherNow.view()) broadcastWs({ type: 'weather', weather: weatherNow.view() });
    weatherNow.onFix(fix.lat, fix.lon, (weather) => broadcastWs({ type: 'weather', weather })).catch(() => {});
    // Limitation et panneaux devant, calculés par le téléphone : jumeau numérique des autres écrans
    const road = roadNow.onFix(req.body.road);
    if (road) broadcastWs({ type: 'road', road });
    saveGpsSoon();
    res.json({ success: true, trip: r.tripId, kept: r.added });
  } catch (e) {
    console.error('[GPS] Position :', e.message);
    res.status(500).json({ success: false, error: 'Position non enregistrée.' });
  }
});

// Météo à la position de la voiture (pluie, neige, brouillard…) : publique, sans coordonnées
app.get('/api/weather', (req, res) => {
  res.json({ success: true, weather: weatherNow.view() });
});

// Limitation et panneaux devant la voiture (road_now.js) : publics, sans coordonnées ni nom de rue
app.get('/api/road', (req, res) => {
  res.json({ success: true, road: roadNow.view() });
});

app.get('/api/gps/live', requireAdmin, (req, res) => {
  res.json({ success: true, ...gpsTrack.liveView(store, Number(req.query.since) || 0) });
});

app.get('/api/gps/trips', requireAdmin, (req, res) => {
  res.json({ success: true, trips: gpsTrack.tripList(store) });
});

app.get('/api/gps/trips/:id', requireAdmin, (req, res) => {
  const trip = gpsTrack.tripView(store, req.params.id);
  if (!trip) return res.status(404).json({ success: false, error: 'Trajet introuvable.' });
  res.json({ success: true, trip });
});

app.delete('/api/gps/trips/:id', requireAdmin, (req, res) => {
  if (!gpsTrack.deleteTrip(store, req.params.id)) return res.status(404).json({ success: false, error: 'Trajet introuvable.' });
  saveStore(store, true);
  res.json({ success: true, trips: gpsTrack.tripList(store) });
});

// 3. Historique des sessions de diagnostic
app.get('/api/obd/diagnostics', (req, res) => {
  let list = store.diagnostics;
  if (req.query.make) {
    const mk = req.query.make.toLowerCase();
    list = list.filter(d => (d.make || '').toLowerCase().includes(mk));
  }
  if (req.query.vin) {
    const v = req.query.vin.toUpperCase();
    list = list.filter(d => (d.vin || '').toUpperCase().includes(v));
  }
  res.json({ success: true, total: list.length, data: list });
});

app.post('/api/obd/diagnostics', requireAdmin, (req, res) => {
  const b = req.body || {};
  const frame = normalizeObdFrame({
    ...(latestTelemetry || {}),
    ...b
  }, b.source || 'workshop-save');
  const saved = recordDiagnosticSession(frame, true, b.notes || 'Enregistrement manuel atelier');
  res.status(201).json({ success: true, data: saved });
});

app.patch('/api/obd/diagnostics/:id/clear', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const item = store.diagnostics.find(d => d.id === id);
  if (!item) return res.status(404).json({ success: false, error: 'Session introuvable.' });

  // Marquée « effacée » seulement quand le boîtier confirme l'effacement dans la voiture
  const r = await requestClear({ sessionId: id, label: 'tous les codes (mode 04), depuis l’historique' });
  res.json({ success: true, data: item, relayedToBridge: r.relayedToBridge, clear: clearView() });
});

app.delete('/api/obd/diagnostics/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const idx = store.diagnostics.findIndex(d => d.id === id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Session introuvable.' });
  store.diagnostics.splice(idx, 1);
  saveStore(store);
  supabaseService.deleteDiagnostic(id).catch(() => {});
  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50) });
  res.json({ success: true });
});

// ─── Endpoints Supabase Cloud ──────────────────────────────────────────────────
app.get('/api/supabase/status', async (req, res) => {
  const status = await supabaseService.checkStatus();
  res.json({ success: true, supabase: status, store: remoteStatus() });
});

// Copie permanente des données du site (storage.js) : jamais le secret, seulement l'état
app.get('/api/storage/status', (req, res) => {
  res.json({ success: true, data: remoteStatus() });
});

app.get('/api/supabase/diagnostics', async (req, res) => {
  const limit = Math.min(100, Number(req.query.limit) || 50);
  const data = await supabaseService.fetchDiagnostics(limit);
  res.json({ success: true, total: data.length, data });
});

// ─── Analyse IA du diagnostic ──────────────────────────────────────────────────
app.get('/api/ai/diagnosis', (req, res) => {
  res.json({ success: true, data: ai.view() });
});

// Analyse à la demande (bouton de l'application) : réponse immédiate, résultat par WebSocket.
// Protégée : chaque analyse consomme le quota de la clé API Groq.
app.post('/api/ai/diagnose', requireAdmin, (req, res) => {
  if (!ai.configured()) {
    return res.status(503).json({ success: false, error: 'Analyse IA désactivée : ajoutez GROQ_API_KEY dans les variables d’environnement du serveur.' });
  }
  if (!latestTelemetry || latestTelemetry.source === 'simulator') {
    return res.status(409).json({ success: false, error: 'Aucune donnée du boîtier : branchez-le et mettez le contact.' });
  }
  if (ai.view().status === 'running') {
    return res.status(409).json({ success: false, error: 'Une analyse est déjà en cours.' });
  }
  ai.analyze(latestTelemetry, 'manuel').catch(() => {});
  res.status(202).json({ success: true, started: true });
});

app.post('/api/ai/auto', requireAdmin, (req, res) => {
  ai.setAuto(req.body?.enabled !== false);
  res.json({ success: true, data: ai.view() });
});

// 4. Véhicule actif
app.get('/api/obd/vehicle', (req, res) => {
  res.json({ success: true, data: vehicleView() });
});

app.post('/api/obd/vehicle', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const prevVehicle = store.activeVehicle;
  // Autre voiture choisie sur le site : le VIN de la précédente ne la suit pas
  const forceNew = b.newTest === true;
  if (forceNew && b.vin === undefined) b.vin = '';
  store.activeVehicle = {
    make: b.make || store.activeVehicle.make,
    model: b.model || store.activeVehicle.model,
    year: b.year ? String(b.year) : store.activeVehicle.year,
    engine: b.engine || store.activeVehicle.engine,
    fuel: b.fuel || store.activeVehicle.fuel || 'gasoline',
    cyl: Number(b.cyl || store.activeVehicle.cyl || 4),
    gearbox: validGearbox(b.gearbox) || validGearbox(store.activeVehicle.gearbox) || 'manual',
    // '' ou 0 = non renseigné (le boîtier suppose alors 5 rapports). CVT : rapports simulés
    // (mode manuel), 0 = aucun
    gears: b.gears !== undefined ? validGears(b.gears) : validGears(store.activeVehicle.gears),
    vin: b.vin !== undefined ? String(b.vin).toUpperCase() : store.activeVehicle.vin
  };
  // Puissance / couple maxi (fiche constructeur, carte grise P.2) : ceux de la voiture précédente
  // ne suivent pas une autre voiture
  const keepSpecs = !forceNew && !isOtherCar(prevVehicle, store.activeVehicle);
  Object.assign(store.activeVehicle, driveProfile.cleanSpecs(Object.fromEntries(
    ['powerKw', 'powerRpm', 'torqueNm', 'torqueRpm'].map(k => [k, b[k] !== undefined ? b[k] : (keepSpecs ? prevVehicle[k] : '')])
  )));
  // Cylindrée (cm³, carte grise P.1) : mêmes règles
  store.activeVehicle.displacementCc = cleanCc(b.displacementCc !== undefined ? b.displacementCc : (keepSpecs ? prevVehicle.displacementCc : 0));
  // Pneu et rapports de boîte (page Moteur & Boîte) : mêmes règles
  Object.assign(store.activeVehicle, driveProfile.cleanTransmission(Object.fromEntries(
    Object.keys(driveProfile.cleanTransmission()).map(k => [k, b[k] !== undefined ? b[k] : (keepSpecs ? prevVehicle[k] : undefined)])
  )));
  // Nouveau test : demandé (case cochée), ou automatique si la voiture a changé (sauf case décochée)
  const newTest = forceNew || (b.newTest !== false && store.autoNewTest !== false && isOtherCar(prevVehicle, store.activeVehicle));
  if (newTest) startNewTest('changement de véhicule', prevVehicle);
  else if (store.currentTest) Object.assign(store.currentTest, testIdentity(store.activeVehicle));
  // Fiches par VIN : la voiture précédente (si c'en est une autre), puis celle-ci telle qu'enregistrée
  profiles.remember(store, prevVehicle);
  profiles.remember(store, store.activeVehicle);
  autoVehicle.syncedAt = Date.now();
  queueVehicleForBox();
  saveStore(store);

  // Relayer vers l'ESP32 si le pont HTTP local est actif
  if (bridgeState.active) {
    try {
      await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/set_vehicle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vehicleForBox()),
        signal: AbortSignal.timeout(2500)
      });
    } catch (e) {}
  }

  broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
  res.json({ success: true, data: vehicleView() });
});

// Mode du VIN : 'auto' (lu par le boîtier au branchement) ou 'manual' (saisi dans l'application)
app.post('/api/obd/vehicle/vin-mode', requireAdmin, (req, res) => {
  const mode = req.body?.mode;
  if (mode !== 'auto' && mode !== 'manual') {
    return res.status(400).json({ success: false, error: "Mode attendu : 'auto' ou 'manual'." });
  }
  store.vinMode = mode;
  saveStore(store);
  broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
  // Retour en automatique, boîtier branché : son VIN s'applique tout de suite
  const boxVin = autoVehicle.lastBoxVin;
  if (mode === 'auto' && isDeviceOnline() && boxVin && boxVin !== String(store.activeVehicle.vin || '').toUpperCase()) {
    syncVehicleWithBox({ ecu_vin: boxVin }, latestTelemetry || {}).catch(() => {});
  }
  res.json({ success: true, data: vehicleView() });
});

// VIN saisi dans l'application : décodé, appliqué au véhicule actif ; passe en mode manuel
// pour que le VIN lu par le boîtier ne le remplace pas.
app.post('/api/obd/vehicle/vin', requireAdmin, async (req, res) => {
  const vin = String(req.body?.vin || '').toUpperCase().replace(/[\s-]/g, '');
  if (!VIN_RE.test(vin)) {
    return res.status(400).json({ success: false, error: 'VIN invalide : 17 caractères, chiffres et lettres sauf I, O et Q.' });
  }
  let result = null;
  try {
    result = await vehicleFromVin(vin);
  } catch (e) { /* décodage impossible : le VIN est quand même enregistré */ }
  store.vinMode = 'manual';
  // Décodage impossible : même voiture (VIN appris pour la voiture choisie sans VIN, ou ressaisi) :
  // elle garde sa saisie ; autre voiture : rien de la précédente (marque, pneu, rapports…)
  const prevVin = String(store.activeVehicle.vin || '').toUpperCase();
  const fallback = !VIN_RE.test(prevVin) || prevVin === vin ? { ...store.activeVehicle, vin } : { ...emptyVehicle(), vin };
  setActiveVehicle(result ? result.vehicle : fallback);
  console.log(`[VIN] Saisi dans l'application : ${vin} → ${store.activeVehicle.make} ${store.activeVehicle.model} ${store.activeVehicle.year}`);
  res.json({ success: true, decoded: Boolean(result), fromProfile: Boolean(result?.fromProfile), data: vehicleView() });
});

// 4 ter. Effacement dans la voiture : un ou plusieurs codes, ou tous les codes d'un calculateur
// body.items : [{ ecu: "7E8" | addr: "760", rx: "768", code: "P0133", ftb: "1C" | 28, all: false, name }]
// Adresse de réponse absente : prise dans la liste des calculateurs de la voiture (VW 713 → 77D…)
app.post('/api/obd/dtc/clear', requireAdmin, async (req, res) => {
  const table = moduleTables.tableFor(store.activeVehicle, store);
  const items = (Array.isArray(req.body?.items) ? req.body.items : [])
    .map(it => (it && it.addr && !it.rx ? { ...it, rx: moduleTables.rxFor(table, it.addr) } : it));
  const { targets, rejected } = dtcClear.buildTargets(items);
  if (!targets.length) {
    return res.status(400).json({ success: false, error: rejected[0]?.reason || 'Aucun code à effacer.', rejected });
  }
  const label = targets.map(t => t.all ? `tous les codes ${t.name || t.tx}` : t.code).join(', ');
  const r = await requestClear({ targets, label });
  res.json({ success: true, targets, rejected, command: r.command || null, clear: clearView() });
});

app.get('/api/obd/dtc/clear', (req, res) => {
  res.json({ success: true, data: clearView() });
});

// 4 quater. Test en cours (voiture diagnostiquée) : nouveau test, option automatique
app.get('/api/obd/test', (req, res) => {
  res.json({ success: true, data: testView() });
});

app.post('/api/obd/test/new', requireAdmin, (req, res) => {
  const reason = String(req.body?.reason || 'nouveau test demandé').slice(0, 120);
  const r = startNewTest(reason, store.activeVehicle);
  res.json({ success: true, data: testView(), saved: r.saved });
});

app.post('/api/obd/test/auto', requireAdmin, (req, res) => {
  store.autoNewTest = Boolean(req.body?.enabled);
  saveStore(store);
  broadcastWs({ type: 'test_started', test: testView(), saved: null, reason: '' });
  res.json({ success: true, data: testView() });
});

// 4 bis. Calculateurs (modules) : liste connue + dernière lecture du boîtier
function modulesView() {
  const a = store.activeVehicle || {};
  const scan = latestModuleScan(String(a.vin || '').toUpperCase(), String(a.make || '').toLowerCase(), String(a.model || '').toLowerCase());
  const table = moduleTables.tableFor(a, store);
  const { modules, ...tableInfo } = table;
  return {
    success: true,
    // Adresses lues pour cette voiture : marque (d'après le VIN) ou liste corrigée à l'atelier
    catalog: modules,
    table: tableInfo,
    brandTables: moduleTables.brandTables(),
    scan,
    summary: scan ? ecuModules.summarize(scan.modules) : null,
    // Lecture demandée, pas encore partie vers le boîtier
    pending: store.pendingCommands.some(c => c.action === 'SCAN_MODULES' && isCommandFresh(c)),
    // Suivi de la dernière demande du site, et boîtier joignable ou non
    request: modScanRequestView(),
    box: {
      online: lastBoxTimestamp > 0 && Date.now() - lastBoxTimestamp < 10000,
      simulator: simState.active,
      lastSeenAt: lastBoxTimestamp ? new Date(lastBoxTimestamp).toISOString() : null,
      obdReady: latestTelemetry && latestTelemetry.source !== 'simulator' ? Boolean(latestTelemetry.obd_ready) : null
    }
  };
}

app.get('/api/obd/modules', (req, res) => {
  res.json(modulesView());
});

// Adresses des calculateurs corrigées pour la voiture active : { modules: [{ id, name, addr, rx }] },
// ou { reset: true } pour revenir à la liste de sa marque
app.post('/api/obd/modules/table', requireAdmin, (req, res) => {
  const b = req.body || {};
  const result = moduleTables.setCustom(store, store.activeVehicle, b.reset ? null : b.modules);
  if (result.error) return res.status(400).json({ success: false, error: result.error });
  saveStore(store);
  res.json(modulesView());
});

// 4 quater. Conduite : rapports appris, rapport optimal, puissance et couple de la voiture active
// ─── Contacteurs de frein et d'embrayage (pedals.js) ─────────────────────────
app.get('/api/obd/pedals', (req, res) => {
  res.json({ success: true, ...pedalsView() });
});

// Réglage d'une pédale : { pedal: 'brake' | 'clutch', signal: { tx, rx, req, byte, mask, on } | null }
app.post('/api/obd/pedals', requireAdmin, (req, res) => {
  try {
    const { pedal, signal } = req.body || {};
    pedals.setSignal(store, store.activeVehicle, pedal, signal || null);
    queueVehicleForBox();   // le boîtier lit la nouvelle adresse au prochain envoi
    saveStore(store);
    res.json({ success: true, ...pedalsView() });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Passe de recherche : { tx, rx, svc, from, n, tag: 'off' | 'on' | 'off2' }
app.post('/api/obd/pedals/scan', requireAdmin, (req, res) => {
  try {
    const scan = pedals.cleanScan(req.body || {});
    queuePedalScan(scan);
    console.log(`[PÉDALES] Passe ${scan.tag} demandée au boîtier : ${scan.key}`);
    res.json({ success: true, ...pedalsView() });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Compteurs d'appuis remis à zéro : { pedal: 'brake' | 'clutch' } ou les deux sans pedal
app.delete('/api/obd/pedals/counts', requireAdmin, (req, res) => {
  try {
    pedals.resetCounts(store, store.activeVehicle, req.body?.pedal || null);
    saveStore(store);
    res.json({ success: true, ...pedalsView() });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Passe d'écoute du bus CAN : { tag: 'off' | 'on' | 'off2', w: durée d'écoute par groupe (ms) }
app.post('/api/obd/pedals/can', requireAdmin, (req, res) => {
  try {
    const scan = pedals.cleanCanScan(req.body || {});
    queueCanScan(scan);
    console.log(`[PÉDALES] Écoute ${scan.tag} demandée au boîtier (${scan.payload.w} ms par groupe)`);
    res.json({ success: true, ...pedalsView() });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// Passes d'écoute effacées (voiture active)
app.delete('/api/obd/pedals/can', requireAdmin, (req, res) => {
  pedals.clearCanScans(store, store.activeVehicle);
  saveStore(store);
  res.json({ success: true, ...pedalsView() });
});

// Passes effacées : une plage ({ key }) ou toutes celles de la voiture
app.delete('/api/obd/pedals/scan', requireAdmin, (req, res) => {
  const key = typeof req.body?.key === 'string' ? req.body.key : '';
  pedals.clearScans(store, store.activeVehicle, key);
  saveStore(store);
  res.json({ success: true, ...pedalsView() });
});

app.get('/api/obd/drive', (req, res) => {
  res.json({ success: true, data: driveProfile.profileView(store) });
});

// Pneu et rapports de boîte / pont de la voiture active (page Moteur & Boîte). Gardés sur le
// serveur seulement : pas de commande au boîtier, pas de nouveau test.
app.post('/api/obd/vehicle/transmission', requireAdmin, (req, res) => {
  const b = req.body || {};
  const cur = driveProfile.cleanTransmission(store.activeVehicle);
  const next = driveProfile.cleanTransmission(Object.fromEntries(
    Object.keys(cur).map(k => [k, b[k] !== undefined ? b[k] : cur[k]])
  ));
  if (Array.isArray(b.gearRatios) && b.gearRatios.length && !next.gearRatios.length) {
    return res.status(400).json({ success: false, error: 'Rapports de boîte invalides : 1 à 10 valeurs entre 0,3 et 8.' });
  }
  if (b.finalDrive && !next.finalDrive) {
    return res.status(400).json({ success: false, error: 'Rapport de pont invalide : entre 1,5 et 8.' });
  }
  if (b.finalDrive2 && !next.finalDrive2) {
    return res.status(400).json({ success: false, error: 'Pont 2 invalide : entre 1,5 et 8, avec le pont 1 renseigné.' });
  }
  Object.assign(store.activeVehicle, next);
  profiles.remember(store, store.activeVehicle);   // fiche de cette voiture (VIN)
  saveStore(store);
  broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
  res.json({ success: true, data: vehicleView(), drive: driveProfile.profileView(store) });
});

// Réapprendre la boîte (rapports) ; all = true : aussi les pics de couple / puissance mesurés
app.post('/api/obd/drive/reset', requireAdmin, (req, res) => {
  const done = driveProfile.resetProfile(store, store.activeVehicle, req.body?.all === true);
  if (done) saveStore(store);
  res.json({ success: true, reset: done, data: driveProfile.profileView(store) });
});

// 5. Commandes ESP32 (CLEAR_DTC, RESCAN_DTC, SCAN_MODULES, REBOOT)
app.post('/api/obd/commands', requireAdmin, async (req, res) => {
  const action = String(req.body?.action || '').toUpperCase();
  if (!['CLEAR_DTC', 'RESCAN_DTC', 'SCAN_MODULES', 'REBOOT'].includes(action)) {
    return res.status(400).json({ success: false, error: 'Action invalide.' });
  }
  // Effacement : fait par le boîtier dans la voiture ; la page change quand il a répondu
  if (action === 'CLEAR_DTC') {
    const r = await requestClear({ label: 'tous les codes (mode 04)' });
    return res.json({ success: true, relayedToBridge: r.relayedToBridge, command: r.command || null, clear: clearView() });
  }

  let relayedToBridge = false;
  if (action === 'REBOOT' && bridgeState.active) {
    try {
      await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/reboot`, { signal: AbortSignal.timeout(2500) });
      relayedToBridge = true;
    } catch (e) {}
  }

  // Lecture des calculateurs : adresses de la voiture active, jamais celles envoyées par la page
  if (action === 'SCAN_MODULES') {
    return res.json({ success: true, relayedToBridge: false, command: queueModuleScan(false) });
  }

  const cmd = { id: Date.now(), action, payload: req.body?.payload || null, createdAt: new Date().toISOString() };
  if (!relayedToBridge) {
    store.pendingCommands.push(cmd);
    saveStore(store);
  }
  res.json({ success: true, relayedToBridge, command: cmd });
});

app.get('/api/obd/commands/pending', (req, res) => {
  const cmds = store.pendingCommands.splice(0, store.pendingCommands.length);
  if (cmds.length) saveStore(store);
  if (modScanRequest && !modScanRequest.deliveredAt && cmds.some(c => c.action === 'SCAN_MODULES' && isCommandFresh(c))) {
    modScanRequest.deliveredAt = new Date().toISOString();
  }
  res.json({ success: true, commands: cmds.filter(isCommandFresh) });
});

// 6. Contrôle Pont ESP32 & Simulateur
app.post('/api/obd/bridge/start', requireAdmin, (req, res) => {
  startBridge(req.body?.espUrl || 'http://192.168.4.1');
  res.json({ success: true, bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl } });
});

app.post('/api/obd/bridge/stop', requireAdmin, (req, res) => {
  stopBridge();
  res.json({ success: true, bridge: { active: false, espUrl: bridgeState.espUrl } });
});

app.post('/api/obd/simulator', requireAdmin, (req, res) => {
  const enabled = req.body?.enabled !== false;
  const scenario = req.body?.scenario || 'normal';
  if (enabled) startSimulator(scenario);
  else stopSimulator();
  res.json({ success: true, simulator: { active: simState.active, scenario: simState.scenario } });
});

// Simulateur dédié à Warsha (warsha_simulator.js) : envoie le format du boîtier ESP32
// à Supabase rpc/push_obd_data, une lecture par seconde, avec WARSHA_DEVICE_SECRET.
// Indépendant du simulateur ci-dessus (qui n'alimente que l'application).
// ⚠ Même secret que le boîtier de la voiture de test : ne pas les faire tourner ensemble.
app.get('/api/warsha-sim', (req, res) => {
  res.json({ success: true, simulator: warshaSim.status() });
});

app.post('/api/warsha-sim', requireAdmin, (req, res) => {
  const enabled = req.body?.enabled !== false;
  try {
    const simulator = enabled
      ? warshaSim.start({
          scenario: req.body?.scenario,
          fuel: req.body?.fuel,
          loop: req.body?.loop,
          minutes: req.body?.minutes,
          once: req.body?.once        // une seule lecture (test du secret)
        })
      : warshaSim.stop('arrêt demandé depuis l\'application', true);
    res.json({ success: true, simulator });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message, simulator: warshaSim.status() });
  }
});

// 7. Catalogue 98 Marques, VIN & DTC côté Backend
app.get('/api/vehicles/brands', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const cat = (req.query.category || '').toLowerCase();
  let brands = catalog.getAllBrands();
  if (cat && cat !== 'all') {
    brands = brands.filter(b => b.category.toLowerCase().includes(cat));
  }
  if (q) {
    brands = brands.filter(b =>
      b.name.toLowerCase().includes(q) ||
      (b.aliases || []).some(a => a.toLowerCase().includes(q)) ||
      (b.wmi || []).some(w => w.toLowerCase().includes(q)) ||
      b.models.some(md => md.name.toLowerCase().includes(q))
    );
  }
  res.json({
    success: true,
    total: brands.length,
    data: brands.map(b => ({
      id: b.id,
      name: b.name,
      country: b.country,
      category: b.category,
      color: b.color,
      wmi: b.wmi,
      protocols: b.protocols,
      modelsCount: b.models.length,
      models: req.query.full === '1' ? b.models : undefined
    }))
  });
});

app.get('/api/vehicles/brands/:id', (req, res) => {
  const brand = catalog.getBrandByIdOrName(req.params.id);
  if (!brand) return res.status(404).json({ success: false, error: 'Marque introuvable.' });
  res.json({ success: true, data: brand });
});

// ─── Tables PSA / Constructeur pour décodage VIN enrichi ────────────────────
const PSA_BODY_CODES = { A:'Berline 3 portes',C:'Berline 5 portes',D:'Coupé-Cabriolet',E:'Monospace / MPV',R:'Break / SW',W:'Break / SW (Estate)',U:'Utilitaire / Van',T:'Fourgon',B:'Berline 4 portes',S:'SUV / Crossover' };
const PSA_MODEL_CODES = { '2A':'206','2B':'206+','2C':'206','C9':'207','CA':'208','CB':'2008','CC':'208 II','3A':'307','3B':'307','4A':'308','4B':'308','4C':'308 II','5A':'508','5B':'508','5C':'508 II','6A':'607','8A':'806','8B':'807','DA':'Partner','DB':'Partner Tepee','DC':'Rifter','EA':'Expert','EB':'Traveller','LA':'106','LB':'107','LC':'108','RA':'406','RB':'407','RC':'407','TA':'607','YA':'Bipper','GA':'3008','GB':'3008 II','HA':'5008','HB':'5008 II','WA':'207','FC':'C3','FD':'C3 II','FE':'C3 III','LC':'C4','LD':'C4 II','LE':'C4 III','SC':'C5','SD':'C5 II','SE':'C5 X','DD':'Berlingo','DE':'Berlingo III','MC':'C1','MD':'C1 II','NC':'C2','PC':'C8','TC':'C6','XC':'Xsara Picasso','XD':'C4 Picasso','AC':'Saxo','BC':'Xsara' };
const PSA_ENGINE_207 = {
  A:{disp:'1397',hp:'75',kw:'55',fuel:'Essence',cyl:'4',desc:'1.4i 8V KFV (TU3JP)'},
  B:{disp:'1587',hp:'110',kw:'80',fuel:'Essence',cyl:'4',desc:'1.6 VTi 16V (EP6)'},
  D:{disp:'1587',hp:'120',kw:'88',fuel:'Essence',cyl:'4',desc:'1.6 THP 16V (EP6DT)'},
  F:{disp:'1587',hp:'150',kw:'110',fuel:'Essence',cyl:'4',desc:'1.6 THP 150 (EP6DT)'},
  G:{disp:'1397',hp:'68',kw:'50',fuel:'Diesel',cyl:'4',desc:'1.4 HDi 8V (DV4TD)'},
  H:{disp:'1560',hp:'90',kw:'66',fuel:'Diesel',cyl:'4',desc:'1.6 HDi 16V (DV6ATED4)'},
  J:{disp:'1560',hp:'110',kw:'80',fuel:'Diesel',cyl:'4',desc:'1.6 HDi 16V FAP (DV6TED4)'},
  K:{disp:'1997',hp:'136',kw:'100',fuel:'Diesel',cyl:'4',desc:'2.0 HDi 16V (DW10BTED4)'},
  E:{disp:'1360',hp:'95',kw:'70',fuel:'Essence',cyl:'4',desc:'1.4 VTi 16V (EP3)'},
  C:{disp:'1587',hp:'175',kw:'128',fuel:'Essence',cyl:'4',desc:'1.6 THP 175 RC (EP6DTS)'}
};
const PSA_ENGINE_208 = {
  A:{disp:'1199',hp:'82',kw:'60',fuel:'Essence',cyl:'3',desc:'1.2 PureTech (EB2)'},
  B:{disp:'1199',hp:'110',kw:'81',fuel:'Essence',cyl:'3',desc:'1.2 PureTech Turbo (EB2DT)'},
  D:{disp:'1598',hp:'165',kw:'121',fuel:'Essence',cyl:'4',desc:'1.6 THP GTi (EP6CDTX)'},
  G:{disp:'1398',hp:'68',kw:'50',fuel:'Diesel',cyl:'4',desc:'1.4 HDi (DV4C)'},
  H:{disp:'1560',hp:'92',kw:'68',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi (DV6FD)'},
  J:{disp:'1560',hp:'100',kw:'73',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi FAP (DV6DTED)'},
  E:{disp:'0',hp:'136',kw:'100',fuel:'Électrique',cyl:'0',desc:'Moteur électrique e-208 (50 kWh)'}
};
const PSA_ENGINE_308 = {
  A:{disp:'1199',hp:'110',kw:'81',fuel:'Essence',cyl:'3',desc:'1.2 PureTech (EB2DT)'},
  B:{disp:'1199',hp:'130',kw:'96',fuel:'Essence',cyl:'3',desc:'1.2 PureTech 130 (EB2ADTS)'},
  D:{disp:'1598',hp:'205',kw:'151',fuel:'Essence',cyl:'4',desc:'1.6 THP GTi (EP6CDT)'},
  H:{disp:'1560',hp:'100',kw:'73',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi (DV6FD)'},
  J:{disp:'1560',hp:'120',kw:'88',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi 120 (DV6FC)'},
  K:{disp:'1997',hp:'150',kw:'110',fuel:'Diesel',cyl:'4',desc:'2.0 BlueHDi (DW10FC)'},
  L:{disp:'1997',hp:'180',kw:'133',fuel:'Diesel',cyl:'4',desc:'2.0 BlueHDi 180 GT (DW10FD)'}
};
const PSA_ENGINES_BY_MODEL = { '207': PSA_ENGINE_207, '206': PSA_ENGINE_207, '208': PSA_ENGINE_208, '2008': PSA_ENGINE_208, '308': PSA_ENGINE_308, '308 II': PSA_ENGINE_308, '3008': PSA_ENGINE_308, '3008 II': PSA_ENGINE_308 };

const PSA_PLANTS = { '1':'Aulnay-sous-Bois, France','3':'Poissy, France','4':'Rennes-La Janais, France','5':'Sochaux, France','6':'Buenos Aires, Argentine','7':'Mulhouse, France','8':'Mangualde, Portugal','9':'Vélizy (ingénierie), France',P:'Madrid Villaverde, Espagne',T:'Trnava, Slovaquie',V:'Vigo, Espagne',K:'Kolin, République tchèque',W:'Wuhan, Chine',Z:'Porto Real, Brésil' };

const MFR_ADDRESSES = {
  'Peugeot':'75 Avenue de la Grande Armée, 75116 Paris','Citroën':'7 Rue Henri Sainte-Claire Deville, 92563 Rueil-Malmaison','Citröen':'7 Rue Henri Sainte-Claire Deville, 92563 Rueil-Malmaison',
  'Renault':'13-15 Quai Le Gallo, 92100 Boulogne-Billancourt','Dacia':'Str. Uzinei nr.1, Mioveni, Argeș','DS':'19 Rue des Saussaies, 75008 Paris',
  'Volkswagen':'Berliner Ring 2, 38440 Wolfsburg','BMW':'Petuelring 130, 80809 München','Mercedes':'Mercedesstraße 120, 70372 Stuttgart','Mercedes-Benz':'Mercedesstraße 120, 70372 Stuttgart',
  'Audi':'Auto-Union-Straße 1, 85057 Ingolstadt','Toyota':'1 Toyota-cho, Toyota City, Aichi 471-8571','Honda':'1-1 Minami-Aoyama 2-chome, Minato-ku, Tokyo',
  'Ford':'One American Road, Dearborn, MI 48126','Fiat':'Via Nizza 250, 10126 Torino','Opel':'Bahnhofsplatz 1, 65423 Rüsselsheim am Main',
  'Hyundai':'12 Heolleung-ro, Seocho-gu, Seoul','Kia':'12 Heolleung-ro, Seocho-gu, Seoul','Nissan':'1-1 Takashima, Nishi-ku, Yokohama 220-8686',
  'Mazda':'3-1 Shinchi, Fuchu-cho, Aki-gun, Hiroshima','Suzuki':'300 Takatsuka-cho, Minami-ku, Hamamatsu','Haval / GWM':'2266 Chaoyang South Street, Baoding, Hebei 071000',
  'Volvo':'Assar Gabrielssons Väg, 405 31 Göteborg','Skoda':'tř. Václava Klementa 869, 293 01 Mladá Boleslav','Seat':'Autovía A-2 Km 585, 08760 Martorell, Barcelona',
  'Porsche':'Porscheplatz 1, 70435 Stuttgart-Zuffenhausen','Land Rover':'Abbey Road, Whitley, Coventry CV3 4LF','Jaguar':'Abbey Road, Whitley, Coventry CV3 4LF',
  'Mini':'Plant Oxford, Garsington Road, Oxford OX4 6NL','Alfa Romeo':'Via dei Trattati di Roma 41, Torino','Lamborghini':"Via Modena 12, 40019 Sant'Agata Bolognese",
  'Ferrari':'Via Abetone Inferiore 4, 41053 Maranello','Maserati':'Viale Ciro Menotti 322, 41121 Modena','Bentley':'Pyms Lane, Crewe CW1 3PL',
  'Aston Martin':'Banbury Road, Gaydon, Warwickshire CV35 0DB','McLaren':'McLaren Technology Centre, Woking GU21 4YH','Subaru':'Ebisu Subaru Bldg, Shibuya-ku, Tokyo 150-8554',
  'Mitsubishi':'1-21 Shibaura 3-chome, Minato-ku, Tokyo','Jeep':'1000 Chrysler Drive, Auburn Hills, MI 48326','Dodge':'1000 Chrysler Drive, Auburn Hills, MI 48326',
  'Chrysler':'1000 Chrysler Drive, Auburn Hills, MI 48326','RAM':'1000 Chrysler Drive, Auburn Hills, MI 48326','GMC':'300 Renaissance Center, Detroit, MI 48265',
  'Chevrolet':'300 Renaissance Center, Detroit, MI 48265','Cadillac':'300 Renaissance Center, Detroit, MI 48265','Buick':'300 Renaissance Center, Detroit, MI 48265',
  'Lincoln':'One American Road, Dearborn, MI 48126','Lexus':'1 Toyota-cho, Toyota City, Aichi 471-8571','Infiniti':'1-1 Takashima, Nishi-ku, Yokohama',
  'Acura':'1-1 Minami-Aoyama, Minato-ku, Tokyo','Genesis':'12 Heolleung-ro, Seocho-gu, Seoul','Cupra':'Autovía A-2 Km 585, 08760 Martorell, Barcelona',
};

const MFR_NAMES = {
  'Peugeot':'Automobiles Peugeot','Citroën':'Automobiles Citroën','Renault':'Renault S.A.S.','Dacia':'Automobile Dacia S.A.','DS':'DS Automobiles',
  'Volkswagen':'Volkswagen AG','BMW':'Bayerische Motoren Werke AG','Mercedes':'Mercedes-Benz Group AG','Mercedes-Benz':'Mercedes-Benz Group AG',
  'Audi':'AUDI AG','Toyota':'Toyota Motor Corporation','Honda':'Honda Motor Co., Ltd.','Ford':'Ford Motor Company','Fiat':'Fiat Chrysler Automobiles',
  'Opel':'Opel Automobile GmbH','Hyundai':'Hyundai Motor Company','Kia':'Kia Corporation','Nissan':'Nissan Motor Co., Ltd.',
  'Mazda':'Mazda Motor Corporation','Volvo':'Volvo Car Corporation','Skoda':'ŠKODA AUTO a.s.','Seat':'SEAT, S.A.','Porsche':'Dr. Ing. h.c. F. Porsche AG',
  'Haval / GWM':'Great Wall Motor Company Limited','Alfa Romeo':'Alfa Romeo Automobiles S.p.A.','Ferrari':'Ferrari S.p.A.',
  'Lamborghini':'Automobili Lamborghini S.p.A.','Maserati':'Maserati S.p.A.','Bentley':'Bentley Motors Limited','Aston Martin':'Aston Martin Lagonda Limited',
  'Mini':'BMW AG (MINI Division)','Land Rover':'Jaguar Land Rover Limited','Jaguar':'Jaguar Land Rover Limited',
  'Jeep':'Stellantis N.V.','Dodge':'Stellantis N.V.','Chrysler':'Stellantis N.V.','Subaru':'Subaru Corporation','Mitsubishi':'Mitsubishi Motors Corporation',
};

const COUNTRY_REGIONS = {
  'France':'Europe','Germany':'Europe','Allemagne':'Europe','Italy':'Europe','Italie':'Europe','Spain':'Europe','Espagne':'Europe',
  'United Kingdom':'Europe','UK':'Europe','Czech Republic':'Europe','République tchèque':'Europe','Romania':'Europe','Roumanie':'Europe',
  'Sweden':'Europe','Suède':'Europe','Belgium':'Europe','Netherlands':'Europe','Slovakia':'Europe','Slovaquie':'Europe','Portugal':'Europe',
  'Austria':'Europe','Autriche':'Europe','Poland':'Europe','Pologne':'Europe','Hungary':'Europe','Finland':'Europe','Denmark':'Europe',
  'Japan':'Asie','Japon':'Asie','South Korea':'Asie','Corée du Sud':'Asie','China':'Asie','Chine':'Asie','India':'Asie','Inde':'Asie',
  'Thailand':'Asie','Thaïlande':'Asie','Indonesia':'Asie','Taiwan':'Asie','Malaysia':'Asie',
  'USA':'Amérique du Nord','United States':'Amérique du Nord','Canada':'Amérique du Nord','Mexico':'Amérique du Nord','Mexique':'Amérique du Nord',
  'Brazil':'Amérique du Sud','Brésil':'Amérique du Sud','Argentina':'Amérique du Sud','Argentine':'Amérique du Sud',
  'South Africa':'Afrique','Afrique du Sud':'Afrique','Morocco':'Afrique','Maroc':'Afrique','Algeria':'Afrique','Algérie':'Afrique',
  'Turkey':'Europe/Asie','Turquie':'Europe/Asie','Russia':'Europe','Russie':'Europe',
  'Australia':'Océanie','Australie':'Océanie','New Zealand':'Océanie',
};

function getMfrAddress(make) {
  if (!make) return '';
  const m = make.toUpperCase();
  for (const [k, v] of Object.entries(MFR_ADDRESSES)) {
    if (k.toUpperCase() === m || m.includes(k.toUpperCase()) || k.toUpperCase().includes(m)) return v;
  }
  return '';
}

function getMfrName(make) {
  if (!make) return '';
  const m = make.toUpperCase();
  for (const [k, v] of Object.entries(MFR_NAMES)) {
    if (k.toUpperCase() === m || m.includes(k.toUpperCase()) || k.toUpperCase().includes(m)) return v;
  }
  return make;
}

function getCleanCountry(country) {
  if (!country) return '';
  return country.replace(/\s*\(.*?\)/g, '').trim();
}

function getRegion(country) {
  if (!country) return 'Europe';
  const direct = COUNTRY_REGIONS[country];
  if (direct) return direct;
  const lower = country.toLowerCase();
  for (const [k,v] of Object.entries(COUNTRY_REGIONS)) {
    if (lower.includes(k.toLowerCase()) || k.toLowerCase().includes(lower)) return v;
  }
  return 'Europe';
}

// ─── Validation Checksum ISO-3779 & Plan d'entretien ─────────────────────────
function computeVinCheckDigit(vin) {
  if (!vin || vin.length !== 17) {
    return { applicable: false, valid: null, expected: null, actual: '', label: 'VIN < 17 caractères' };
  }
  const trans = {
    A:1, B:2, C:3, D:4, E:5, F:6, G:7, H:8,
    J:1, K:2, L:3, M:4, N:5, P:7, R:9,
    S:2, T:3, U:4, V:5, W:6, X:7, Y:8, Z:9,
    0:0, 1:1, 2:2, 3:3, 4:4, 5:5, 6:6, 7:7, 8:8, 9:9
  };
  const weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const val = trans[vin[i]];
    if (val === undefined) {
      return { applicable: false, valid: false, expected: null, actual: vin[8], label: 'Caractère invalide' };
    }
    sum += val * weights[i];
  }
  const rem = sum % 11;
  const expected = rem === 10 ? 'X' : String(rem);
  const actual = vin[8];
  const valid = actual === expected;
  const isNorthAmerica = /^[1-5]/.test(vin);
  const label = valid
    ? 'Valide (ISO-3779 ✓)'
    : isNorthAmerica
      ? `Invalide (attendu: ${expected}, lu: ${actual})`
      : `Hors norme NA (calcul ISO: ${expected}, pos. 9: ${actual})`;
  return { applicable: true, valid, expected, actual, isNorthAmerica, label };
}

function buildMaintenancePlan(vehicle = {}) {
  const fuelRaw = String(vehicle.fuelType || vehicle.fuel || '').toLowerCase();
  const isDiesel = fuelRaw.includes('diesel') || fuelRaw.includes('hdi') || fuelRaw.includes('tdi') || fuelRaw.includes('dci');
  const isElectric = fuelRaw.includes('élect') || fuelRaw.includes('elect');
  const isHybrid = fuelRaw.includes('hybri') || fuelRaw.includes('phev');
  const yr = parseInt(vehicle.year, 10) || 2020;
  const age = Math.max(0, new Date().getFullYear() - yr);

  const items = [];
  if (isElectric) {
    items.push(
      { interval: '15 000 km / 1 an', item: 'Contrôle batterie haute tension (SOH / équilibrage cellules)', priority: 'Haute' },
      { interval: '30 000 km / 2 ans', item: 'Liquide de frein & refroidissement circuit batterie/onduleur', priority: 'Moyenne' },
      { interval: '20 000 km / 1 an', item: 'Filtre habitacle, géométrie & usure pneumatiques (couple EV)', priority: 'Normale' }
    );
  } else if (isDiesel) {
    items.push(
      { interval: '15 000 km / 1 an', item: 'Vidange huile moteur (norme C2/C3 FAP) + filtre à huile', priority: 'Haute' },
      { interval: '30 000 km / 2 ans', item: 'Filtre à gasoil (purge eau) + contrôle pression rail & retours injecteurs', priority: 'Haute' },
      { interval: '40 000 km', item: 'Contrôle taux de suie FAP, vanne EGR & circuit suralimentation', priority: 'Moyenne' },
      { interval: '120 000 km / 6 ans', item: 'Kit distribution + pompe à eau + courroie accessoires', priority: 'Critique' }
    );
  } else {
    items.push(
      { interval: '15 000 km / 1 an', item: 'Vidange huile moteur synthétique + filtre à huile & air', priority: 'Haute' },
      { interval: '45 000–60 000 km', item: 'Bougies d\'allumage, contrôle bobines & nettoyage boîtier papillon', priority: 'Moyenne' },
      { interval: '60 000 km / 3 ans', item: 'Contrôle sonde lambda O2 & catalyseur (analyse STFT/LTFT)', priority: 'Moyenne' },
      { interval: '120 000 km / 6 ans', item: 'Kit distribution / contrôle chaîne de distribution', priority: 'Haute' }
    );
  }

  if (isHybrid) {
    items.push({ interval: '15 000 km / 1 an', item: 'Diagnostic batterie HV, ventilation pack & convertisseur DC-DC', priority: 'Haute' });
  }

  items.push({
    interval: age >= 6 ? 'À chaque révision' : 'Tous les 2 ans',
    item: 'Test batterie 12V (repos ≥ 12.4V) & charge alternateur (13.8–14.6V)',
    priority: age >= 6 ? 'Haute' : 'Normale'
  });

  return items;
}

async function decodeVinFull(vinInput) {
  const vinRaw = String(vinInput || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  if (vinRaw.length < 11) return null;

  // 1. Décodage local WMI
  const local = catalog.decodeVinServer(vinRaw) || {};

  // 2. NHTSA vPIC API (enrichissement)
  let nh = {};
  try {
    const nRes = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevin/${vinRaw}?format=json`, { signal: AbortSignal.timeout(4500) });
    const nJson = await nRes.json();
    if (nJson.Results) nJson.Results.forEach(r => {
      if (r.Value && r.Value.trim() && r.Value.trim() !== 'Not Applicable' && r.Value.trim() !== '0') {
        nh[r.Variable] = r.Value.trim();
      }
    });
  } catch (e) { /* Pas de connexion NHTSA — on continue avec le local */ }

  // 3. Année VIN (position 10)
  const yMap = { Y:'2000',1:'2001',2:'2002',3:'2003',4:'2004',5:'2005',6:'2006',7:'2007',8:'2008',9:'2009',A:'2010',B:'2011',C:'2012',D:'2013',E:'2014',F:'2015',G:'2016',H:'2017',J:'2018',K:'2019',L:'2020',M:'2021',N:'2022',P:'2023',R:'2024',S:'2025',T:'2026' };
  const yearChar = vinRaw.charAt(9);
  const yearDecoded = nh['Model Year'] || yMap[yearChar] || local.year || '';

  // 4. Détection PSA (Peugeot / Citroën / DS / Opel PSA)
  const wmi = vinRaw.substring(0, 3);
  const isPsa = ['VF3','VF7','VR3','VF6','VF8','VF1'].includes(wmi) || (wmi.startsWith('VF') && local.make && /Peugeot|Citro|DS /.test(local.make));
  let psaBody = '', psaModel = '', psaEngineInfo = null, psaPlant = '';

  if (isPsa) {
    psaBody = PSA_BODY_CODES[vinRaw.charAt(3)] || '';
    const modelCode = vinRaw.substring(4, 6);
    psaModel = PSA_MODEL_CODES[modelCode] || '';
    const engineCode = vinRaw.charAt(6);
    const engineTable = PSA_ENGINES_BY_MODEL[psaModel];
    if (engineTable && engineTable[engineCode]) {
      psaEngineInfo = engineTable[engineCode];
    }
    if (vinRaw.length >= 12) {
      psaPlant = PSA_PLANTS[vinRaw.charAt(10)] || '';
    }
  }

  // 5. Marque déterminée + correspondance catalogue 98 marques
  const rawMake = nh['Make'] || (isPsa && wmi === 'VF3' ? 'Peugeot' : isPsa && wmi === 'VF7' ? 'Citroën' : '') || local.make || 'Inconnu';
  const catalogBrand = catalog.getBrandByIdOrName(rawMake) || catalog.getBrandByIdOrName(local.make);
  const makeName = catalogBrand?.name || (rawMake === rawMake.toUpperCase() && rawMake.length > 3 ? rawMake.charAt(0).toUpperCase() + rawMake.slice(1).toLowerCase() : rawMake);
  const rawCountry = nh['Plant Country'] || local.country || catalogBrand?.country || (isPsa ? 'France' : '');
  const country = getCleanCountry(rawCountry);
  const region = getRegion(country) || 'Europe';

  // 6. Équipements détectés (NHTSA + dotation constructeur)
  const equipment = [];
  const eqMap = [
    ['ABS', 'Freinage ABS', 'Sécurité', '6142'],
    ['Electronic Stability Control (ESC)', 'Contrôle de stabilité (ESC/ESP)', 'Sécurité', '6150'],
    ['Traction Control', 'Antipatinage (ASR/TCS)', 'Sécurité', '6155'],
    ['Air Bag Loc Front', 'Airbags frontaux', 'Sécurité', '6198'],
    ['Air Bag Loc Side', 'Airbags latéraux', 'Sécurité', '6199'],
    ['Air Bag Loc Curtain', 'Airbags rideaux', 'Sécurité', '6200'],
    ['Tire Pressure Monitoring System (TPMS) Type', 'Surveillance pression pneus (TPMS)', 'Sécurité', '6210'],
    ['Daytime Running Light (DRL)', 'Feux de jour (DRL)', 'Éclairage', '6220'],
    ['Entertainment System', 'Système audio / multimédia', 'Confort', '6144'],
    ['Keyless Ignition', 'Accès & démarrage mains libres', 'Confort', '6180'],
    ['Backup Camera', 'Caméra de recul', 'Aide à la conduite', '6230'],
    ['Forward Collision Warning', 'Alerte collision frontale', 'Aide à la conduite', '6240']
  ];
  eqMap.forEach(([nhKey, label, category, code]) => {
    if (nh[nhKey]) equipment.push({ label, value: nh[nhKey], category, code });
  });
  if (equipment.length === 0 && isPsa) {
    equipment.push(
      { label: 'Freinage ABS + Répartiteur REF', value: 'Série', category: 'Sécurité', code: 'ABS' },
      { label: 'Airbags frontaux & latéraux', value: 'Série', category: 'Sécurité', code: 'AIRBAG' },
      { label: 'Direction assistée électrique / hydraulique', value: 'Série', category: 'Châssis', code: 'DA' },
      { label: 'Verrouillage centralisé à distance', value: 'Série', category: 'Confort', code: 'VC' },
      { label: 'Lève-vitres électriques & rétroviseurs', value: 'Série', category: 'Confort', code: 'LV' },
      { label: 'Système audio & ordinateur de bord', value: 'Série', category: 'Multimédia', code: 'AUDIO' },
      { label: 'Prise diagnostic EOBD / CAN 16 broches', value: 'ISO 15765 / KWP', category: 'Diagnostic', code: 'OBD2' }
    );
  }

  // 7. Construction de la réponse enrichie
  const fuelType = psaEngineInfo?.fuel || nh['Fuel Type - Primary'] || local.fuel || 'Essence';
  const doors = nh['Doors'] || (psaBody.includes('3 portes') ? '3' : '5');
  let displacement = '';
  if (psaEngineInfo?.disp && psaEngineInfo.disp !== '0') displacement = psaEngineInfo.disp + ' cm3';
  else if (nh['Displacement (CC)']) displacement = parseFloat(nh['Displacement (CC)']).toFixed(0) + ' cm3';
  else if (nh['Displacement (L)']) displacement = nh['Displacement (L)'] + ' L';

  let power = '';
  if (psaEngineInfo) power = `${psaEngineInfo.hp} ch / ${psaEngineInfo.kw} kW`;
  else if (nh['Engine Brake (hp) From']) power = nh['Engine Brake (hp) From'] + ' ch' + (nh['Engine KW'] ? ` / ${nh['Engine KW']} kW` : '');

  const modelName = psaModel || nh['Model'] || local.model || '';
  const checkDigit = computeVinCheckDigit(vinRaw);
  const matchedModel = (catalogBrand?.models || []).find(md =>
    modelName && md.name.toLowerCase().includes(modelName.toLowerCase())
  );

  const vehicleObj = {
    make: makeName,
    model: modelName,
    bodyClass: psaBody.includes('Estate') ? 'Break / Estate' : (psaBody || nh['Body Class'] || ''),
    fuelType,
    doors,
    displacement,
    power,
    cylinders: psaEngineInfo?.cyl || nh['Engine Number of Cylinders'] || '4',
    driveType: nh['Drive Type'] || (isPsa ? 'Traction (FWD)' : ''),
    transmission: nh['Transmission Style'] || (isPsa ? 'Manuelle' : ''),
    transmissionSpeeds: nh['Transmission Speeds'] || '',
    engineDesc: psaEngineInfo?.desc || nh['Engine Model'] || local.engine || '',
    engineConfig: nh['Engine Configuration'] || (psaEngineInfo?.cyl === '4' ? '4 cylindres en ligne' : psaEngineInfo?.cyl === '3' ? '3 cylindres en ligne' : ''),
    steeringLocation: nh['Steering Location'] || 'Conduite à gauche (LHD)',
    year: yearDecoded
  };

  return {
    vin: vinRaw,
    internalReportUrl: `/api/reports/vehicle?vin=${encodeURIComponent(vinRaw)}`,
    manufacturer: {
      name: getMfrName(makeName) || nh['Manufacturer Name'] || makeName,
      address: getMfrAddress(makeName) || '',
      country,
      region,
    },
    analysis: {
      vinEntered: vinRaw,
      vinCorrected: vinRaw,
      length: vinRaw.length,
      wmi,
      vds: vinRaw.substring(3, 9),
      vis: vinRaw.substring(9),
      yearIdentifier: yearChar,
      yearDecoded,
      serialNumber: vinRaw.length >= 12 ? vinRaw.substring(11) : vinRaw.substring(9),
      checksum: checkDigit.label,
      checkDigit,
      plant: psaPlant || nh['Plant City'] || nh['Plant Company Name'] || '',
    },
    vehicle: vehicleObj,
    obdProfile: {
      protocols: matchedModel?.protocol || catalogBrand?.protocols || 'OBD-II CAN (ISO 15765-4)',
      category: catalogBrand?.category || 'Auto',
      wmiList: catalogBrand?.wmi || [wmi],
      modelRange: matchedModel?.years || '',
      knownEngines: matchedModel?.engines || ''
    },
    maintenancePlan: buildMaintenancePlan(vehicleObj),
    equipment,
    source: (nh['Make'] ? 'NHTSA vPIC + ' : '') + (isPsa ? 'PSA VDS + ' : '') + (local.source || 'Inovaria WMI'),
    sourceDetails: {
      nhtsa: !!nh['Make'],
      psaVds: isPsa,
      localWmi: !!local.make,
    },
  };
}

app.get('/api/vin/:vin', async (req, res) => {
  const vinRaw = String(req.params.vin || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  if (vinRaw.length < 11) return res.status(400).json({ success: false, error: 'VIN invalide (11-17 caractères requis).' });
  const result = await decodeVinFull(vinRaw);
  res.json({ success: true, data: result });
});

app.get('/api/dtc/:code', (req, res) => {
  const make = req.query.make || store.activeVehicle.make;
  const info = catalog.resolveDtc(req.params.code, make);
  res.json({ success: true, data: info });
});

// ─── Rapports Atelier par Véhicule & Flotte ────────────────────────────────────
function matchesVehicle(entry, targetVin, targetMake, targetModel) {
  const eVin = String(entry.vin || '').toUpperCase().trim();
  const eMake = String(entry.make || '').toLowerCase().trim();
  const eModel = String(entry.model || '').toLowerCase().trim();
  if (targetVin && eVin) return eVin === targetVin;
  if (targetMake) {
    const mkOk = eMake.includes(targetMake) || targetMake.includes(eMake);
    if (!mkOk) return false;
    if (targetModel && eModel) {
      return eModel.includes(targetModel) || targetModel.includes(eModel);
    }
    return true;
  }
  return false;
}

function evaluateVehicleChecks(telemetry, dtcs, sessions, moduleScan = null) {
  const checks = [];
  let score = 100;

  const activeDtcs = dtcs.filter(d => d.activeNow || !d.cleared);
  const criticalDtcs = activeDtcs.filter(d => d.severity === 'critical');
  const warningDtcs = activeDtcs.filter(d => d.severity !== 'critical');

  if (criticalDtcs.length > 0) {
    score -= Math.min(50, criticalDtcs.length * 25);
    checks.push({
      system: 'Calculateur & Codes Défauts (DTC)',
      status: 'critical',
      value: `${criticalDtcs.length} critique(s), ${warningDtcs.length} alerte(s)`,
      detail: `Codes prioritaires : ${criticalDtcs.map(d => d.code).join(', ')}`
    });
  } else if (warningDtcs.length > 0) {
    score -= Math.min(30, warningDtcs.length * 10);
    checks.push({
      system: 'Calculateur & Codes Défauts (DTC)',
      status: 'warn',
      value: `${warningDtcs.length} alerte(s) active(s)`,
      detail: `Codes détectés : ${warningDtcs.map(d => d.code).join(', ')}`
    });
  } else {
    checks.push({
      system: 'Calculateur & Codes Défauts (DTC)',
      status: 'ok',
      value: '0 défaut actif',
      detail: sessions.length > 0 ? `${sessions.length} session(s) analysée(s), aucune anomalie active` : 'Aucune erreur enregistrée'
    });
  }

  if (telemetry) {
    const volt = Number(telemetry.volt || 0);
    if (volt > 0) {
      if (volt < 11.8 || volt > 15.2) {
        score -= 15;
        checks.push({ system: 'Batterie & Alternateur', status: 'critical', value: `${volt.toFixed(2)} V`, detail: volt < 11.8 ? 'Tension critique — batterie déchargée ou défaut alternateur' : 'Surtension régulateur détectée' });
      } else if (volt < 12.4) {
        score -= 8;
        checks.push({ system: 'Batterie & Alternateur', status: 'warn', value: `${volt.toFixed(2)} V`, detail: 'Tension faible au repos — recharge ou test SOH recommandé' });
      } else {
        checks.push({ system: 'Batterie & Alternateur', status: 'ok', value: `${volt.toFixed(2)} V`, detail: volt >= 13.4 ? 'Charge alternateur nominale' : 'Tension batterie au repos correcte' });
      }
    }

    const temp = Number(telemetry.temp || 0);
    if (temp > 0) {
      if (temp >= 105) {
        score -= 20;
        checks.push({ system: 'Refroidissement Moteur', status: 'critical', value: `${Math.round(temp)} °C`, detail: 'Surchauffe moteur détectée — vérifier ventilateur, pompe à eau, thermostat' });
      } else if (temp >= 97) {
        score -= 8;
        checks.push({ system: 'Refroidissement Moteur', status: 'warn', value: `${Math.round(temp)} °C`, detail: 'Température élevée — surveiller circuit LDR' });
      } else {
        checks.push({ system: 'Refroidissement Moteur', status: 'ok', value: `${Math.round(temp)} °C`, detail: 'Température liquide de refroidissement normale' });
      }
    }

    if (telemetry.stft != null && telemetry.ltft != null) {   // ni null (non lu) ni absent
      const totalTrim = Number(telemetry.stft) + Number(telemetry.ltft);
      const absTrim = Math.abs(totalTrim);
      if (absTrim > 15) {
        score -= 12;
        checks.push({ system: 'Injection & Trim Carburant', status: 'critical', value: `STFT ${telemetry.stft}% / LTFT ${telemetry.ltft}%`, detail: totalTrim > 0 ? 'Correction riche excessive (prise d\'air ou pression carburant faible)' : 'Correction pauvre excessive (injecteur fuyard / MAF)' });
      } else if (absTrim > 8) {
        score -= 5;
        checks.push({ system: 'Injection & Trim Carburant', status: 'warn', value: `STFT ${telemetry.stft}% / LTFT ${telemetry.ltft}%`, detail: 'Dérive modérée du mélange air/carburant' });
      } else {
        checks.push({ system: 'Injection & Trim Carburant', status: 'ok', value: `STFT ${telemetry.stft}% / LTFT ${telemetry.ltft}%`, detail: 'Régulation lambda dans les tolérances (±8%)' });
      }
    }

    const monitors = ['sys_mis', 'sys_cat', 'sys_o2', 'sys_egr', 'sys_evap', 'sys_air'];
    const hasMonitors = monitors.some(k => telemetry[k] !== undefined);
    if (hasMonitors) {
      const incomplete = monitors.filter(k => telemetry[k] === false);
      if (incomplete.length > 0) {
        score -= Math.min(12, incomplete.length * 4);
        checks.push({ system: 'Moniteurs Préparation OBD-II', status: 'warn', value: `${6 - incomplete.length}/6 prêts`, detail: `Moniteurs incomplets : ${incomplete.map(k => k.replace('sys_', '').toUpperCase()).join(', ')}` });
      } else {
        checks.push({ system: 'Moniteurs Préparation OBD-II', status: 'ok', value: '6/6 prêts', detail: 'Tous les tests embarqués sont complets (prêt contrôle technique)' });
      }
    }
  } else {
    checks.push({
      system: 'Télémétrie Temps Réel',
      status: 'warn',
      value: 'Non connectée',
      detail: 'Connectez le boîtier Diaginov ou activez le simulateur pour inclure les mesures capteurs'
    });
  }

  // Calculateurs du véhicule (dernière lecture du boîtier : ABS, airbags, BCM…)
  if (moduleScan && !moduleScan.error && Array.isArray(moduleScan.modules)) {
    const sum = ecuModules.summarize(moduleScan.modules);
    const faulty = moduleScan.modules.filter(m => m.state === 'fault');
    const when = new Date(moduleScan.scannedAt).toLocaleDateString('fr-FR');
    if (sum.critical.length > 0) {
      score -= 15;
      checks.push({ system: 'Calculateurs du véhicule', status: 'critical', value: `${sum.faulty} module(s) en défaut`, detail: `Défaut confirmé sur ${sum.critical.join(', ')} — lecture du ${when}` });
    } else if (faulty.length > 0) {
      score -= Math.min(10, faulty.length * 3);
      checks.push({ system: 'Calculateurs du véhicule', status: 'warn', value: `${sum.faulty} module(s) en défaut`, detail: `${faulty.map(m => m.id).join(', ')} — lecture du ${when}` });
    } else {
      checks.push({ system: 'Calculateurs du véhicule', status: 'ok', value: `${sum.answering}/${sum.total} répondent`, detail: `Aucun défaut dans les calculateurs — lecture du ${when}` });
    }
  }

  score = Math.max(5, Math.min(100, Math.round(score)));
  const verdict = score >= 85
    ? { code: 'ok', label: 'CONFORME — Véhicule sain', summary: 'Aucune anomalie critique active relevée sur ce véhicule.' }
    : score >= 60
      ? { code: 'warn', label: 'À SURVEILLER — Entretien conseillé', summary: 'Des alertes mineures ou historiques nécessitent une vérification atelier.' }
      : { code: 'critical', label: 'INTERVENTION REQUISE — Défauts critiques', summary: 'Des défauts critiques ou anomalies moteur ont été détectés.' };

  return { score, verdict, checks };
}

// Kilométrage relevé au compteur (pages Rapports et Véhicule), gardé par VIN avec sa date.
// km vide = relevé effacé.
app.post('/api/reports/odometer', requireAdmin, (req, res) => {
  const vin = String(req.body?.vin || '').toUpperCase().trim();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
    return res.status(400).json({ success: false, error: 'VIN de 17 caractères nécessaire pour garder le kilométrage.' });
  }
  const raw = req.body?.km;
  const map = odometerReadings();
  if (raw === '' || raw === null || raw === undefined) {
    delete map[vin];
  } else {
    const km = Number(raw);
    if (!Number.isFinite(km) || km < 0 || km > 2e6) {
      return res.status(400).json({ success: false, error: 'Kilométrage : un nombre entre 0 et 2 000 000 km.' });
    }
    map[vin] = { km: Math.round(km), at: new Date().toISOString() };
    // Au-delà de 500 voitures : le relevé le plus ancien s'en va
    const vins = Object.keys(map);
    if (vins.length > MAX_ODOMETER_READINGS) {
      vins.sort((a, b) => String(map[a].at).localeCompare(String(map[b].at)));
      for (const v of vins.slice(0, vins.length - MAX_ODOMETER_READINGS)) delete map[v];
    }
  }
  saveStore(store);
  if (String(store.activeVehicle.vin || '').toUpperCase() === vin) {
    broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
  }
  res.json({ success: true, data: manualOdometer(vin) });
});

app.get('/api/reports/fleet', (req, res) => {
  const vehiclesMap = new Map();
  const addVehicleEntry = (v, isActive = false) => {
    const vin = String(v.vin || '').toUpperCase().trim();
    const make = String(v.make || 'Inconnu').trim();
    // « Inconnu » / « — » (VIN pas encore complété) : rien d'affiché
    const model = knownValue(v.model) ? String(v.model).trim() : '';
    const key = vin || `${make.toLowerCase()}|${model.toLowerCase()}`;
    if (!vehiclesMap.has(key)) {
      vehiclesMap.set(key, {
        key,
        vin,
        make,
        model,
        year: knownValue(v.year) ? v.year : '',
        engine: knownValue(v.engine) ? v.engine : '',
        fuel: v.fuel || '',
        isActive,
        sessionsCount: 0,
        activeDtcCount: 0,
        lastSeenAt: null,
        lastTemp: null,
        lastVolt: null
      });
    } else if (isActive) {
      vehiclesMap.get(key).isActive = true;
    }
    return vehiclesMap.get(key);
  };

  if (store.activeVehicle) addVehicleEntry(store.activeVehicle, true);

  // Voitures enregistrées (fiche par VIN, créée dès le premier branchement) : listées même sans
  // diagnostic enregistré, les plus récentes d'abord
  profiles.list(store)
    .sort((a, b) => String(b[1].savedAt).localeCompare(String(a[1].savedAt)))
    .forEach(([vin, p]) => { addVehicleEntry({ ...p, vin }).sheetAt = p.savedAt; });

  store.diagnostics.forEach(d => {
    const item = addVehicleEntry(d, false);
    item.sessionsCount += 1;
    if (!item.lastSeenAt || d.created_at > item.lastSeenAt) {
      item.lastSeenAt = d.created_at;
      item.lastTemp = d.temp;
      item.lastVolt = d.volt;
      if (!item.engine && knownValue(d.engine)) item.engine = d.engine;
      if (!item.year && knownValue(d.year)) item.year = d.year;
    }
    if (!d.cleared) {
      item.activeDtcCount += (d.dtc_codes || []).length;
    }
  });

  res.json({ success: true, total: vehiclesMap.size, data: Array.from(vehiclesMap.values()) });
});

// Rapport d'une voiture (page Rapports et PDF) : q = vin, make, model, year, engine, fuel,
// trip ('all' ou id d'un parcours de trip_stats.js)
async function buildVehicleReport(q = {}) {
  const vinParam = String(q.vin || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  const makeParam = String(q.make || '').trim();
  const modelParam = String(q.model || '').trim();
  const yearParam = String(q.year || '').trim();
  const engineParam = String(q.engine || '').trim();
  const fuelParam = String(q.fuel || '').trim();

  const useActiveFallback = !vinParam && !makeParam;
  const targetVin = vinParam || (useActiveFallback ? String(store.activeVehicle.vin || '').toUpperCase().trim() : '');
  let vinDecoded = null;
  if (targetVin.length >= 11) {
    vinDecoded = await decodeVinFull(targetVin);
  }

  // Fiche gardée pour ce VIN (vehicle_profiles.js) : saisie de l'atelier, passe avant le décodage
  const vinSheet = VIN_RE.test(targetVin) ? profiles.recall(store, targetVin) : null;
  const fromSheet = (k) => (vinSheet && knownValue(vinSheet[k]) ? String(vinSheet[k]) : '');
  const baseMake = makeParam || fromSheet('make') || vinDecoded?.vehicle?.make || (useActiveFallback ? store.activeVehicle.make : '') || 'Véhicule';
  const baseModel = modelParam || fromSheet('model') || vinDecoded?.vehicle?.model || (useActiveFallback ? store.activeVehicle.model : '') || '';
  const baseYear = yearParam || fromSheet('year') || vinDecoded?.vehicle?.year || (useActiveFallback ? store.activeVehicle.year : '') || '';
  const decodedEngine = vinDecoded?.vehicle?.engineDesc && vinDecoded.vehicle.engineDesc !== vinDecoded?.obdProfile?.protocols
    ? vinDecoded.vehicle.engineDesc : '';
  const baseEngine = engineParam || fromSheet('engine') || decodedEngine || (useActiveFallback ? store.activeVehicle.engine : '') || '';
  const baseFuel = fuelParam || fromSheet('fuel') || vinDecoded?.vehicle?.fuelType || (useActiveFallback ? store.activeVehicle.fuel : '') || '';

  const targetMakeLc = baseMake.toLowerCase();
  const targetModelLc = baseModel.toLowerCase();
  const sessions = store.diagnostics.filter(d => matchesVehicle(d, targetVin, targetMakeLc, targetModelLc));

  const activeMatches = store.activeVehicle && matchesVehicle(store.activeVehicle, targetVin, targetMakeLc, targetModelLc);
  // Boîte, pneu, rapports, puissance / couple : la voiture branchée si c'est elle, sinon sa fiche
  // enregistrée (une autre voiture est branchée, ou aucune)
  const savedSheet = activeMatches ? null : reportSheet(vinSheet, targetVin, targetMakeLc, targetModelLc);
  const sheet = activeMatches ? store.activeVehicle : savedSheet?.vehicle || null;
  const liveSnap = activeMatches && latestTelemetry ? latestTelemetry : (sessions[0] || null);

  // Agréger les DTC (actifs en live + historiques de cette voiture)
  const dtcMap = new Map();
  if (activeMatches && latestTelemetry && Array.isArray(latestTelemetry.dtc)) {
    latestTelemetry.dtc.forEach(d => {
      const code = d.code || d;
      const resolved = typeof d === 'object' && d.causes ? d : catalog.resolveDtc(code, baseMake);
      dtcMap.set(code, { ...resolved, activeNow: true, cleared: false, occurrenceCount: 1, lastSeen: latestTelemetry.isoTime });
    });
  }
  sessions.forEach(s => {
    (s.dtc_codes || []).forEach((code, idx) => {
      const detail = (s.dtc_details && s.dtc_details[idx]) || catalog.resolveDtc(code, baseMake);
      if (dtcMap.has(code)) {
        const ex = dtcMap.get(code);
        ex.occurrenceCount += 1;
        if (!s.cleared) ex.cleared = false;
      } else {
        dtcMap.set(code, {
          ...detail,
          activeNow: false,
          cleared: Boolean(s.cleared),
          occurrenceCount: 1,
          lastSeen: s.created_at
        });
      }
    });
  });

  const aggregatedDtcs = Array.from(dtcMap.values());
  const moduleScan = latestModuleScan(targetVin, targetMakeLc, targetModelLc);
  const evaluation = evaluateVehicleChecks(liveSnap, aggregatedDtcs, sessions, moduleScan);

  // Dernier kilométrage lu dans la voiture : en direct, sinon la session la plus récente qui en a un.
  // Relevé au compteur saisi sur le site plus récent (ou aucun relevé du boîtier) : c'est lui.
  const odoSession = sessions.find(s => s.odometer != null);
  const boxOdometer = liveSnap && liveSnap.odometer != null
    ? { km: liveSnap.odometer, readAt: liveSnap.isoTime || liveSnap.created_at, source: 'box' }
    : (odoSession ? { km: odoSession.odometer, readAt: odoSession.created_at, source: 'box' } : null);
  const odometerManual = targetVin ? manualOdometer(targetVin) : null;
  const odoTime = (x) => Date.parse(x || '') || 0;
  const odometer = odometerManual && (!boxOdometer || odoTime(odometerManual.at) > odoTime(boxOdometer.readAt))
    ? { km: odometerManual.km, readAt: odometerManual.at, source: 'manual', driven: odometerManual.driven, estKm: odometerManual.estKm }
    : boxOdometer;
  const catalogBrand = catalog.getBrandByIdOrName(baseMake);

  const report = {
    reportId: `RPT-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${Math.floor(1000 + Math.random() * 9000)}`,
    generatedAt: new Date().toISOString(),
    workshop: 'Inovaria OBD II Studio',
    vehicle: {
      vin: targetVin,
      make: baseMake,
      model: baseModel,
      year: baseYear,
      engine: baseEngine,
      fuel: baseFuel,
      power: vinDecoded?.vehicle?.power || '',
      displacement: vinDecoded?.vehicle?.displacement || '',
      transmission: vinDecoded?.vehicle?.transmission || '',
      driveType: vinDecoded?.vehicle?.driveType || '',
      bodyClass: vinDecoded?.vehicle?.bodyClass || '',
      country: vinDecoded?.manufacturer?.country || catalogBrand?.country || '',
      protocols: liveSnap?.proto || liveSnap?.protocol || vinDecoded?.obdProfile?.protocols || catalogBrand?.protocols || 'ISO 15765-4 CAN'
    },
    vinDetails: vinDecoded,
    odometer,
    odometerManual,
    health: evaluation,
    telemetrySnapshot: liveSnap ? {
      capturedAt: liveSnap.isoTime || liveSnap.created_at,
      source: liveSnap.source || liveSnap.conn_mode || 'Atelier',
      rpm: liveSnap.rpm,
      speed: liveSnap.speed,
      temp: liveSnap.temp,
      volt: liveSnap.volt,
      load: liveSnap.load,
      stft: liveSnap.stft,
      ltft: liveSnap.ltft,
      o2: liveSnap.o2,
      maf: liveSnap.maf,
      frp: liveSnap.frp,
      oil_temp: liveSnap.oil_temp,
      fuel_level: liveSnap.fuel_level,
      ff_rpm: liveSnap.ff_rpm,
      ff_spd: liveSnap.ff_spd,
      ff_tmp: liveSnap.ff_tmp,
      ff_load: liveSnap.ff_load,
      // Données lues complètes (rapport PDF) : absentes d'une session enregistrée (undefined)
      map: liveSnap.map,
      tps: liveSnap.tps,
      ign: liveSnap.ign,
      amb_temp: liveSnap.amb_temp,
      odometer: liveSnap.odometer,
      torque_nm: liveSnap.drive?.torque_nm ?? null,
      power_kw: liveSnap.drive?.power_kw ?? null,
      gear: liveSnap.drive?.gear ?? null,
      ff_dtc: liveSnap.ff_dtc || '',
      mil: liveSnap.mil,
      diesel: liveSnap.diesel,
      readiness_known: liveSnap.readiness_known,
      sys: liveSnap.readiness_known ? {
        mis: liveSnap.sys_mis, cat: liveSnap.sys_cat, o2: liveSnap.sys_o2,
        egr: liveSnap.sys_egr, evap: liveSnap.sys_evap, air: liveSnap.sys_air
      } : null,
      proto: liveSnap.proto || liveSnap.protocol || '',
      elm: liveSnap.elm || '',
      baud: liveSnap.baud,
      ecus: liveSnap.ecus,
      conn_mode: liveSnap.conn_mode || '',
      engine_running: liveSnap.engine_running,
      ecu_vin: liveSnap.ecu_vin || '',
      vin_make: liveSnap.vin_make || '',
      vin_country: liveSnap.vin_country || '',
      vin_year: liveSnap.vin_year || null,
      mode06: Array.isArray(liveSnap.mode06) ? liveSnap.mode06 : [],
      simulated: liveSnap.source === 'simulator'
    } : null,
    dtcs: aggregatedDtcs,
    // Calculateurs du véhicule (dernière lecture du boîtier), null si jamais lus
    modules: moduleScan ? {
      scannedAt: moduleScan.scannedAt,
      error: moduleScan.error,
      modules: moduleScan.modules,
      summary: ecuModules.summarize(moduleScan.modules)
    } : null,
    moduleCatalog: moduleTables.tableFor({ vin: targetVin, make: baseMake, model: baseModel }, store).modules,
    sessions: sessions.slice(0, 25),
    sessionsTotal: sessions.length,
    maintenancePlan: vinDecoded?.maintenancePlan || buildMaintenancePlan({ fuelType: baseFuel, year: baseYear }),
    // Boîte (onglet Véhicule) : voiture branchée, ou fiche enregistrée de cette voiture
    gearbox: sheet && validGearbox(sheet.gearbox)
      ? { type: validGearbox(sheet.gearbox), gears: validGears(sheet.gears) }
      : null,
    // D'où viennent boîte, pneu et rapports : 'active' (voiture branchée), 'saved' (fiche du
    // savedAt), null (ni l'une ni l'autre : non disponibles)
    sheet: activeMatches ? { kind: 'active' } : savedSheet ? { kind: 'saved', savedAt: savedSheet.savedAt } : null,
    logoKey: brandLogos.logoKey(baseMake),
    driving: drivingFor(targetVin, targetMakeLc, targetModelLc, q.trip),
    // Pneu, rapports, courbe moteur (page Moteur & Boîte) : voiture branchée, ou fiche enregistrée
    // (boîte apprise retrouvée par son VIN)
    tech: sheet ? techSheet(driveProfile.profileView(store, sheet)) : null,
    ai: aiDiagnosisFor(targetVin, targetMakeLc, targetModelLc)
  };
  return report;
}

// Fiche enregistrée d'une voiture non branchée : celle de son VIN ; rapport sans VIN complet :
// la plus récente de même marque et modèle. null si aucune (voiture jamais enregistrée avec son VIN).
function reportSheet(vinSheet, targetVin, makeLc, modelLc) {
  if (vinSheet) return { vehicle: profiles.vehicleFrom(vinSheet, targetVin, emptyVehicle()), savedAt: vinSheet.savedAt };
  if (VIN_RE.test(targetVin) || !makeLc || !modelLc) return null;   // autre VIN : jamais la fiche d'une autre voiture
  const hit = profiles.list(store)
    .filter(([, p]) => matchesVehicle({ make: p.make, model: p.model }, '', makeLc, modelLc))
    .sort((a, b) => String(b[1].savedAt).localeCompare(String(a[1].savedAt)))[0];
  return hit ? { vehicle: profiles.vehicleFrom(hit[1], hit[0], emptyVehicle()), savedAt: hit[1].savedAt } : null;
}

// Dernière analyse IA gardée pour cette voiture (même VIN, sinon même marque et modèle), null sinon
function aiDiagnosisFor(targetVin, targetMakeLc, targetModelLc) {
  const list = Array.isArray(store.aiDiagnoses) ? store.aiDiagnoses : [];
  const hit = list.find(r => targetVin && String(r.vin || '').toUpperCase() === targetVin)
    || (!targetVin && targetMakeLc && targetModelLc
      ? list.find(r => String(r.vehicle || '').toLowerCase().includes(`${targetMakeLc} ${targetModelLc}`))
      : null);
  if (!hit || !hit.diagnosis) return null;
  return { created_at: hit.created_at, model: hit.model, dtc_codes: hit.dtc_codes || [], diagnosis: hit.diagnosis };
}

// Parcours enregistrés de cette voiture (trip_stats.js) : vrais d'abord ; le simulateur
// seulement s'il n'y a rien d'autre, et alors signalé dans le rapport
function drivingFor(targetVin, targetMakeLc, targetModelLc, tripParam) {
  const all = (store.tripStats || []).filter(t => matchesVehicle(t, targetVin, targetMakeLc, targetModelLc));
  const real = all.filter(t => !t.simulated && t.sec?.data > 0);
  const pool = real.length ? real : all.filter(t => t.sec?.data > 0);
  const wanted = String(tripParam || 'all');
  const chosen = wanted !== 'all' ? pool.filter(t => t.id === wanted) : pool;
  const merged = tripStats.merge(chosen.length ? chosen : pool);
  return {
    selected: chosen.length && wanted !== 'all' ? wanted : 'all',
    simulated: Boolean(merged?.simulated),
    trips: tripStats.tripList(pool),
    summary: tripStats.summarize(merged)
  };
}

app.get('/api/reports/vehicle', async (req, res) => {
  const report = await buildVehicleReport(req.query);
  // Les tableaux croisés ne servent qu'au PDF : la page n'a besoin que des indicateurs
  if (report.driving?.summary) report.driving.summary = { ...report.driving.summary, grids: undefined, events: undefined };
  res.json({ success: true, data: report });
});

// Rapport expert en PDF. GET (lien direct) ou POST (client, immatriculation et observations
// gardés dans le navigateur, envoyés dans le corps).
async function sendReportPdf(req, res) {
  const q = { ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) };
  try {
    const report = await buildVehicleReport(q);
    const client = q.client && typeof q.client === 'object'
      ? { name: String(q.client.name || '').slice(0, 120), plate: String(q.client.plate || '').slice(0, 30) }
      : { name: String(q.clientName || '').slice(0, 120), plate: String(q.plate || '').slice(0, 30) };
    const pdf = await renderReportPdf(report, {
      client,
      notes: String(q.notes || '').slice(0, 4000),
      tz: String(q.tz || '').slice(0, 60),
      host: req.get('host') || ''
    });
    const v = report.vehicle;
    const name = `Rapport_${[v.make, v.model, v.vin].filter(Boolean).join('_')}_${report.generatedAt.slice(0, 10)}`
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 120);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${q.download === '1' || q.download === true ? 'attachment' : 'inline'}; filename="${name}.pdf"`);
    res.setHeader('Content-Length', pdf.length);
    res.end(pdf);
  } catch (e) {
    console.error('[PDF] Erreur :', e);
    res.status(500).json({ success: false, error: `Rapport PDF impossible : ${e.message}` });
  }
}
app.get('/api/reports/vehicle/pdf', sendReportPdf);
app.post('/api/reports/vehicle/pdf', sendReportPdf);

app.get('/api/dtc/:code', (req, res) => {
  const make = req.query.make || store.activeVehicle.make;
  const info = catalog.resolveDtc(req.params.code, make);
  res.json({ success: true, data: info });
});

// ─── Static Frontend & Shared DB Files ─────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

app.get('/vehicles_db.js', (req, res) => {
  const p = catalog.resolveDataFile('vehicles_db.js');
  if (p) return res.sendFile(p);
  res.status(404).send('// vehicles_db.js non trouvé');
});

app.get('/dtc_db.js', (req, res) => {
  const p = catalog.resolveDataFile('dtc_db.js');
  if (p) return res.sendFile(p);
  res.status(404).send('// dtc_db.js non trouvé');
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, error: 'Endpoint API introuvable.' });
  }
  const idx = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(idx)) return res.sendFile(idx);
  res.json({ message: 'OBD Cloud Backend opérationnel. Placez index.html dans public/.' });
});

// ─── Démarrage Serveur ─────────────────────────────────────────────────────────
// ─── Démarrage Serveur ─────────────────────────────────────────────────────────
if (require.main === module) {
  // Copie Supabase lue avant d'ouvrir le port (10 s au plus) ; si elle arrive plus tard, elle remplace
  // les données du démarrage (le disque de Render est effacé à chaque redémarrage ou mise en veille)
  let listening = false;
  loadRemote(store, (found) => {
    if (!found) return;
    initStore();
    if (listening) {
      console.log('[STORAGE] Copie Supabase arrivée après le démarrage : données du site remplacées.');
      broadcastWs({ type: 'vehicle_updated', vehicle: vehicleView() });
    }
  }).finally(() => { listening = true; startServer(); });

  // Render envoie SIGTERM avant une mise en ligne, un redémarrage ou la mise en veille :
  // dernière copie du store (fichier et Supabase) avant de quitter
  let stopping = false;
  const stop = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`[STORAGE] ${sig} : dernière copie des données…`);
    Promise.race([flushAll(store), new Promise((r) => setTimeout(r, 15000))])
      .catch(() => {})
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

function startServer() {
  server.listen(PORT, () => {
    console.log(`\n🚗  Inovaria OBD II Backend & WebSocket Hub démarré`);
    console.log(`🌐  Frontend Studio : http://localhost:${PORT}`);
    console.log(`🔌  WebSocket Live  : ws://localhost:${PORT}/ws`);
    console.log(`📡  Ingest ESP32    : POST http://localhost:${PORT}/api/obd/ingest`);
    console.log(`📚  Marques chargées: ${catalog.getAllBrands().length}`);
    console.log(ADMIN_TOKEN
      ? '🔒  Mot de passe atelier : actif (ADMIN_TOKEN)\n'
      : ADMIN_REQUIRED
        ? '⚠️  ADMIN_TOKEN absent : commandes voiture BLOQUÉES jusqu\'à sa configuration\n'
        : '⚠️  ADMIN_TOKEN absent : commandes non protégées (mode développement)\n');
  });
}

module.exports = { app, server, processIncomingFrame };
