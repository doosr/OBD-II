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

function loadStore() {
  ensureDir();
  try {
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_STORE, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(DEFAULT_STORE));
    }
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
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
  } catch (err) {
    console.error('[STORAGE] Erreur lecture store, réinitialisation:', err.message);
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
}

let saveTimer = null;
function saveStore(store, immediate = false) {
  ensureDir();
  if (immediate) {
    fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2), 'utf8');
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2), 'utf8');
    } catch (err) {
      console.error('[STORAGE] Erreur écriture:', err.message);
    }
  }, 250);
}

module.exports = { loadStore, saveStore, DB_PATH };
