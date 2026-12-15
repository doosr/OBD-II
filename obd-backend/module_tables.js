'use strict';

// ═══════════════════════════════════════════════════════════════
//  module_tables.js — Adresses des calculateurs, selon la marque de la voiture
//
//  Le VIN lu dans la voiture donne la marque (décodage du serveur). La lecture des
//  calculateurs utilise alors les adresses de cette marque, envoyées au boîtier avec la
//  commande SCAN_MODULES : {"m":[["ABS","713","77D"], …]} (nom court, adresse de requête,
//  adresse de réponse, CAN 11 bits, hexadécimal).
//  Chaque marque a sa règle de réponse : Ford, Mazda, Toyota, Hyundai / Kia : requête + 8 ;
//  VW / Audi / Skoda / Seat : + 0x6A ; Renault / Dacia / Nissan : + 0x20 ; PSA : − 0x20 ou − 0x100.
//
//  Seule la table Ford vient d'un manuel d'atelier. Les autres sont les adresses courantes
//  des outils de diagnostic libres : à confirmer sur la voiture (le détail de la lecture
//  montre qui répond). L'atelier peut corriger la liste d'une voiture sur la page Moniteurs :
//  elle remplace alors celle de la marque pour cette voiture (store.moduleTables, clé = VIN,
//  sinon marque + modèle).
// ═══════════════════════════════════════════════════════════════

const ecuModules = require('./ecu_modules');

const MAX_MODULES = 40;
const MAX_CUSTOM_TABLES = 100;

const hex3 = (n) => Number(n).toString(16).toUpperCase().padStart(3, '0');

// Noms et icônes des modules, toutes marques (ceux de Ford d'abord)
const DICT = Object.fromEntries(ecuModules.MODULES.map((m) => [m.id, { name: m.name, icon: m.icon }]));
Object.assign(DICT, {
  TCM: { name: 'Boîte de vitesses (automatique ou robotisée)', icon: '🔁' },
  EPS: { name: 'Direction assistée électrique', icon: '🎯' },
  HVAC: { name: 'Climatisation, chauffage', icon: '❄️' },
  INFO: { name: 'Électronique d’information (écran, radio)', icon: '📻' },
  SCCM: { name: 'Électronique de colonne de direction (commodos)', icon: '🕹️' },
  UCH: { name: 'Unité centrale habitacle (UCH, carrosserie)', icon: '🚗' },
  BSI: { name: 'Boîtier de servitude intelligent (BSI, carrosserie)', icon: '🚗' },
  SMK: { name: 'Clé mains libres (Smart Key)', icon: '🔑' },
  HV: { name: 'Calculateur hybride', icon: '🔋' }
});
for (let a = 0x7e2; a <= 0x7e7; a++) DICT[`OBD-${hex3(a)}`] = { name: `Calculateur OBD ${hex3(a)} (adresse standard)`, icon: '🧩' };

// Une ligne de table : nom court, requête, réponse (hexadécimal)
const M = (id, addr, rx) => ({ id, addr, rx });

const TABLES = [
  {
    brand: 'ford',
    label: 'Ford',
    match: /^(ford|lincoln)\b/,
    verified: true,
    note: '',
    modules: ecuModules.MODULES.map((m) => M(m.id, m.addr, hex3(parseInt(m.addr, 16) + 8)))
  },
  {
    brand: 'mazda',
    label: 'Mazda',
    match: /^mazda\b/,
    note: 'Mazda utilise en général les mêmes adresses que Ford. À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), M('ABS', '760', '768'), M('SRS', '737', '73F'),
      M('IPC', '720', '728'), M('BCM', '726', '72E'), M('PSCM', '730', '738')]
  },
  {
    brand: 'vag',
    label: 'Volkswagen / Audi / Skoda / Seat',
    match: /^(volkswagen|vw|audi|skoda|seat|cupra)\b/,
    note: 'Adresses UDS courantes des VW, Audi, Skoda et Seat récentes (vers 2012 et après). Les modèles plus anciens '
      + '(protocole TP 2.0) ne répondent pas à ces adresses. À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), M('ABS', '713', '77D'), M('SRS', '715', '77F'),
      M('IPC', '714', '77E'), M('BCM', '70E', '778'), M('GWM', '710', '77A'), M('EPS', '712', '77C'),
      M('SCCM', '70C', '776'), M('HVAC', '746', '7B0'), M('INFO', '773', '7DD')]
  },
  {
    brand: 'renault',
    label: 'Renault / Dacia / Nissan',
    match: /^(renault|dacia|nissan)\b/,
    note: 'Adresses courantes Renault, Dacia et Nissan (outils libres CanZE et DDT4All). Les calculateurs anciens '
      + 'répondent en KWP2000 et refusent la lecture UDS 19 02. À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), M('ABS', '740', '760'), M('SRS', '752', '772'),
      M('UCH', '745', '765'), M('IPC', '743', '763'), M('EPS', '742', '762'), M('HVAC', '744', '764')]
  },
  {
    brand: 'hyundai',
    label: 'Hyundai / Kia',
    match: /^(hyundai|kia|genesis)\b/,
    note: 'Adresses courantes Hyundai et Kia (outils libres pour Ioniq, Kona, Niro…). À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), M('ABS', '7D1', '7D9'), M('SRS', '7D2', '7DA'),
      M('EPS', '7D4', '7DC'), M('BCM', '7A0', '7A8'), M('IPC', '7C6', '7CE'), M('HVAC', '7B3', '7BB'),
      M('SMK', '770', '778')]
  },
  {
    brand: 'toyota',
    label: 'Toyota / Lexus',
    match: /^(toyota|lexus)\b/,
    note: 'Adresses courantes Toyota et Lexus. Les modules de carrosserie (adressage étendu) ne sont pas lus, et '
      + 'beaucoup de calculateurs Toyota refusent la lecture UDS 19 02. À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), M('HV', '7E2', '7EA'), M('ABS', '7B0', '7B8'),
      M('SRS', '780', '788'), M('IPC', '7C0', '7C8'), M('HVAC', '7C4', '7CC'), M('EPS', '7A1', '7A9')]
  },
  {
    brand: 'psa',
    label: 'Peugeot / Citroën / DS',
    match: /^(peugeot|citroen|ds)\b/,
    note: 'Adresses courantes PSA (Diagbox). Beaucoup de calculateurs d’avant 2010 répondent en KWP2000 et refusent '
      + 'la lecture UDS 19 02. À confirmer sur la voiture.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '6A9', '689'), M('ABS', '6AD', '68D'), M('SRS', '772', '672'),
      M('BSI', '752', '652')]
  },
  {
    brand: 'gm',
    label: 'Opel / Chevrolet (GM)',
    match: /^(opel|vauxhall|chevrolet|buick|cadillac|gmc|holden|saab)\b/,
    note: 'Sur les voitures GM, seuls le moteur (7E0) et la boîte automatique (7E2) ont des adresses sûres. Les autres '
      + 'modules (airbags, tableau de bord, carrosserie) parlent un autre protocole (GMLAN) et sont souvent sur des '
      + 'réseaux que l’ELM327 ne lit pas (CAN mono-fil broche 1, CAN moyenne vitesse broches 3 et 11). Le moteur '
      + 'refuse souvent la lecture UDS 19 02 : ses défauts restent lus par les modes OBD 03, 07 et 0A (page Codes '
      + 'Défauts). Les Opel récentes sur base PSA (Corsa F, Mokka B, Astra L…) : partir des adresses PSA.',
    modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E2', '7EA')]
  }
];

// Calculateurs OBD standard 7E2 à 7E7 (hybride, autres calculateurs d'émissions)
const OBD_EXTRA = [0x7e2, 0x7e3, 0x7e4, 0x7e5, 0x7e6, 0x7e7].map((a) => M(`OBD-${hex3(a)}`, hex3(a), hex3(a + 8)));

// Haval / GWM : les adresses des autres modules (ABS, airbags, carrosserie…) ne sont pas publiées.
// Seules les adresses OBD standard, sûres, sont mises ici ; l'atelier ajoute les autres.
TABLES.push({
  brand: 'haval',
  label: 'Haval / GWM',
  match: /^(haval|gwm|great wall|wey|tank|ora|poer)\b/,
  note: 'GWM ne publie pas les adresses de ses autres modules (ABS, airbags, tableau de bord, carrosserie) : seuls '
    + 'le moteur, la boîte et les calculateurs OBD standard (7E2 à 7E7, dont l’hybride sur les HEV / PHEV) sont lus. '
    + 'Ajoutez les adresses connues avec « Modifier les adresses ».',
  modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), ...OBD_EXTRA]
});

const GENERIC = {
  brand: 'generic',
  label: 'Adresses OBD standard',
  note: 'Pas de table d’adresses pour cette marque : seuls les calculateurs OBD standard (7E0 à 7E7) sont lus. '
    + 'Ajoutez les adresses des autres modules avec « Modifier les adresses ».',
  modules: [M('ECM', '7E0', '7E8'), M('TCM', '7E1', '7E9'), ...OBD_EXTRA]
};

const ALL = [...TABLES, GENERIC];

function plain(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function brandTable(make) {
  const m = plain(make);
  return TABLES.find((t) => t.match.test(m)) || GENERIC;
}

// Clé de la liste corrigée d'une voiture : VIN, sinon marque + modèle
function vehicleKey(vehicle = {}) {
  const vin = String(vehicle.vin || '').toUpperCase().trim();
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return vin;
  return `${plain(vehicle.make)}|${plain(vehicle.model)}`;
}

function describe(m) {
  const d = DICT[m.id] || {};
  return { id: m.id, name: m.name || d.name || m.id, icon: d.icon || '🧩', addr: m.addr, rx: m.rx };
}

function customTables(store) {
  if (!store.moduleTables || typeof store.moduleTables !== 'object' || Array.isArray(store.moduleTables)) store.moduleTables = {};
  return store.moduleTables;
}

// Adresses à lire pour une voiture : liste corrigée à l'atelier, sinon celle de sa marque
function tableFor(vehicle, store) {
  const base = brandTable(vehicle?.make);
  const key = vehicleKey(vehicle);
  const custom = store ? customTables(store)[key] : null;
  const list = custom && Array.isArray(custom.modules) && custom.modules.length ? custom.modules : base.modules;
  return {
    key,
    brand: base.brand,
    label: base.label,
    note: base.note,
    verified: Boolean(base.verified) && !custom,
    custom: Boolean(custom),
    updatedAt: custom?.updatedAt || null,
    modules: list.map(describe)
  };
}

// Commande SCAN_MODULES : {"m":[["ABS","713","77D"], …]}
function boxPayload(table) {
  return { m: table.modules.slice(0, MAX_MODULES).map((m) => [m.id, m.addr, m.rx]) };
}

// Nom court → module (noms et icônes), pour décoder la lecture envoyée par le boîtier
function lookup(table) {
  const map = new Map();
  for (const [id, d] of Object.entries(DICT)) map.set(id, { id, ...d });
  for (const m of table.modules) map.set(m.id, m);
  return map;
}

// Adresse de réponse d'une adresse de requête, dans la liste de la voiture (effacement ciblé)
function rxFor(table, addr) {
  const a = String(addr || '').toUpperCase();
  return table.modules.find((m) => m.addr === a)?.rx || null;
}

// Liste corrigée à l'atelier pour une voiture ; modules vide ou null = retour à la table de la marque
function setCustom(store, vehicle, modules) {
  const tables = customTables(store);
  const key = vehicleKey(vehicle);
  if (!modules) {
    delete tables[key];
    return { table: tableFor(vehicle, store) };
  }
  if (!Array.isArray(modules) || !modules.length) return { error: 'Au moins un module.' };
  if (modules.length > MAX_MODULES) return { error: `${MAX_MODULES} modules au plus.` };
  const out = [];
  const ids = new Set();
  const addrs = new Set();
  for (const [i, raw] of modules.entries()) {
    const n = i + 1;
    const id = String(raw?.id || '').trim().toUpperCase();
    const addr = String(raw?.addr || '').trim().toUpperCase();
    const rx = String(raw?.rx || '').trim().toUpperCase();
    const name = String(raw?.name || '').trim().slice(0, 60);
    if (!/^[A-Z0-9][A-Z0-9-]{0,9}$/.test(id)) return { error: `Ligne ${n} : nom court de 1 à 10 lettres, chiffres ou tirets.` };
    if (!/^[0-7][0-9A-F]{2}$/.test(addr)) return { error: `Ligne ${n} (${id}) : adresse de requête sur 3 chiffres hexadécimaux, 000 à 7FF.` };
    if (!/^[0-7][0-9A-F]{2}$/.test(rx)) return { error: `Ligne ${n} (${id}) : adresse de réponse sur 3 chiffres hexadécimaux, 000 à 7FF.` };
    if (addr === rx) return { error: `Ligne ${n} (${id}) : la réponse doit venir d’une autre adresse que la requête.` };
    if (ids.has(id)) return { error: `Ligne ${n} : le nom ${id} est déjà pris.` };
    if (addrs.has(addr)) return { error: `Ligne ${n} : l’adresse ${addr} est déjà dans la liste.` };
    ids.add(id);
    addrs.add(addr);
    out.push({ id, addr, rx, ...(name ? { name } : {}) });
  }
  tables[key] = { modules: out, updatedAt: new Date().toISOString() };
  // Liste bornée : les plus anciennes partent
  const keys = Object.keys(tables);
  if (keys.length > MAX_CUSTOM_TABLES) {
    keys.sort((a, b) => String(tables[a].updatedAt).localeCompare(String(tables[b].updatedAt)));
    keys.slice(0, keys.length - MAX_CUSTOM_TABLES).forEach((k) => delete tables[k]);
  }
  return { table: tableFor(vehicle, store) };
}

// Toutes les tables de marque (point de départ dans l'éditeur)
function brandTables() {
  return ALL.map((t) => ({ brand: t.brand, label: t.label, modules: t.modules.map(describe) }));
}

module.exports = { tableFor, boxPayload, lookup, rxFor, setCustom, brandTables, vehicleKey, MAX_MODULES };
