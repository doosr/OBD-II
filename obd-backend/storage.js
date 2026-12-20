const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'obd_store.json');

const DEFAULT_STORE = {
  deviceSecret: process.env.DEVICE_SECRET || 'dd3694e3-458d-49ad-adba-989c8268cbd7',
  activeVehicle: {
    make: 'Haval / GWM',
    model: 'H6 Gen3 (2021–présent) — 1.5T GW4G15B / 2.0T 7DCT',
    year: '2023',
    engine: '1.5T GW4G15B 7DCT',
    fuel: 'gasoline',
    cyl: 4,
    // Conseil éco du boîtier. '' / 0 = non renseigné : déduit du moteur / modèle au démarrage
    gearbox: '',   // 'manual' | 'auto' | 'cvt'
    gears: 0,      // boîte manuelle : nombre de rapports (4 à 7)
    // Puissance / couple maxi (fiche constructeur) : kW, N·m, régimes « 4000 » ou « 1750-2500 »
    powerKw: 0,
    powerRpm: '',
    torqueNm: 0,
    torqueRpm: '',
    // Pneu (« 205/55 R16 91V ») et rapports de boîte / pont constructeur : page Moteur & Boîte
    tire: '',
    gearRatios: [],
    finalDrive: 0,
    finalDrive2: 0,        // 2e pont (boîte à double embrayage), 0 = un seul pont
    finalDriveSplit: 0,    // dernier rapport sur le pont 1 (ex. 4 : rapports 1 à 4 / 5 à 7)
    vin: ''
  },
  // 'auto' = VIN lu par le boîtier au branchement ; 'manual' = VIN saisi dans l'application
  vinMode: 'auto',
  // Analyse IA (ai_diagnosis.js) : automatique au branchement, derniers résultats gardés
  aiAuto: true,
  aiDiagnoses: [],
  diagnostics: [],
  // Lectures des calculateurs envoyées par le boîtier (ecu_modules.js), la plus récente en premier
  moduleScans: [],
  moduleTables: {},     // adresses des calculateurs corrigées à l'atelier, par voiture (module_tables.js)
  // Contacteurs de frein et d'embrayage (pedals.js) : lecture réglée par voiture, passes de recherche
  pedalSignals: {},
  pedalScans: {},
  // Test en cours (voiture diagnostiquée) ; nouveau test automatique quand la voiture change
  currentTest: null,
  autoNewTest: true,
  // Effacement des codes : demande en attente du boîtier, dernier résultat renvoyé par la voiture
  clearPending: null,
  lastClear: null,
  // Conduite, par voiture (drive_profile.js) : rapports appris, pics de couple / puissance mesurés
  driveProfiles: {},
  pendingCommands: [],
  telemetryLogsCount: 0
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

// Store lu (fichier ou Supabase) complété par les valeurs par défaut
function normalize(parsed) {
  const activeVehicle = { ...DEFAULT_STORE.activeVehicle, ...(parsed.activeVehicle || {}) };
  delete activeVehicle.reverseRatio;   // marche arrière supprimée : ancien champ retiré
  return {
    ...DEFAULT_STORE,
    ...parsed,
    activeVehicle,
    diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics : [],
    moduleScans: Array.isArray(parsed.moduleScans) ? parsed.moduleScans : [],
    pendingCommands: Array.isArray(parsed.pendingCommands) ? parsed.pendingCommands : []
  };
}

function loadStore() {
  ensureDir();
  try {
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_STORE, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(DEFAULT_STORE));
    }
    return normalize(JSON.parse(fs.readFileSync(DB_PATH, 'utf8')));
  } catch (err) {
    console.error('[STORAGE] Erreur lecture store, réinitialisation:', err.message);
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
}

function writeFile(store) {
  try {
    ensureDir();
    fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('[STORAGE] Erreur écriture:', err.message);
  }
}

let saveTimer = null;
function saveStore(store, immediate = false) {
  scheduleRemote(store);
  if (immediate) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    writeFile(store);
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeFile(store);
  }, 250);
}

// ─── Copie permanente dans Supabase ────────────────────────────────────────────
// Sur Render (offre gratuite) le disque est effacé à chaque mise en ligne ou redémarrage :
// le fichier data/obd_store.json repart alors de la version du dépôt. Le store entier est
// donc aussi gardé dans une ligne de la table obd_site_store (supabase_store.sql), lue au
// démarrage et réécrite au plus toutes les 20 s, et toujours à l'arrêt du serveur.
// Accès par les fonctions obd_store_load / obd_store_save, protégées par STORE_SECRET
// (à défaut le mot de passe atelier ADMIN_TOKEN). Sans STORE_SUPABASE_URL et
// STORE_SUPABASE_KEY rien n'est envoyé : aucune valeur par défaut, pour ne jamais écrire
// par erreur dans la base Supabase de Warsha.
const REMOTE_URL = (process.env.STORE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const REMOTE_KEY = (process.env.STORE_SUPABASE_KEY || '').trim();
const REMOTE_SECRET = (process.env.STORE_SECRET || process.env.ADMIN_TOKEN || '').trim();
const REMOTE_ID = (process.env.STORE_ID || 'main').trim();
const REMOTE_MIN_GAP_MS = 20 * 1000;
const REMOTE_DEBOUNCE_MS = 3 * 1000;
const REMOTE_RETRY_MS = 60 * 1000;
const REMOTE_TIMEOUT_MS = 10 * 1000;
const LOCAL_ONLY_KEYS = ['deviceSecret'];   // jamais copié : vient du serveur (DEVICE_SECRET)

const remote = {
  enabled: false,
  reason: '',
  loaded: false,       // lecture faite (ligne trouvée ou absente) : les écritures sont permises
  loading: false,
  found: null,
  loadedAt: null,
  remoteUpdatedAt: null,
  lastSaveAt: null,
  lastBytes: 0,
  saves: 0,
  lastError: null,
  lastErrorAt: null,
  timer: null,
  inFlight: null,
  lastSentJson: '',
  lastWriteAt: 0,
  retryTimer: null
};

if (!REMOTE_URL || !REMOTE_KEY) remote.reason = 'STORE_SUPABASE_URL / STORE_SUPABASE_KEY absents';
else if (!/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(REMOTE_URL)) remote.reason = 'STORE_SUPABASE_URL invalide';
else if (REMOTE_SECRET.length < 8) remote.reason = 'STORE_SECRET (ou ADMIN_TOKEN) absent ou trop court (8 caractères minimum)';
else if (!/^[a-z0-9_-]{1,40}$/.test(REMOTE_ID)) remote.reason = 'STORE_ID invalide';
else remote.enabled = true;

function remoteHeaders() {
  const h = { apikey: REMOTE_KEY, 'Content-Type': 'application/json' };
  // Ancienne clé « anon » (JWT) : aussi en Authorization. Nouvelle clé « sb_publishable_… » : apikey seul
  if (REMOTE_KEY.startsWith('eyJ')) h.Authorization = `Bearer ${REMOTE_KEY}`;
  return h;
}

async function rpc(fn, body) {
  const res = await fetch(`${REMOTE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: remoteHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS)
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try {
      const j = JSON.parse(text);
      if (j.code === 'PGRST202' || res.status === 404) msg = `fonction ${fn} introuvable : exécuter supabase_store.sql dans Supabase`;
      else msg = j.message || msg;
    } catch (e) { /* texte brut */ }
    const err = new Error(`HTTP ${res.status} : ${msg}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

function noteError(err) {
  remote.lastError = err.name === 'TimeoutError' ? 'Supabase ne répond pas (10 s)' : err.message;
  remote.lastErrorAt = new Date().toISOString();
}

function remotePayload(store) {
  const copy = { ...store };
  for (const k of LOCAL_ONLY_KEYS) delete copy[k];
  return copy;
}

// Remplace le contenu du store (même objet : les autres modules en gardent la référence)
function applyLoaded(store, data) {
  const keep = {};
  for (const k of LOCAL_ONLY_KEYS) keep[k] = store[k];
  const next = normalize(data);
  for (const k of Object.keys(store)) if (!(k in next)) delete store[k];
  Object.assign(store, next, keep);
}

// Lecture au démarrage. onLoaded(found) est appelé une fois la lecture réussie, même plus tard
// (Supabase injoignable au démarrage : nouvel essai chaque minute, sans jamais écrire avant).
function loadRemote(store, onLoaded) {
  if (!remote.enabled) {
    console.log(`[STORAGE] Données du site : fichier local seulement (${remote.reason}).`);
    return Promise.resolve(false);
  }
  if (remote.loaded || remote.loading) return Promise.resolve(remote.found);
  remote.loading = true;
  return rpc('obd_store_load', { p_id: REMOTE_ID, p_secret: REMOTE_SECRET })
    .then((row) => {
      remote.loading = false;
      remote.loaded = true;
      remote.loadedAt = new Date().toISOString();
      remote.lastError = null;
      if (row && row.data && typeof row.data === 'object' && !Array.isArray(row.data)) {
        applyLoaded(store, row.data);
        remote.found = true;
        remote.remoteUpdatedAt = row.updated_at || null;
        remote.lastSentJson = JSON.stringify(remotePayload(store));
        writeFile(store);
        console.log(`[STORAGE] Données du site lues dans Supabase (copie du ${row.updated_at || '?'}).`);
      } else {
        remote.found = false;
        console.log('[STORAGE] Aucune copie dans Supabase : première copie depuis le fichier local.');
        scheduleRemote(store, true);
      }
      if (onLoaded) onLoaded(remote.found);
      return remote.found;
    })
    .catch((err) => {
      remote.loading = false;
      noteError(err);
      console.warn(`[STORAGE] Lecture Supabase impossible (${remote.lastError}) : nouvel essai dans 1 min, aucune écriture d'ici là.`);
      clearTimeout(remote.retryTimer);
      remote.retryTimer = setTimeout(() => loadRemote(store, onLoaded), REMOTE_RETRY_MS);
      if (remote.retryTimer.unref) remote.retryTimer.unref();
      return null;
    });
}

function scheduleRemote(store, soon = false) {
  if (!remote.enabled || !remote.loaded || remote.timer) return;
  const wait = Math.max(soon ? 0 : REMOTE_DEBOUNCE_MS, remote.lastWriteAt + REMOTE_MIN_GAP_MS - Date.now());
  remote.timer = setTimeout(() => {
    remote.timer = null;
    flushRemote(store).catch(() => {});
  }, wait);
}

async function flushRemote(store) {
  if (!remote.enabled || !remote.loaded) return false;
  if (remote.inFlight) await remote.inFlight.catch(() => {});
  const json = JSON.stringify(remotePayload(store));
  if (json === remote.lastSentJson) return true;
  remote.lastWriteAt = Date.now();
  remote.inFlight = rpc('obd_store_save', { p_id: REMOTE_ID, p_secret: REMOTE_SECRET, p_data: JSON.parse(json) })
    .then((at) => {
      remote.lastSentJson = json;
      remote.lastSaveAt = typeof at === 'string' ? at : new Date().toISOString();
      remote.lastBytes = Buffer.byteLength(json);
      remote.saves += 1;
      remote.lastError = null;
      return true;
    })
    .catch((err) => {
      noteError(err);
      console.warn(`[STORAGE] Copie Supabase échouée : ${remote.lastError}`);
      // nouvel essai plus tard, même si plus rien ne change
      clearTimeout(remote.retryTimer);
      remote.retryTimer = setTimeout(() => scheduleRemote(store, true), REMOTE_RETRY_MS);
      if (remote.retryTimer.unref) remote.retryTimer.unref();
      return false;
    })
    .finally(() => { remote.inFlight = null; });
  return remote.inFlight;
}

// Arrêt du serveur (Render envoie SIGTERM avant une mise en ligne ou la mise en veille)
async function flushAll(store) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  writeFile(store);
  if (remote.timer) { clearTimeout(remote.timer); remote.timer = null; }
  return flushRemote(store);
}

function remoteStatus() {
  return {
    enabled: remote.enabled,
    reason: remote.enabled ? null : remote.reason,
    host: remote.enabled ? REMOTE_URL.replace(/^https:\/\//, '') : null,
    id: remote.enabled ? REMOTE_ID : null,
    secretSource: process.env.STORE_SECRET ? 'STORE_SECRET' : 'ADMIN_TOKEN',
    loaded: remote.loaded,
    found: remote.found,
    loadedAt: remote.loadedAt,
    remoteUpdatedAt: remote.remoteUpdatedAt,
    lastSaveAt: remote.lastSaveAt,
    lastBytes: remote.lastBytes,
    saves: remote.saves,
    pending: Boolean(remote.timer || remote.inFlight),
    lastError: remote.lastError,
    lastErrorAt: remote.lastErrorAt
  };
}

module.exports = { loadStore, saveStore, loadRemote, flushAll, remoteStatus, DB_PATH };
