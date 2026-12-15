// ═══════════════════════════════════════════════════════════════════════════════
//  all_pids.js — Page « Tous les PID » : décodage, historique, alertes de seuil
//
//  Le boîtier lit en boucle tous les PID (mode 01) que la voiture annonce, quelques-uns par
//  cycle, et envoie leurs octets bruts : "pids" = « PID:octets:n° de lecture,… », "pids_sup" =
//  PID annoncés (bitmap). Les PID des groupes rapide et lent (régime, vitesse, température…)
//  viennent des champs déjà décodés de la trame. Rien de tout cela ne va à Warsha.
//  Formules : SAE J1979 / ISO 15031-5. Un PID dont la formule n'est pas sûre est montré brut.
//
//  Historique : 15 dernières minutes de chaque valeur numérique (graphiques, export CSV).
//  Alertes : seuils mini / maxi par valeur, gardés dans le store ; journal des dépassements.
//  Une alerte en cours se ferme quand sa valeur repasse dans les seuils, ou quand elle n'est
//  plus lue depuis 2 minutes (voiture coupée, boîtier débranché).
// ═══════════════════════════════════════════════════════════════════════════════

const HISTORY_MS = 15 * 60 * 1000;
const HISTORY_MAX = 1200;     // points par valeur
const ALERT_LOG_MAX = 100;
const ALERT_STALE_MS = 2 * 60 * 1000;   // alerte close si sa valeur n'est plus lue depuis 2 min

// ─── Décodage ─────────────────────────────────────────────────────────────────
const r = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const V = (value, unit = '', label = '') => ({ value, unit, label });
const T = (text, label = '') => ({ text, label });
const pct = (x) => r((x * 100) / 255, 1);
const trim = (x) => r((x * 100) / 128 - 100, 1);
const u16 = (b, i) => b[i] * 256 + b[i + 1];
const u32 = (b, i) => ((b[i] * 256 + b[i + 1]) * 256 + b[i + 2]) * 256 + b[i + 3];
const s16 = (b, i) => { const v = u16(b, i); return v >= 0x8000 ? v - 0x10000 : v; };
const hex2 = (x) => x.toString(16).toUpperCase().padStart(2, '0');

function dtcText(a, b) {
  if (!a && !b) return 'aucun';
  return `${'PCBU'[a >> 6]}${(a >> 4) & 3}${(a & 0x0f).toString(16).toUpperCase()}${hex2(b)}`;
}

const FUEL_SYSTEM = {
  0: 'aucun', 1: 'boucle ouverte (moteur froid)', 2: 'boucle fermée (sonde O2)', 4: 'boucle ouverte (charge, décélération)',
  8: 'boucle ouverte (défaut)', 16: 'boucle fermée, défaut d’une sonde'
};
const OBD_STANDARD = {
  1: 'OBD-II (CARB)', 2: 'OBD (EPA)', 3: 'OBD et OBD-II', 4: 'OBD-I', 5: 'non conforme OBD', 6: 'EOBD (Europe)',
  7: 'EOBD et OBD-II', 8: 'EOBD et OBD', 9: 'EOBD, OBD et OBD-II', 10: 'JOBD (Japon)', 11: 'JOBD et OBD-II',
  12: 'JOBD et EOBD', 13: 'JOBD, EOBD et OBD-II', 17: 'EMD', 18: 'EMD+', 19: 'HD OBD-C', 20: 'HD OBD', 21: 'WWH-OBD',
  23: 'HD EOBD-I', 24: 'HD EOBD-I N', 25: 'HD EOBD-II', 26: 'HD EOBD-II N', 28: 'OBDBr-1 (Brésil)', 29: 'OBDBr-2 (Brésil)',
  30: 'KOBD (Corée)', 31: 'IOBD I (Inde)', 32: 'IOBD II (Inde)', 33: 'HD EOBD-IV'
};
const FUEL_TYPE = {
  0: 'non disponible', 1: 'essence', 2: 'méthanol', 3: 'éthanol', 4: 'diesel', 5: 'GPL', 6: 'GNV', 7: 'propane',
  8: 'électrique', 9: 'bicarburation essence', 10: 'bicarburation méthanol', 11: 'bicarburation éthanol',
  12: 'bicarburation GPL', 13: 'bicarburation GNV', 14: 'bicarburation propane', 15: 'bicarburation électricité',
  16: 'bicarburation électrique et thermique', 17: 'hybride essence', 18: 'hybride éthanol', 19: 'hybride diesel',
  20: 'hybride électrique', 21: 'hybride électrique et thermique', 22: 'hybride régénératif', 23: 'bicarburation diesel'
};
const SECONDARY_AIR = { 1: 'en amont du catalyseur', 2: 'en aval du catalyseur', 4: 'air extérieur ou coupé', 8: 'pompe commandée (diagnostic)' };

const o2Narrow = (b) => [V(r(b[0] / 200, 3), 'V', 'Tension'), b[1] === 0xff ? T('non utilisée', 'Correction') : V(trim(b[1]), '%', 'Correction court terme')];
const o2WideV = (b) => [V(r((2 * u16(b, 0)) / 65536, 3), 'λ', 'Lambda'), V(r((8 * u16(b, 2)) / 65536, 3), 'V', 'Tension')];
const o2WideI = (b) => [V(r((2 * u16(b, 0)) / 65536, 3), 'λ', 'Lambda'), V(r(u16(b, 2) / 256 - 128, 2), 'mA', 'Courant')];
const catTemp = (b) => [V(r(u16(b, 0) / 10 - 40, 1), '°C')];
// Valeurs annoncées une à une par un octet de présence (A) : bit i = valeur i présente
const withSupport = (b, list) => list.filter((_, i) => (b[0] >> i) & 1).map((f) => f(b));

// [nom, nombre d'octets attendus, décodage (octets → valeurs) ; null = montré brut]
const TABLE = {
  0x01: ['État des moniteurs depuis l’effacement', 4, (b) => [
    T(b[0] & 0x80 ? 'allumé' : 'éteint', 'Voyant moteur'), V(b[0] & 0x7f, '', 'Codes défaut'),
    T(b[1] & 0x08 ? 'compression (diesel)' : 'étincelle (essence)', 'Allumage')]],
  0x02: ['Code défaut du freeze frame', 2, (b) => [T(dtcText(b[0], b[1]))]],
  0x03: ['État du système d’injection', 2, (b) => [T(FUEL_SYSTEM[b[0]] || `code ${b[0]}`, 'Système 1'), ...(b[1] ? [T(FUEL_SYSTEM[b[1]] || `code ${b[1]}`, 'Système 2')] : [])]],
  0x04: ['Charge moteur calculée', 1, (b) => [V(pct(b[0]), '%')]],
  0x05: ['Température du liquide de refroidissement', 1, (b) => [V(b[0] - 40, '°C')]],
  0x06: ['Correction court terme, banc 1', 1, (b) => [V(trim(b[0]), '%')]],
  0x07: ['Correction long terme, banc 1', 1, (b) => [V(trim(b[0]), '%')]],
  0x08: ['Correction court terme, banc 2', 1, (b) => [V(trim(b[0]), '%')]],
  0x09: ['Correction long terme, banc 2', 1, (b) => [V(trim(b[0]), '%')]],
  0x0a: ['Pression d’essence', 1, (b) => [V(3 * b[0], 'kPa')]],
  0x0b: ['Pression au collecteur d’admission (MAP)', 1, (b) => [V(b[0], 'kPa')]],
  0x0c: ['Régime moteur', 2, (b) => [V(r(u16(b, 0) / 4, 0), 'tr/min')]],
  0x0d: ['Vitesse du véhicule', 1, (b) => [V(b[0], 'km/h')]],
  0x0e: ['Avance à l’allumage', 1, (b) => [V(r(b[0] / 2 - 64, 1), '°')]],
  0x0f: ['Température de l’air d’admission', 1, (b) => [V(b[0] - 40, '°C')]],
  0x10: ['Débit d’air (MAF)', 2, (b) => [V(r(u16(b, 0) / 100, 2), 'g/s')]],
  0x11: ['Position du papillon', 1, (b) => [V(pct(b[0]), '%')]],
  0x12: ['Air secondaire commandé', 1, (b) => [T(SECONDARY_AIR[b[0]] || `code ${b[0]}`)]],
  0x13: ['Sondes O2 présentes (2 bancs)', 1, (b) => [T(['B1', 'B2'].map((bk, k) => {
    const s = [0, 1, 2, 3].filter((i) => (b[0] >> (k * 4 + i)) & 1).map((i) => `S${i + 1}`);
    return s.length ? `${bk} : ${s.join(' ')}` : '';
  }).filter(Boolean).join(' · ') || 'aucune')]],
  0x1c: ['Norme OBD du véhicule', 1, (b) => [T(OBD_STANDARD[b[0]] || `code ${b[0]}`)]],
  0x1d: ['Sondes O2 présentes (4 bancs)', 1, (b) => [T([0, 1, 2, 3].map((k) => {
    const s = [0, 1].filter((i) => (b[0] >> (k * 2 + i)) & 1).map((i) => `S${i + 1}`);
    return s.length ? `B${k + 1} : ${s.join(' ')}` : '';
  }).filter(Boolean).join(' · ') || 'aucune')]],
  0x1e: ['Prise de force (PTO)', 1, (b) => [T(b[0] & 1 ? 'active' : 'inactive')]],
  0x1f: ['Temps depuis le démarrage', 2, (b) => [V(u16(b, 0), 's')]],
  0x21: ['Distance parcourue voyant allumé', 2, (b) => [V(u16(b, 0), 'km')]],
  0x22: ['Pression de rampe (relative au collecteur)', 2, (b) => [V(r(0.079 * u16(b, 0), 1), 'kPa')]],
  0x23: ['Pression de rampe', 2, (b) => [V(10 * u16(b, 0), 'kPa')]],
  0x2c: ['EGR commandée', 1, (b) => [V(pct(b[0]), '%')]],
  0x2d: ['Erreur EGR', 1, (b) => [V(trim(b[0]), '%')]],
  0x2e: ['Purge canister commandée', 1, (b) => [V(pct(b[0]), '%')]],
  0x2f: ['Niveau de carburant', 1, (b) => [V(pct(b[0]), '%')]],
  0x30: ['Montées en température depuis l’effacement', 1, (b) => [V(b[0], '')]],
  0x31: ['Distance depuis l’effacement des codes', 2, (b) => [V(u16(b, 0), 'km')]],
  0x32: ['Pression vapeur canister', 2, (b) => [V(r(s16(b, 0) / 4, 2), 'Pa')]],
  0x33: ['Pression atmosphérique', 1, (b) => [V(b[0], 'kPa')]],
  0x41: ['État des moniteurs, ce trajet', 4, null],
  0x42: ['Tension du calculateur', 2, (b) => [V(r(u16(b, 0) / 1000, 2), 'V')]],
  0x43: ['Charge absolue', 2, (b) => [V(r((u16(b, 0) * 100) / 255, 1), '%')]],
  0x44: ['Richesse commandée (lambda)', 2, (b) => [V(r((2 * u16(b, 0)) / 65536, 3), 'λ')]],
  0x45: ['Position relative du papillon', 1, (b) => [V(pct(b[0]), '%')]],
  0x46: ['Température extérieure', 1, (b) => [V(b[0] - 40, '°C')]],
  0x47: ['Position absolue du papillon B', 1, (b) => [V(pct(b[0]), '%')]],
  0x48: ['Position absolue du papillon C', 1, (b) => [V(pct(b[0]), '%')]],
  0x49: ['Position de la pédale d’accélérateur D', 1, (b) => [V(pct(b[0]), '%')]],
  0x4a: ['Position de la pédale d’accélérateur E', 1, (b) => [V(pct(b[0]), '%')]],
  0x4b: ['Position de la pédale d’accélérateur F', 1, (b) => [V(pct(b[0]), '%')]],
  0x4c: ['Papillon commandé', 1, (b) => [V(pct(b[0]), '%')]],
  0x4d: ['Temps de marche voyant allumé', 2, (b) => [V(u16(b, 0), 'min')]],
  0x4e: ['Temps depuis l’effacement des codes', 2, (b) => [V(u16(b, 0), 'min')]],
  0x4f: ['Valeurs maxi (lambda, sonde O2, MAP)', 4, (b) => [V(b[0], 'λ', 'Lambda maxi'), V(b[1], 'V', 'Tension O2 maxi'), V(b[2], 'mA', 'Courant O2 maxi'), V(b[3] * 10, 'kPa', 'MAP maxi')]],
  0x50: ['Débit d’air maxi', 4, (b) => [V(b[0] * 10, 'g/s')]],
  0x51: ['Type de carburant', 1, (b) => [T(FUEL_TYPE[b[0]] || `code ${b[0]}`)]],
  0x52: ['Taux d’éthanol', 1, (b) => [V(pct(b[0]), '%')]],
  0x53: ['Pression vapeur canister (absolue)', 2, (b) => [V(r(u16(b, 0) / 200, 3), 'kPa')]],
  0x54: ['Pression vapeur canister', 2, (b) => [V(s16(b, 0), 'Pa')]],
  0x55: ['Correction court terme, sonde aval, bancs 1 et 3', 2, (b) => [V(trim(b[0]), '%', 'Banc 1'), V(trim(b[1]), '%', 'Banc 3')]],
  0x56: ['Correction long terme, sonde aval, bancs 1 et 3', 2, (b) => [V(trim(b[0]), '%', 'Banc 1'), V(trim(b[1]), '%', 'Banc 3')]],
  0x57: ['Correction court terme, sonde aval, bancs 2 et 4', 2, (b) => [V(trim(b[0]), '%', 'Banc 2'), V(trim(b[1]), '%', 'Banc 4')]],
  0x58: ['Correction long terme, sonde aval, bancs 2 et 4', 2, (b) => [V(trim(b[0]), '%', 'Banc 2'), V(trim(b[1]), '%', 'Banc 4')]],
  0x59: ['Pression de rampe (absolue)', 2, (b) => [V(10 * u16(b, 0), 'kPa')]],
  0x5a: ['Position relative de la pédale', 1, (b) => [V(pct(b[0]), '%')]],
  0x5b: ['Batterie hybride : vie restante', 1, (b) => [V(pct(b[0]), '%')]],
  0x5c: ['Température de l’huile moteur', 1, (b) => [V(b[0] - 40, '°C')]],
  0x5d: ['Calage de l’injection', 2, (b) => [V(r(u16(b, 0) / 128 - 210, 2), '°')]],
  0x5e: ['Consommation du moteur', 2, (b) => [V(r(u16(b, 0) / 20, 2), 'L/h')]],
  0x5f: ['Exigences d’émissions du véhicule', 1, null],
  0x61: ['Couple demandé par le conducteur', 1, (b) => [V(b[0] - 125, '%')]],
  0x62: ['Couple réel du moteur', 1, (b) => [V(b[0] - 125, '%')]],
  0x63: ['Couple de référence du moteur', 2, (b) => [V(u16(b, 0), 'N·m')]],
  0x64: ['Points de couple du moteur', 5, (b) => [V(b[0] - 125, '%', 'Ralenti'), V(b[1] - 125, '%', 'Point 1'), V(b[2] - 125, '%', 'Point 2'), V(b[3] - 125, '%', 'Point 3'), V(b[4] - 125, '%', 'Point 4')]],
  0x65: ['Entrées / sorties auxiliaires', 2, null],
  0x66: ['Débitmètres d’air', 5, (b) => withSupport(b, [(x) => V(r(u16(x, 1) / 32, 2), 'g/s', 'Capteur A'), (x) => V(r(u16(x, 3) / 32, 2), 'g/s', 'Capteur B')])],
  0x67: ['Températures du liquide de refroidissement', 3, (b) => withSupport(b, [(x) => V(x[1] - 40, '°C', 'Capteur 1'), (x) => V(x[2] - 40, '°C', 'Capteur 2')])],
  0x68: ['Températures de l’air d’admission', 7, (b) => withSupport(b, [1, 2, 3, 4, 5, 6].map((i) => (x) => V(x[i] - 40, '°C', `${i <= 3 ? 'Banc 1' : 'Banc 2'} capteur ${((i - 1) % 3) + 1}`)))],
  0x69: ['EGR commandée et erreur EGR', 7, null],
  0x6a: ['Admission d’air diesel commandée et position', 5, null],
  0x6b: ['Température EGR', 5, null],
  0x6c: ['Papillon commandé et position', 5, null],
  0x6d: ['Pression d’injection (commande)', 11, null],
  0x6e: ['Pression d’injection (régulation)', 9, null],
  0x6f: ['Pression d’entrée du turbo', 3, (b) => withSupport(b, [(x) => V(x[1], 'kPa', 'Capteur A'), (x) => V(x[2], 'kPa', 'Capteur B')])],
  0x70: ['Pression de suralimentation (commande)', 10, null],
  0x71: ['Turbo à géométrie variable (commande)', 6, null],
  0x72: ['Wastegate (commande)', 5, null],
  0x73: ['Pression d’échappement', 5, (b) => withSupport(b, [(x) => V(r(u16(x, 1) / 100, 2), 'kPa', 'Banc 1'), (x) => V(r(u16(x, 3) / 100, 2), 'kPa', 'Banc 2')])],
  0x74: ['Régime du turbo', 5, null],
  0x75: ['Température du turbo A', 7, null],
  0x76: ['Température du turbo B', 7, null],
  0x77: ['Température de l’air après l’échangeur', 5, null],
  0x78: ['Températures des gaz d’échappement, banc 1', 9, (b) => withSupport(b, [1, 3, 5, 7].map((i, k) => (x) => V(r(u16(x, i) / 10 - 40, 1), '°C', `Capteur ${k + 1}`)))],
  0x79: ['Températures des gaz d’échappement, banc 2', 9, (b) => withSupport(b, [1, 3, 5, 7].map((i, k) => (x) => V(r(u16(x, i) / 10 - 40, 1), '°C', `Capteur ${k + 1}`)))],
  0x7a: ['Filtre à particules, banc 1 (pressions)', 7, (b) => withSupport(b, [(x) => V(r(s16(x, 1) / 100, 2), 'kPa', 'Différentielle'), (x) => V(r(u16(x, 3) / 100, 2), 'kPa', 'Entrée'), (x) => V(r(u16(x, 5) / 100, 2), 'kPa', 'Sortie')])],
  0x7b: ['Filtre à particules, banc 2 (pressions)', 7, (b) => withSupport(b, [(x) => V(r(s16(x, 1) / 100, 2), 'kPa', 'Différentielle'), (x) => V(r(u16(x, 3) / 100, 2), 'kPa', 'Entrée'), (x) => V(r(u16(x, 5) / 100, 2), 'kPa', 'Sortie')])],
  0x7c: ['Température du filtre à particules', 9, null],
  0x7d: ['Zone de contrôle NOx (NTE)', 1, null],
  0x7e: ['Zone de contrôle particules (NTE)', 1, null],
  0x7f: ['Temps de fonctionnement du moteur', 13, (b) => withSupport(b, [(x) => V(u32(x, 1), 's', 'Total'), (x) => V(u32(x, 5), 's', 'Au ralenti'), (x) => V(u32(x, 9), 's', 'Prise de force')])],
  0x81: ['Temps de fonctionnement AECD 1-5', 21, null],
  0x82: ['Temps de fonctionnement AECD 6-10', 21, null],
  0x83: ['Capteurs NOx', 5, (b) => withSupport(b, [(x) => V(u16(x, 1), 'ppm', 'Banc 1 capteur 1'), (x) => V(u16(x, 3), 'ppm', 'Banc 2 capteur 1')])],
  0x84: ['Température de surface du collecteur', 1, (b) => [V(b[0] - 40, '°C')]],
  0x85: ['Système de réactif NOx (AdBlue)', 10, null],
  0x86: ['Capteur de particules', 5, null],
  0x87: ['Pression absolue au collecteur', 5, (b) => withSupport(b, [(x) => V(r(u16(x, 1) / 32, 2), 'kPa', 'Capteur A'), (x) => V(r(u16(x, 3) / 32, 2), 'kPa', 'Capteur B')])],
  0x88: ['Système d’incitation SCR', 13, null],
  0x8b: ['Post-traitement diesel', 7, null],
  0x8c: ['Sonde O2 large bande', 17, null],
  0x8d: ['Position du papillon G', 1, (b) => [V(pct(b[0]), '%')]],
  0x8e: ['Couple de frottement du moteur', 1, (b) => [V(b[0] - 125, '%')]],
  0x8f: ['Capteurs de particules, bancs 1 et 2', 7, null],
  0x94: ['Avertissement NOx et incitation', 12, null],
  0x9a: ['Système hybride / électrique', 6, null],
  0x9b: ['Capteur de réactif diesel (AdBlue)', 4, null],
  0x9c: ['Sonde O2', 17, null],
  0x9d: ['Débit de carburant', 4, (b) => [V(r(u16(b, 0) / 50, 2), 'g/s', 'Moteur'), V(r(u16(b, 2) / 50, 2), 'g/s', 'Véhicule')]],
  0x9e: ['Débit des gaz d’échappement', 2, (b) => [V(r(u16(b, 0) / 5, 1), 'kg/h')]],
  0x9f: ['Utilisation du système de carburant', 9, null],
  0xa1: ['Capteurs NOx (corrigés)', 9, null],
  0xa2: ['Débit de carburant par cylindre', 2, (b) => [V(r(u16(b, 0) / 32, 2), 'mg/course')]],
  0xa3: ['Pression vapeur canister', 9, null],
  0xa4: ['Rapport de boîte engagé', 4, (b) => [
    ...(b[0] & 1 ? [V(b[0] >> 4, '', 'N° du rapport (0 = point mort, à confirmer)')] : []),
    ...(b[0] & 2 ? [V(r(u16(b, 2) / 1000, 3), '', 'Rapport de boîte')] : [])]],
  0xa5: ['Dosage de réactif diesel commandé', 4, null],
  0xa6: ['Compteur kilométrique', 4, (b) => [V(r(u32(b, 0) / 10, 1), 'km')]],
  0xa7: ['Capteurs NOx 3 et 4', 4, null],
  0xa8: ['Capteurs NOx 3 et 4 (corrigés)', 4, null],
  0xa9: ['Interrupteur de désactivation de l’ABS', 2, null]
};
for (let p = 0x14; p <= 0x1b; p++) TABLE[p] = [`Sonde O2 ${p - 0x13} (banc ${p < 0x18 ? 1 : 2}, sonde ${((p - 0x14) % 4) + 1})`, 2, o2Narrow];
for (let p = 0x24; p <= 0x2b; p++) TABLE[p] = [`Sonde O2 large bande ${p - 0x23} (tension)`, 4, o2WideV];
for (let p = 0x34; p <= 0x3b; p++) TABLE[p] = [`Sonde O2 large bande ${p - 0x33} (courant)`, 4, o2WideI];
TABLE[0x3c] = ['Température du catalyseur, banc 1 sonde 1', 2, catTemp];
TABLE[0x3d] = ['Température du catalyseur, banc 2 sonde 1', 2, catTemp];
TABLE[0x3e] = ['Température du catalyseur, banc 1 sonde 2', 2, catTemp];
TABLE[0x3f] = ['Température du catalyseur, banc 2 sonde 2', 2, catTemp];

// PID déjà lus par les groupes du boîtier : valeurs prises dans la trame (déjà décodées)
const FRAME_PIDS = [
  [0x0c, 'rpm', 'rapide'], [0x0d, 'speed', 'rapide'], [0x11, 'tps', 'rapide'], [0x04, 'load', 'rapide'],
  [0x10, 'maf', 'rapide'], [0x62, 'tq', 'rapide'],
  [0x05, 'temp', 'lent'], [0x0b, 'map', 'lent'], [0x0e, 'ign', 'lent'], [0x06, 'stft', 'lent'], [0x07, 'ltft', 'lent'],
  [0x14, 'o2', 'lent'], [0x2f, 'fuel_level', 'lent'], [0x5c, 'oil_temp', 'lent'], [0x46, 'amb_temp', 'lent'],
  [0x23, 'frp', 'lent'], [0xa6, 'odometer', 'lent'], [0x63, 'tq_ref', 'lent']
];
const ATRV_KEY = 'ATRV';

function pidHex(pid) {
  return hex2(pid);
}

function nameOf(pid) {
  return TABLE[pid]?.[0] || `PID ${pidHex(pid)} (non décrit)`;
}

// Valeurs d'un PID à partir de ses octets ; [] si la formule n'est pas connue (montré brut)
function decodePid(pid, bytes) {
  const def = TABLE[pid];
  if (!def || !def[2] || bytes.length < def[1]) return [];
  try {
    return def[2](bytes).filter(Boolean);
  } catch {
    return [];
  }
}

// « 05:7B:0C,0B:21:03 » → [{ pid, bytes, seq }]
function parsePidList(text) {
  const out = [];
  String(text || '').split(',').forEach((item) => {
    const m = item.trim().match(/^([0-9A-F]{2}):((?:[0-9A-F]{2}){1,16}):([0-9A-F]{2})$/i);
    if (!m) return;
    out.push({ pid: parseInt(m[1], 16), bytes: m[2].match(/../g).map((h) => parseInt(h, 16)), seq: parseInt(m[3], 16) });
  });
  return out.slice(0, 200);
}

// Bitmap « pids_sup » (PID 01 à C0) → [PID annoncés]
function parseSupported(hex) {
  const h = String(hex || '');
  if (!/^(?:[0-9A-F]{2}){1,32}$/i.test(h)) return null;
  const out = [];
  h.match(/../g).forEach((x, byte) => {
    const v = parseInt(x, 16);
    for (let bit = 0; bit < 8; bit++) if (v & (0x80 >> bit)) out.push(byte * 8 + bit + 1);
  });
  return out.filter((p) => p % 0x20 !== 0);
}

// ─── État ──────────────────────────────────────────────────────────────────────
const state = {
  raw: new Map(),       // pid → { bytes, seq, at } (boucle du boîtier)
  frame: new Map(),     // pid → { value, at } (champs de la trame)
  supported: [],
  source: '',
  carKey: '',
  updatedAt: 0,
  history: new Map(),   // clé → [[t, v], …]
  meta: new Map(),      // clé → { name, label, unit, pid }
  active: new Map()     // clé → événement d'alerte en cours
};

function resetCar() {
  state.raw.clear();
  state.frame.clear();
  state.history.clear();
  state.supported = [];
}

// Clé d'une valeur : « 0C » pour la seule valeur d'un PID, « 64.2 » pour la 3e
const keyOf = (pid, i, count) => (count > 1 ? `${pidHex(pid)}.${i}` : pidHex(pid));

function addPoint(key, t, value, meta) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  let h = state.history.get(key);
  if (!h) { h = []; state.history.set(key, h); }
  h.push([t, value]);
  while (h.length > HISTORY_MAX || (h.length && h[0][0] < t - HISTORY_MS)) h.shift();
  state.meta.set(key, meta);
}

// ─── Alertes de seuil ─────────────────────────────────────────────────────────
function alertConfig(store) {
  if (!store.pidAlerts || typeof store.pidAlerts !== 'object' || Array.isArray(store.pidAlerts)) store.pidAlerts = {};
  return store.pidAlerts;
}

function alertLog(store) {
  if (!Array.isArray(store.pidAlertLog)) store.pidAlertLog = [];
  return store.pidAlertLog;
}

// Nouvelle valeur pour une clé surveillée : début ou fin de dépassement. Renvoie true si le
// journal a changé (à enregistrer).
function checkAlert(store, key, value, meta, t) {
  const cfg = alertConfig(store)[key];
  if (!cfg || typeof value !== 'number') return false;
  const over = cfg.max !== null && cfg.max !== undefined && value > cfg.max;
  const under = cfg.min !== null && cfg.min !== undefined && value < cfg.min;
  const cur = state.active.get(key);
  if (over || under) {
    if (cur) {
      cur.value = value;
      cur.lastAt = t;
      cur.peak = over ? Math.max(cur.peak, value) : Math.min(cur.peak, value);
      return false;
    }
    const ev = {
      id: `${t}-${key}`,
      key,
      name: meta.label ? `${meta.name} · ${meta.label}` : meta.name,
      unit: meta.unit,
      kind: over ? 'max' : 'min',
      limit: over ? cfg.max : cfg.min,
      value,
      peak: value,
      at: new Date(t).toISOString(),
      endedAt: null,
      lastAt: t
    };
    state.active.set(key, ev);
    const log = alertLog(store);
    const { lastAt, ...entry } = ev;
    log.unshift(entry);
    if (log.length > ALERT_LOG_MAX) log.length = ALERT_LOG_MAX;
    return true;
  }
  if (cur) {
    endAlert(store, key, t, '');
    return true;
  }
  return false;
}

// Ferme une alerte en cours et note sa fin dans le journal
function endAlert(store, key, t, reason) {
  const cur = state.active.get(key);
  if (!cur) return;
  state.active.delete(key);
  const entry = alertLog(store).find((e) => e.id === cur.id);
  if (entry) {
    entry.endedAt = new Date(t).toISOString();
    entry.peak = cur.peak;
    if (reason) entry.endReason = reason;
  }
}

// Alertes dont la valeur n'est plus lue depuis 2 min : fermées à la dernière lecture.
// Renvoie true si le journal a changé (à enregistrer).
function expireStale(store, now = Date.now()) {
  let changed = false;
  for (const [key, ev] of [...state.active]) {
    if (now - ev.lastAt < ALERT_STALE_MS) continue;
    endAlert(store, key, ev.lastAt, 'plus lue');
    changed = true;
  }
  return changed;
}

function activeAlerts() {
  return [...state.active.values()].map(({ lastAt, ...e }) => ({ ...e }));
}

// Seuil d'une valeur ; min et max vides = alerte supprimée
function setAlert(store, key, min, max) {
  const cfg = alertConfig(store);
  const k = String(key || '').toUpperCase();
  if (!/^(?:[0-9A-F]{2}(?:\.\d{1,2})?|ATRV)$/.test(k)) return { error: 'Valeur inconnue.' };
  const n = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
  const lo = n(min), hi = n(max);
  if ((lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi))) return { error: 'Seuils : des nombres.' };
  if (lo !== null && hi !== null && lo >= hi) return { error: 'Le seuil mini doit être plus petit que le maxi.' };
  if (lo === null && hi === null) {
    delete cfg[k];
    state.active.delete(k);
  } else {
    cfg[k] = { min: lo, max: hi };
    state.active.delete(k);   // réévaluée à la prochaine valeur
  }
  return { alerts: { ...cfg } };
}

// ─── Trame reçue ─────────────────────────────────────────────────────────────
// Met à jour les valeurs, l'historique et les alertes ; frame.pid_alerts = alertes en cours.
// Renvoie true si le store a changé (journal des alertes).
function onFrame(frame, store, source = 'esp32') {
  const t = Date.now();
  const car = String(frame.ecu_vin || frame.vin || '');
  if (car && state.carKey && car !== state.carKey) resetCar();
  if (car) state.carKey = car;
  if (state.source !== source) { resetCar(); state.source = source; }
  state.updatedAt = t;
  let changed = false;

  const sup = parseSupported(frame.pids_sup);
  if (sup) state.supported = sup;

  // Boucle du boîtier : nouvelle lecture quand son n° change
  for (const { pid, bytes, seq } of parsePidList(frame.pids_raw)) {
    const prev = state.raw.get(pid);
    if (prev && prev.seq === seq && prev.bytes.join() === bytes.join()) continue;
    state.raw.set(pid, { bytes, seq, at: t });
    const vals = decodePid(pid, bytes);
    vals.forEach((v, i) => {
      if (v.value === undefined) return;
      const key = keyOf(pid, i, vals.length);
      const meta = { pid: pidHex(pid), name: nameOf(pid), label: v.label || '', unit: v.unit || '' };
      addPoint(key, t, v.value, meta);
      if (checkAlert(store, key, v.value, meta, t)) changed = true;
    });
  }

  // Champs de la trame (groupes rapide et lent)
  for (const [pid, field, group] of FRAME_PIDS) {
    const value = frame[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    state.frame.set(pid, { value, at: t, group });
    const meta = { pid: pidHex(pid), name: nameOf(pid), label: '', unit: frameUnit(pid) };
    addPoint(pidHex(pid), t, value, meta);
    if (checkAlert(store, pidHex(pid), value, meta, t)) changed = true;
  }
  if (typeof frame.volt === 'number' && Number.isFinite(frame.volt)) {
    const meta = { pid: ATRV_KEY, name: 'Tension batterie (prise OBD)', label: '', unit: 'V' };
    state.frame.set(ATRV_KEY, { value: frame.volt, at: t, group: 'lent' });
    addPoint(ATRV_KEY, t, frame.volt, meta);
    if (checkAlert(store, ATRV_KEY, frame.volt, meta, t)) changed = true;
  }
  if (expireStale(store, t)) changed = true;
  frame.pid_alerts = activeAlerts();
  return changed;
}

// Unité des champs de la trame (rampe en bar dans la trame, kPa dans la norme)
function frameUnit(pid) {
  if (pid === 0x23) return 'bar';
  if (pid === 0x14) return 'V';
  const def = TABLE[pid];
  const sample = def?.[2] ? def[2](new Array(def[1] + 2).fill(0)) : [];
  return sample[0]?.unit || '';
}

// ─── Vue de la page ───────────────────────────────────────────────────────────
function view(store) {
  const now = Date.now();
  const cfg = alertConfig(store);
  const rows = [];
  const seen = new Set();
  const groupOf = new Map(FRAME_PIDS.map(([pid, , g]) => [pid, g]));

  const push = (pid, values, raw, at, group) => {
    const id = pid === ATRV_KEY ? ATRV_KEY : pidHex(pid);
    rows.push({
      pid: id,
      name: pid === ATRV_KEY ? 'Tension batterie (prise OBD)' : nameOf(pid),
      group,
      raw,
      ageS: at ? Math.round((now - at) / 1000) : null,
      values: values.map((v, i) => {
        const key = pid === ATRV_KEY ? ATRV_KEY : keyOf(pid, i, values.length);
        return { ...v, key, alert: v.value !== undefined ? cfg[key] || null : null, alerting: state.active.has(key) };
      })
    });
    seen.add(pid);
  };

  for (const [pid, f] of state.frame) {
    if (pid === ATRV_KEY) push(ATRV_KEY, [V(f.value, 'V')], '', f.at, 'lent');
    else push(pid, [V(f.value, frameUnit(pid))], '', f.at, f.group);
  }
  for (const [pid, x] of state.raw) {
    if (seen.has(pid)) continue;
    push(pid, decodePid(pid, x.bytes), x.bytes.map(hex2).join(' '), x.at, 'boucle');
  }
  // Annoncés mais pas encore lus (ou qui ne répondent pas)
  for (const pid of state.supported) {
    if (seen.has(pid)) continue;
    push(pid, [], '', null, groupOf.get(pid) || 'boucle');
  }
  rows.sort((a, b) => (a.pid === ATRV_KEY ? -1 : b.pid === ATRV_KEY ? 1 : parseInt(a.pid, 16) - parseInt(b.pid, 16)));
  return {
    source: state.source,
    updatedAt: state.updatedAt ? new Date(state.updatedAt).toISOString() : null,
    supportedCount: state.supported.length,
    supportedKnown: state.supported.length > 0,
    rows,
    alerts: { ...cfg },
    active: activeAlerts(),
    log: alertLog(store).slice(0, 50)
  };
}

// Historique de quelques clés, sur les `minutes` dernières minutes
function history(keys, minutes = 15) {
  const since = Date.now() - Math.min(Math.max(Number(minutes) || 15, 1), 15) * 60000;
  const series = {}, meta = {};
  keys.slice(0, 12).forEach((k) => {
    const key = String(k).toUpperCase();
    const h = state.history.get(key);
    if (!h) return;
    series[key] = h.filter(([t]) => t >= since);
    meta[key] = state.meta.get(key);
  });
  return { series, meta };
}

function clearLog(store) {
  store.pidAlertLog = [];
}

module.exports = { onFrame, view, history, setAlert, clearLog, expireStale, activeAlerts, decodePid, parsePidList, parseSupported, nameOf };
