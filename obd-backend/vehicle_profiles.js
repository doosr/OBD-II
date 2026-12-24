// Fiche de chaque voiture, retrouvée par son VIN (store.vehicleProfiles) : marque, modèle, année,
// motorisation, carburant, cylindres, cylindrée, boîte et nombre de rapports, puissance / couple maxi (carte
// grise), pneu, rapports de boîte et de pont. Gardée à chaque « Enregistrer Véhicule », à chaque
// enregistrement du pneu / des rapports (page Moteur & Boîte) et quand une autre voiture prend la
// place de celle-ci. Quand le boîtier relit ce VIN au branchement (ou qu'il est saisi dans le site),
// la fiche revient telle quelle : rien à retaper, pas de décodage.
// Ni nom ni immatriculation du client : ils restent sur l'appareil (site, lib/clients.js).
// Contacteurs de pédales, levier et boîte apprise sont déjà gardés par voiture ailleurs
// (pedals.js, drive_profile.js : même clé, le VIN).

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const MAX_PROFILES = 300;
const FIELDS = ['make', 'model', 'year', 'engine', 'fuel', 'cyl', 'displacementCc', 'gearbox', 'gears', 'powerKw', 'powerRpm',
  'torqueNm', 'torqueRpm', 'tire', 'gearRatios', 'finalDrive', 'finalDrive2', 'finalDriveSplit'];

const known = (x) => Boolean(x) && x !== 'Inconnu' && x !== '—';
const isSet = (v) => {
  if (v === undefined || v === null) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'number') return v > 0;
  return known(String(v).trim());
};
const copy = (v) => (Array.isArray(v) ? [...v] : v);
const vinOf = (x) => String(x || '').toUpperCase().trim();

function all(store) {
  if (!store.vehicleProfiles || typeof store.vehicleProfiles !== 'object' || Array.isArray(store.vehicleProfiles)) store.vehicleProfiles = {};
  return store.vehicleProfiles;
}

// Champs renseignés d'un véhicule (pure, testée)
function pick(vehicle = {}) {
  const out = {};
  for (const k of FIELDS) if (isSet(vehicle[k])) out[k] = copy(vehicle[k]);
  return out;
}

// Fiche de cette voiture remplacée par son état actuel (VIN valide et marque connue). Un champ
// vidé sur le site est vidé dans la fiche. true si la fiche a changé.
function remember(store, vehicle, now = Date.now()) {
  const vin = vinOf(vehicle?.vin);
  if (!VIN_RE.test(vin)) return false;
  const data = pick(vehicle);
  if (!known(data.make)) return false;   // VIN ni décodé ni choisi : rien d'utile à garder
  const map = all(store);
  const old = map[vin];
  if (old) {
    const { savedAt, ...rest } = old;
    if (JSON.stringify(rest) === JSON.stringify(data)) return false;
  }
  map[vin] = { ...data, savedAt: new Date(now).toISOString() };
  // Au-delà de 300 voitures : la fiche la plus ancienne s'en va
  const vins = Object.keys(map);
  if (vins.length > MAX_PROFILES) {
    vins.sort((a, b) => String(map[a].savedAt).localeCompare(String(map[b].savedAt)));
    for (const v of vins.slice(0, vins.length - MAX_PROFILES)) delete map[v];
  }
  return true;
}

// Fiche gardée pour ce VIN, ou null
function recall(store, vin) {
  const p = all(store)[vinOf(vin)];
  return p && known(p.make) ? p : null;
}

// Véhicule d'après la fiche : base (valeurs par défaut, ou véhicule décodé) puis champs de la fiche
// (pure, testée). complete : la fiche suffit (marque et modèle connus), pas besoin de décoder.
function vehicleFrom(profile, vin, base = {}) {
  const v = { ...base };
  for (const k of FIELDS) if (isSet(profile[k])) v[k] = copy(profile[k]);
  v.vin = vinOf(vin);
  return v;
}
const complete = (profile) => Boolean(profile) && known(profile.make) && known(profile.model);

// Toutes les fiches : [[VIN, fiche], …]
function list(store) {
  return Object.entries(all(store)).filter(([, p]) => p && known(p.make));
}

function forget(store, vin) {
  const map = all(store);
  const v = vinOf(vin);
  if (!map[v]) return false;
  delete map[v];
  return true;
}

module.exports = { FIELDS, pick, remember, recall, vehicleFrom, complete, list, forget };
