'use strict';

// ═══════════════════════════════════════════════════════════════
//  ecu_modules.js — Calculateurs du véhicule lus par le boîtier (modules Ford)
//
//  Le boîtier interroge chaque module en UDS sur le CAN 11 bits de la prise OBD
//  (broches 6/14) : présence, défauts (service 19 02), référence (22 F113, sinon F111).
//  Il envoie :
//    "mods":    [[nom, adresse, état, référence, [[code, ftb, statut], …]], …]
//    "mod_seq": +1 à chaque lecture (0 = jamais lue depuis le démarrage du boîtier)
//    "mod_err": lecture impossible (bus, adaptateur, aucune réponse), vide sinon
//  État : 0 pas de réponse, 1 défauts lus, 2 répond mais refuse la lecture des défauts.
//  Rien de cette lecture ne part vers Warsha.
// ═══════════════════════════════════════════════════════════════

// Ordre et noms de l'outil de diagnostic de l'atelier. Adresse de requête Ford (le module
// répond à l'adresse + 8) : manuel atelier Ford Ranger 2019 (418-01) et table FORScan.
// GPSM 701 et IPM-B 7B1 ne sont pas confirmés par le manuel. Même table dans le boîtier
// (obd-firmware/src/dtc_scanner.cpp, kModules).
const MODULES = [
  { id: 'ECM', addr: '7E0', icon: '⚙️', name: 'Module de gestion moteur' },
  { id: 'TCCM', addr: '761', icon: '🛞', name: 'Module de commande de boîte de transfert (4x4)' },
  { id: 'ABS', addr: '760', icon: '🛑', name: 'Système de freinage antiblocage' },
  { id: 'SRS', addr: '737', icon: '🎈', name: 'Airbags et prétensionneurs (retenue gonflable)' },
  { id: 'BCM', addr: '726', icon: '🚗', name: 'Module de commande de carrosserie' },
  { id: 'ACM', addr: '727', icon: '🔊', name: 'Module de commande audio' },
  { id: 'APIM', addr: '7D0', icon: '📱', name: 'Module d’interface accessoires (SYNC, écran)' },
  { id: 'BECM-B', addr: '723', icon: '🔋', name: 'Module de contrôle de l’énergie de la batterie B' },
  { id: 'DCDC', addr: '746', icon: '⚡', name: 'Module du convertisseur DC/DC' },
  { id: 'DDM', addr: '740', icon: '🚪', name: 'Module de porte avant conducteur' },
  { id: 'DSM', addr: '744', icon: '💺', name: 'Module de siège conducteur' },
  { id: 'DSP', addr: '783', icon: '🎛️', name: 'Processeur de signal numérique (audio)' },
  { id: 'FCIM', addr: '7A7', icon: '🎚️', name: 'Module d’interface des commandes avant' },
  { id: 'GPSM', addr: '701', icon: '🛰️', name: 'Module GPS (positionnement global)' },
  { id: 'GWM', addr: '716', icon: '🔀', name: 'Module passerelle A (gateway)' },
  { id: 'IPC', addr: '720', icon: '⏱️', name: 'Tableau de bord (combiné d’instruments)' },
  { id: 'OCSM', addr: '765', icon: '👤', name: 'Classification des occupants (siège passager)' },
  { id: 'PAM', addr: '736', icon: '🅿️', name: 'Module d’aide au stationnement' },
  { id: 'PDM', addr: '741', icon: '🚪', name: 'Module de porte avant passager' },
  { id: 'PSCM', addr: '730', icon: '🎯', name: 'Direction assistée électrique' },
  { id: 'RTM', addr: '751', icon: '📡', name: 'Émetteur-récepteur radio (clés, pression pneus)' },
  { id: 'SCCM', addr: '724', icon: '🕹️', name: 'Module de colonne de direction (commodos)' },
  { id: 'TRM', addr: '791', icon: '🚚', name: 'Module remorque' },
  { id: 'IPM-A', addr: '706', icon: '📷', name: 'Traitement d’image A (caméra avant)' },
  { id: 'IPM-B', addr: '7B1', icon: '🎥', name: 'Traitement d’image B (caméras)' },
  { id: 'C-CM', addr: '764', icon: '🚦', name: 'Régulateur de vitesse (radar)' }
];
const BY_ID = Object.fromEntries(MODULES.map((m) => [m.id, m]));

// Modules dont un défaut confirmé touche la sécurité ou le moteur : « critique » dans le rapport
const SAFETY_IDS = new Set(['ECM', 'ABS', 'SRS', 'PSCM', 'OCSM']);

const UDS_PENDING = 0x04;
const UDS_CONFIRMED = 0x08;

const hex2 = (n) => Number(n).toString(16).toUpperCase().padStart(2, '0');

function decodeDtc(item, make, resolveDtc) {
  if (!Array.isArray(item)) return null;
  const code = String(item[0] || '').toUpperCase();
  if (!/^[PCBU][0-9A-F]{4}$/.test(code)) return null;
  const ftb = Number.isInteger(item[1]) && item[1] >= 0 && item[1] <= 255 ? item[1] : 0;
  const st = Number.isInteger(item[2]) ? item[2] : 0;
  const resolved = resolveDtc ? resolveDtc(code, make) : null;
  return {
    code,
    ftb,
    full: ftb ? `${code}-${hex2(ftb)}` : code,   // notation Ford / FORScan : B1317-1C
    status: (st & UDS_CONFIRMED) ? 'confirmed' : (st & UDS_PENDING) ? 'pending' : 'present',
    desc: resolved?.desc || '',
    severity: resolved?.severity || 'warning'
  };
}

// Trame du boîtier → liste lisible. resolveDtc(code, make) : description des codes.
function decodeModules(raw, make, resolveDtc) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).map((m) => {
    if (!Array.isArray(m)) return null;
    const id = String(m[0] || '').slice(0, 12);
    const def = BY_ID[id];
    const tx = Number.isInteger(m[1]) && m[1] > 0 && m[1] <= 0x7FF ? m[1] : null;
    const dtcs = (Array.isArray(m[4]) ? m[4] : []).slice(0, 80)
      .map((d) => decodeDtc(d, make, resolveDtc))
      .filter(Boolean);
    let state = 'absent';                       // pas de réponse
    if (m[2] === 1) state = dtcs.length ? 'fault' : 'ok';
    else if (m[2] === 2) state = 'no_dtc';      // répond, refuse la lecture des défauts
    return {
      id,
      name: def?.name || id,
      icon: def?.icon || '🧩',
      addr: tx !== null ? tx.toString(16).toUpperCase().padStart(3, '0') : (def?.addr || ''),
      state,
      part: String(m[3] || '').slice(0, 30),
      dtcs
    };
  }).filter((m) => m && m.id);
}

// Résumé d'une lecture : nombre de modules qui répondent, en défaut, critiques
function summarize(modules = []) {
  const answering = modules.filter((m) => m.state !== 'absent');
  const faulty = modules.filter((m) => m.state === 'fault');
  const critical = faulty.filter((m) => SAFETY_IDS.has(m.id) && m.dtcs.some((d) => d.status === 'confirmed'));
  return {
    total: modules.length,
    answering: answering.length,
    faulty: faulty.length,
    dtcCount: faulty.reduce((n, m) => n + m.dtcs.length, 0),
    critical: critical.map((m) => m.id)
  };
}

module.exports = { MODULES, decodeModules, summarize };
