// ═══════════════════════════════════════════════════════════════════════════════
//  drive_profile.js — Rapport engagé, rapport optimal, couple et puissance, par voiture
//
//  Rapport engagé :
//   1. lu dans la voiture : PID 01 A4 « rapport engagé » (voitures récentes, surtout
//      boîtes automatiques). Le boîtier l'envoie brut ("a4"), il est décodé ici ;
//   2. sinon calculé : régime ÷ vitesse (tr/min par km/h) est fixe pour chaque rapport,
//      embrayage relâché. Le serveur apprend ces valeurs pour chaque voiture en roulant.
//      Tous les rapports vus (et nombre de rapports renseigné) : le rapport affiché est exact.
//      Avant : position estimée d'après l'étagement habituel des boîtes (« probable »).
//      Rapports de boîte, pont et pneu saisis (page Moteur & Boîte) : chaque rapport est
//      numéroté d'après eux dès le départ ; rouler sert seulement à corriger le calcul.
//
//  Couple : PID 62 (couple réel, % du couple de référence) × PID 63 (couple de référence, N·m).
//  Puissance = couple × régime ÷ 9549 (kW). Pics mesurés gardés pour chaque voiture.
//  Rapport optimal : le plus haut rapport qui garde le moteur dans sa plage économique.
// ═══════════════════════════════════════════════════════════════════════════════

const LEARN_MIN_SPEED = 15;   // km/h : vitesse lue au km/h près, trop imprécise plus bas
const MIN_RPM = 1000;         // tr/min : en dessous, ralenti possible (point mort, embrayage)
const STABLE = 0.03;          // deux lectures de suite à moins de 3 % : embrayage relâché
const SAME_GEAR = 0.04;       // même rapport si à moins de 4 %
const MATCH = 0.06;           // lecture reconnue comme un rapport si à moins de 6 %
const CONFIRM_N = 3;          // lectures stables pour retenir un rapport
// Écart minimal entre deux rapports voisins d'une vraie boîte (rapport ÷ rapport suivant) :
// 12 % jusqu'à 6 rapports, 10 % pour 7 et 8 (Mercedes 7G : 1,12), 6 % pour 9 et 10 (Ford 10R : 1,08).
// Plus proches, l'un des deux est faux : embrayage qui patine, vitesse lue au km/h près à basse vitesse.
// Valeur vue en plus des rapports retenus : elle empêche « exact » si elle a été vue plus d'un quart
// du nombre de lectures du rapport retenu le moins vu (sinon : patinage passager, négligeable)
const EXTRA_RATIO = 4;
const minStep = (total) => (total >= 9 ? 1.06 : total >= 7 || !total ? 1.10 : 1.12);
// Rapports de boîte saisis (page Moteur & Boîte) avec pont et pneu : valeur apprise reconnue
// comme un rapport calculé si à moins de 10 % (pneu usé, vitesse OBD un peu fausse) ; le calcul
// des rapports pas encore vus est corrigé d'après les rapports vus, de 10 % au plus.
const ENTRY_MATCH = 0.10;
const ENTRY_MAX_SCALE = 0.10;
const MAX_CLUSTERS = 14;
const MAX_PROFILES = 60;
const SAMPLE_GAP_MS = 6000;   // deux lectures plus espacées ne se comparent pas
const KW_PER_CH = 0.7355;
const CURVE_BIN = 250;        // tr/min : courbe mesurée, une valeur par tranche

// Marche arrière (voir « Marche arrière » plus bas)
const REV_SERVICES = ['01', '1A', '21', '22'];   // services de lecture seule, rien d'autre n'est envoyé
const REV_MIN_GAP = 0.06;     // marche arrière et 1re à moins de 6 % : indiscernables par le calcul
const REV_MIN_SPEED = 5;      // km/h : vitesse lue au km/h près, trop imprécise plus bas
const REV_MAX_SPEED = 30;     // km/h : au-delà, la voiture avance
const REV_STOP_SPEED = 2;     // km/h : arrêt, le sens de marche peut changer
const REV_MIN_RPM = 600;

// Étagement habituel (rapport ÷ dernier rapport), d'après des boîtes courantes :
// 4 = BVA 4 anciennes, 5 = BVM5 (VW 02T, PSA BE4), 6 = BVM6 (Ford MMT6, Toyota EC60),
// 7 = BVA 7 (Mercedes 7G), 8 = ZF 8HP. Sert seulement à placer des rapports pas encore vus.
const TEMPLATES = {
  4: [4.06, 2.24, 1.43, 1],
  5: [4.35, 2.4, 1.63, 1.24, 1],
  6: [5.2, 2.85, 1.93, 1.48, 1.19, 1],
  7: [6, 3.9, 2.6, 1.88, 1.37, 1.12, 1],
  8: [7, 4.67, 3.13, 2.49, 1.93, 1.49, 1.25, 1]
};

function template(n) {
  if (TEMPLATES[n]) return TEMPLATES[n];
  // 9 / 10 rapports : écart total ≈ n, progression géométrique
  return Array.from({ length: n }, (_, i) => Math.pow(n, (n - 1 - i) / (n - 1)));
}

const num = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
const round = (x, step = 1) => Math.round(x / step) * step;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// ─── Caractéristiques constructeur (saisies, VIN, catalogue) ────────────────────

// "1750", "1750-2500", "1 750 – 2 500" → "1750-2500" ; '' si invalide
function cleanRpm(x) {
  const m = String(x ?? '').replace(/\s/g, '').match(/^(\d{3,5})(?:[-–à](\d{3,5}))?$/);
  if (!m) return '';
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : 0;
  if (a < 500 || a > 20000 || (b && (b < a || b > 20000))) return '';
  return b && b !== a ? `${a}-${b}` : String(a);
}

function rpmLow(x) {
  const r = cleanRpm(x);
  return r ? Number(r.split('-')[0]) : 0;
}

function cleanSpecs(b = {}) {
  const kw = num(b.powerKw), nm = num(b.torqueNm);
  return {
    powerKw: kw >= 5 && kw <= 1500 ? Math.round(kw * 10) / 10 : 0,
    powerRpm: cleanRpm(b.powerRpm),
    torqueNm: nm >= 10 && nm <= 3000 ? Math.round(nm) : 0,
    torqueRpm: cleanRpm(b.torqueRpm)
  };
}

// Pneu et transmission (saisis sur la page Moteur & Boîte) :
//  tire       : référence du flanc (« 205/55 R16 91V »), décodée par l'application ;
//               ici seulement nettoyée (caractères d'une référence, 40 au plus)
//  gearRatios : rapports de boîte constructeur, 1re en premier (0,3 à 8 chacun, 10 au plus) ;
//               une valeur hors plage et la liste entière est refusée (numérotation fausse sinon)
//  finalDrive : rapport de pont (1,5 à 8), 0 = non renseigné ; pont 1 s'il y en a deux
//  finalDrive2     : 2e pont des boîtes à double embrayage (DCT 7 : rapports 5 à 7 et marche
//                    arrière), 0 = un seul pont
//  finalDriveSplit : dernier rapport sur le pont 1 (4 par défaut), 0 = un seul pont
//  reverseRatio    : rapport de marche arrière (sur le pont 2 s'il y en a deux), 0 = non renseigné
//  reverseSignal   : signal de marche arrière lu dans un calculateur (cleanReverseSignal), null = aucun
// Gardés sur le serveur avec le véhicule ; jamais envoyés à Warsha. Seuls l'en-tête et la
// requête du signal de marche arrière vont au boîtier (boxReverseSignal), qui fait la lecture.
const r3 = (x) => Math.round(x * 1000) / 1000;

// Signal de marche arrière : { tx, req, byte, mask, value } ; null si l'en-tête ou la requête manque.
//  tx    : en-tête CAN du calculateur, 11 bits (« 7E0 », « 726 ») ou 29 bits (« 18DA10F1 »)
//  req   : requête de lecture, 2 à 8 octets (« 221E12 ») ; services 01, 1A, 21, 22 seulement
//  byte  : octet de la réponse après l'écho de la requête (0 = A, 1 = B…), null = pas encore choisi
//  mask, value : marche arrière quand (octet & mask) = value ; value null = pas encore choisie
function cleanReverseSignal(x) {
  if (!x || typeof x !== 'object') return null;
  const hex = (v) => String(v ?? '').toUpperCase().replace(/[^0-9A-F]/g, '');
  const tx = hex(x.tx), req = hex(x.req);
  const txOk = /^[0-7][0-9A-F]{2}$/.test(tx) || /^18DA[0-9A-F]{2}F1$/.test(tx);
  const reqOk = req.length >= 4 && req.length <= 16 && req.length % 2 === 0 && REV_SERVICES.includes(req.slice(0, 2));
  if (!txOk || !reqOk) return null;
  const int = (v, lo, hi) => {
    const n = num(v);
    return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
  };
  const mask = int(x.mask, 1, 255) ?? 255;
  const value = int(x.value, 0, 255);
  return { tx, req, byte: int(x.byte, 0, 23), mask, value: value === null ? null : value & mask };
}

// Ce que le boîtier doit lire : « 7E0:221E12 », '' = rien
function boxReverseSignal(vehicle = {}) {
  const s = cleanReverseSignal(vehicle.reverseSignal);
  return s ? `${s.tx}:${s.req}` : '';
}
function cleanTransmission(b = {}) {
  const tire = String(b.tire ?? '').toUpperCase().replace(/[^0-9A-Z/.,() -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const list = Array.isArray(b.gearRatios) ? b.gearRatios.map(num) : [];
  const ok = list.length >= 1 && list.length <= 10 && list.every((r) => r >= 0.3 && r <= 8);
  const gearRatios = ok ? list.map(r3) : [];
  const fd = num(b.finalDrive), fd2 = num(b.finalDrive2), split = Math.round(num(b.finalDriveSplit)), rev = num(b.reverseRatio);
  const finalDrive = fd >= 1.5 && fd <= 8 ? r3(fd) : 0;
  const finalDrive2 = finalDrive && fd2 >= 1.5 && fd2 <= 8 ? r3(fd2) : 0;
  const n = gearRatios.length;
  const splitOk = split >= 1 && split <= 9 && (!n || split < n);
  return {
    tire,
    gearRatios,
    finalDrive,
    finalDrive2,
    finalDriveSplit: finalDrive2 ? (splitOk ? split : Math.max(1, Math.min(4, (n || 5) - 1))) : 0,
    reverseRatio: rev >= 0.3 && rev <= 8 ? r3(rev) : 0,
    reverseSignal: cleanReverseSignal(b.reverseSignal)
  };
}

// Circonférence de roulement du pneu (mm), comme l'application (obd-frontend/src/lib/tire.js) :
// 3,05 × diamètre extérieur. 0 si la référence est illisible.
function tireCircumferenceMm(text) {
  const t = String(text || '').toUpperCase().replace(/,/g, '.').replace(/\s+/g, '');
  let m = t.match(/^(?:P|LT|T)?(\d{3})\/(\d{2})(?:ZR|R|D|B|-)?(\d{2}(?:\.5)?)/);
  let dMm;
  if (m) {
    const w = Number(m[1]), a = Number(m[2]), rim = Number(m[3]);
    if (w < 115 || w > 405 || a < 20 || a > 95 || rim < 10 || rim > 26) return 0;
    dMm = rim * 25.4 + (2 * w * a) / 100;
  } else if ((m = t.match(/^(\d{2}(?:\.\d)?)X(\d{1,2}(?:\.\d{1,2})?)(?:R|-)?(\d{2}(?:\.5)?)/))) {
    const dIn = Number(m[1]), wIn = Number(m[2]), rim = Number(m[3]);
    if (dIn < 22 || dIn > 46 || wIn < 6 || wIn > 18 || dIn <= rim || rim < 10 || rim > 26) return 0;
    dMm = dIn * 25.4;
  } else {
    return 0;
  }
  return 3.05 * dMm;
}

// Puissance du décodage VIN : « 120 ch / 88 kW », « 150 ch » → kW (0 si absente)
function powerKwFromText(text) {
  const t = String(text || '');
  const kw = t.match(/(\d+(?:[.,]\d+)?)\s*kW/i);
  if (kw) return Math.round(Number(kw[1].replace(',', '.')) * 10) / 10;
  const ch = t.match(/(\d+(?:[.,]\d+)?)\s*(?:ch|hp|cv|ps)\b/i);
  return ch ? Math.round(Number(ch[1].replace(',', '.')) * KW_PER_CH * 10) / 10 : 0;
}

// Puissance écrite dans la motorisation du catalogue : « 1.4 T-Jet 155-180 ch » → {min:155, max:180}
function catalogPower(engineText) {
  const m = String(engineText || '').match(/(\d{2,4})(?:\s*[-–\/]\s*(\d{2,4}))?\s*(?:ch|cv|ps)\b/i);
  if (!m) return null;
  const min = Number(m[1]), max = m[2] ? Number(m[2]) : min;
  return min >= 20 && max >= min && max <= 2000 ? { min, max } : null;
}

// Plage économique de régime. Par défaut diesel 1300-2000, essence 1500-2500 tr/min (seuils
// du conseil éco du boîtier + marge). Couple maxi connu : le bas de plage suit son régime.
function rpmBand(fuel, specs = {}) {
  const diesel = fuel === 'diesel';
  const base = diesel ? { lo: 1300, hi: 2000 } : { lo: 1500, hi: 2500 };
  const tq = rpmLow(specs.torqueRpm);
  if (!tq) return { ...base, source: 'défaut' };
  const lo = clamp(round(tq * 0.85, 50), diesel ? 1200 : 1300, base.hi - 300);
  return { lo, hi: Math.max(base.hi, lo + 500), source: 'couple' };
}

// ─── Courbe caractéristique constructeur (forme approchée) ─────────────────────
const IDLE_RPM = 800;

function rpmRange(x) {
  const r = cleanRpm(x);
  if (!r) return null;
  const [a, b] = r.split('-').map(Number);
  return [a, b || a];
}

// Régime maxi (pour les axes) : un peu au-delà de la puissance maxi, sinon diesel 4 500 / essence 6 500
function redlineOf(fuel, specs = {}) {
  const p = rpmRange(specs.powerRpm);
  if (p) return clamp(round(Math.max(p[1] * 1.15, p[1] + 600), 100), 3800, 9000);
  return fuel === 'diesel' ? 4500 : 6500;
}

// Couple et puissance selon le régime, passant exactement par les valeurs constructeur :
// couple maxi sur sa plage de régime, puissance maxi à son régime. Entre ces points, la forme
// est celle d'un moteur courant (montée du couple depuis le ralenti, baisse après la puissance
// maxi) : c'est une approximation, pas une mesure. null s'il manque une des quatre valeurs.
function specCurve(specs = {}, fuel = 'gasoline') {
  const s = cleanSpecs(specs);
  const tr = rpmRange(s.torqueRpm), pr = rpmRange(s.powerRpm);
  if (!s.torqueNm || !s.powerKw || !tr || !pr) return null;
  const Tmax = s.torqueNm, Pmax = s.powerKw;
  let [t1, t2] = tr, [p1, p2] = pr;
  let adjusted = false;
  t1 = Math.max(t1, IDLE_RPM + 200);
  t2 = Math.max(t2, t1);
  // Puissance maxi impossible avec ce couple maxi à ce régime : on garde les deux maxima,
  // la puissance maxi est atteinte plus haut
  if (Pmax * 9549 / p1 > Tmax) { p1 = Math.ceil(Pmax * 9549 / Tmax); adjusted = true; }
  p2 = Math.max(p2, p1);
  const R = Math.max(redlineOf(fuel, s), clamp(round(p2 * 1.1, 100), 3800, 9000));
  if (t2 > p1) t2 = p1;
  const Tp1 = Pmax * 9549 / p1, Tp2 = Pmax * 9549 / p2;
  const T0 = Tmax * (fuel === 'diesel' ? 0.5 : 0.6);
  // Baisse du couple après la plage de couple maxi : la puissance doit encore monter jusqu'à p1
  const pExp = Tmax > Tp1 && p1 > t2 ? clamp(0.9 * Tp1 * (p1 - t2) / (p1 * (Tmax - Tp1)), 1, 2) : 1;

  const torqueAt = (n) => {
    if (n <= t1) {
      const u = clamp((n - IDLE_RPM) / (t1 - IDLE_RPM), 0, 1);
      return T0 + (Tmax - T0) * (1 - (1 - u) ** 2);
    }
    if (n <= t2) return Tmax;
    if (n <= p1) return Tmax - (Tmax - Tp1) * ((n - t2) / (p1 - t2)) ** pExp;
    if (n <= p2) return Pmax * 9549 / n;
    return Tp2 * (p2 / n) ** 1.6;
  };
  const rpms = new Set();
  for (let n = IDLE_RPM; n <= R; n += 100) rpms.add(n);
  [t1, t2, p1, p2, R].forEach((n) => { if (n >= IDLE_RPM && n <= R) rpms.add(n); });
  const points = [...rpms].sort((a, b) => a - b).map((rpm) => {
    const t = torqueAt(rpm);
    return { rpm, torqueNm: Math.round(t), powerKw: Math.round(t * rpm / 9549 * 10) / 10 };
  });
  // adjusted : puissance maxi impossible au régime saisi avec ce couple maxi (saisie à vérifier)
  return { points, redline: R, torqueRpm: [t1, t2], powerRpm: [p1, p2], torqueNm: Tmax, powerKw: Pmax, adjusted };
}

// Quel rapport à quelle vitesse : rapport g conseillé de lo/k(g) à lo/k(g+1) km/h (même règle
// que le rapport optimal), régime au passage, vitesse au régime maxi
function shiftTable(table, band, redline) {
  if (!table || !['exact', 'probable'].includes(table.confidence)) return [];
  const g = table.gears;
  return g.map((x, i) => {
    const next = g[i + 1];
    const from = i === 0 ? 0 : Math.round(band.lo / x.k);
    const to = next ? Math.round(band.lo / next.k) : null;
    return {
      gear: x.gear,
      from,
      to,
      rpmIn: i === 0 ? null : round(x.k * from, 10),
      rpmOut: next ? round(x.k * (band.lo / next.k), 10) : null,
      vmax: Math.round(redline / x.k),
      learned: x.learned
    };
  });
}

// ─── PID A4 : rapport engagé lu dans la voiture ────────────────────────────────
// Norme (SAE J1979) : bit A1 = donnée disponible, rapport de boîte = (256C+D)/1000.
// N° du rapport : quartet haut de A (relevés terrain : 01 = point mort, 11 = 1re, 21 = 2e…).
// À confirmer sur une voiture qui l'annonce : le brut est gardé dans la trame ("a4_raw").
function decodeA4(hex) {
  const h = String(hex || '');
  if (!/^[0-9A-Fa-f]{8}$/.test(h)) return null;
  const A = parseInt(h.slice(0, 2), 16), C = parseInt(h.slice(4, 6), 16), D = parseInt(h.slice(6, 8), 16);
  if (!(A & 0x03)) return null;
  const ratio = (C * 256 + D) / 1000;
  const g = A >> 4;
  return {
    gear: (A & 0x01) && g <= 10 ? g : null,          // 0 = point mort
    ratio: ratio >= 0.3 && ratio <= 8 ? Math.round(ratio * 1000) / 1000 : null
  };
}

// ─── Profils : un par voiture ───────────────────────────────────────────────────

const normKey = (x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ');
const known = (x) => Boolean(x) && !['inconnu', '—', '-', 'autre'].includes(normKey(x));

// Clés de la voiture : VIN (lu dans la voiture, sinon celui du véhicule actif), sinon
// marque | modèle | année | moteur. null si la voiture n'est pas identifiée.
function vehicleKeys(vehicle = {}, ecuVin = '') {
  const vin = String(ecuVin || vehicle.vin || '').toUpperCase();
  const name = known(vehicle.make) && known(vehicle.model)
    ? `car:${[vehicle.make, vehicle.model, vehicle.year, vehicle.engine].map(normKey).join('|')}`
    : '';
  return { vinKey: vin.length === 17 ? `vin:${vin}` : '', nameKey: name };
}

function emptyProfile(label) {
  return { label, clusters: [], peak: null, curve: {}, refTorqueNm: 0, a4Seen: false, updatedAt: new Date().toISOString() };
}

// Profil de la voiture, créé au besoin. Voiture d'abord connue sans VIN, puis VIN appris :
// le profil appris sous son nom passe sous le VIN.
function profileFor(store, vehicle, ecuVin = '', create = true) {
  if (!store.driveProfiles || typeof store.driveProfiles !== 'object') store.driveProfiles = {};
  const all = store.driveProfiles;
  const { vinKey, nameKey } = vehicleKeys(vehicle, ecuVin);
  const key = vinKey || nameKey;
  if (!key) return null;
  if (!all[key] && vinKey && nameKey && all[nameKey] && (!ecuVin || ecuVin === vehicle.vin)) {
    all[vinKey] = all[nameKey];
    delete all[nameKey];
  }
  if (!all[key]) {
    if (!create) return null;
    all[key] = emptyProfile([vehicle.make, vehicle.model, vehicle.year].filter(known).join(' '));
    const keys = Object.keys(all);
    if (keys.length > MAX_PROFILES) {
      keys.sort((a, b) => String(all[a].updatedAt).localeCompare(String(all[b].updatedAt)));
      keys.slice(0, keys.length - MAX_PROFILES).forEach((k) => delete all[k]);
    }
  }
  return { key, profile: all[key] };
}

// ─── Apprentissage des rapports ────────────────────────────────────────────────

// Une lecture : apprise si régime ÷ vitesse est stable depuis la lecture précédente
// (embrayage relâché, pas de changement de rapport). mem : état en mémoire de la voiture.
function learnRatio(profile, mem, rpm, speed, now) {
  if (!(speed >= LEARN_MIN_SPEED && rpm >= MIN_RPM)) {
    mem.prevK = null;
    return false;
  }
  const k = rpm / speed;
  const prev = mem.prevK, prevAt = mem.prevAt;
  mem.prevK = k;
  mem.prevAt = now;
  // Vitesse au km/h près : tolérance plus large à basse vitesse
  const tol = Math.max(STABLE, 0.6 / speed);
  if (prev == null || now - prevAt > SAMPLE_GAP_MS || Math.abs(k - prev) > prev * tol) return false;

  const cl = profile.clusters;
  let best = null;
  for (const c of cl) {
    const d = Math.abs(Math.log(k / c.k));
    if (d <= Math.log(1 + Math.max(SAME_GEAR, tol)) && (!best || d < best.d)) best = { c, d };
  }
  if (best) {
    best.c.n += 1;
    best.c.k = Math.round((best.c.k + (k - best.c.k) / Math.min(best.c.n, 50)) * 1000) / 1000;
    best.c.v = Math.max(best.c.v || 0, Math.round(speed));   // plus haute vitesse vue dans ce rapport
  } else {
    cl.push({ k: Math.round(k * 1000) / 1000, n: 1, v: Math.round(speed) });
  }
  // Deux groupes devenus voisins : un seul rapport
  cl.sort((a, b) => b.k - a.k);
  for (let i = cl.length - 1; i > 0; i--) {
    if (Math.abs(Math.log(cl[i - 1].k / cl[i].k)) <= Math.log(1 + SAME_GEAR)) {
      const a = cl[i - 1], b = cl[i], n = a.n + b.n;
      a.k = Math.round(((a.k * a.n + b.k * b.n) / n) * 1000) / 1000;
      a.n = n;
      a.v = Math.max(a.v || 0, b.v || 0);
      cl.splice(i, 1);
    }
  }
  // Trop de groupes : on oublie les moins vus
  while (cl.length > MAX_CLUSTERS) {
    let weakest = 0;
    cl.forEach((c, i) => { if (c.n < cl[weakest].n) weakest = i; });
    cl.splice(weakest, 1);
  }
  profile.updatedAt = new Date().toISOString();
  return true;
}

// Combinaisons croissantes de m places parmi n
function* combos(n, m, start = 0, acc = []) {
  if (acc.length === m) { yield acc; return; }
  for (let i = start; i <= n - (m - acc.length); i++) yield* combos(n, m, i + 1, [...acc, i]);
}

const brief = (c) => ({ k: c.k, n: c.n, v: c.v || null });

// Rapports de boîte saisis → étagement réel de la boîte, et régime ÷ vitesse de chaque rapport.
//  shape   : rapport total (boîte × pont) ÷ celui du dernier rapport, à la place de l'étagement
//            habituel (TEMPLATES) ;
//  abs     : tr/min par km/h de chaque rapport, avec le pont et le pneu (null s'il en manque un) ;
//  minStep : plus petit écart entre deux rapports voisins de cette boîte.
// null si moins de 4 rapports saisis, ou rapports totaux pas décroissants (2e pont d'une boîte à
// double embrayage oublié, par exemple).
function entryGears(tr) {
  const ratios = tr?.gearRatios || [];
  const n = ratios.length;
  if (n < 4 || n > 10) return null;
  const fdOf = (i) => (tr.finalDrive2 && i + 1 > tr.finalDriveSplit ? tr.finalDrive2 : tr.finalDrive || 1);
  const totals = ratios.map((r, i) => r * fdOf(i));
  let step = Infinity;
  for (let i = 1; i < n; i++) step = Math.min(step, totals[i - 1] / totals[i]);
  if (!(step >= 1.03)) return null;
  const circ = tr.finalDrive ? tireCircumferenceMm(tr.tire) : 0;
  return {
    total: n,
    shape: totals.map((x) => x / totals[n - 1]),
    abs: circ ? totals.map((x) => r3(x / ((circ / 1e6) * 60))) : null,
    minStep: step
  };
}

// Table d'après les rapports saisis, pont et pneu compris : chaque valeur apprise prend le numéro
// du rapport calculé le plus proche (à moins de 10 %), sans deviner d'après l'étagement. Les
// rapports pas encore vus sont calculés, corrigés de l'écart médian des rapports vus. null si la
// plupart des valeurs apprises ne collent à aucun rapport calculé (pneu ou rapports saisis faux) :
// l'appelant numérote alors d'après l'étagement seul.
function entryTable(entry, pool, dropped) {
  const tol = Math.log(1 + ENTRY_MATCH);
  const byGear = new Map();   // n° de rapport (0 = 1re) → valeur apprise
  const unmatched = [];
  for (const c of pool) {
    let g = -1, d = Infinity;
    entry.abs.forEach((a, i) => {
      const x = Math.abs(Math.log(c.k / a));
      if (x < d) { d = x; g = i; }
    });
    if (d > tol) { unmatched.push(c); continue; }
    const prev = byGear.get(g);
    if (!prev) { byGear.set(g, c); continue; }
    // Deux valeurs pour le même rapport : celle vue à la plus haute vitesse, puis la plus vue
    const keepPrev = (prev.v || 0) !== (c.v || 0) ? (prev.v || 0) > (c.v || 0) : prev.n >= c.n;
    dropped.push(keepPrev ? c : prev);
    if (!keepPrev) byGear.set(g, c);
  }
  if (byGear.size * 2 < pool.length) return null;
  const offs = [...byGear].map(([g, c]) => Math.log(c.k / entry.abs[g])).sort((a, b) => a - b);
  const mid = offs.length ? (offs[(offs.length - 1) >> 1] + offs[offs.length >> 1]) / 2 : 0;
  const lim = Math.log(1 + ENTRY_MAX_SCALE);
  const scale = Math.exp(clamp(mid, -lim, lim));
  const gears = entry.abs.map((a, i) => {
    const c = byGear.get(i);
    return c
      ? { gear: i + 1, k: c.k, learned: true, n: c.n }
      : { gear: i + 1, k: r3(a * scale), learned: false, n: 0, entry: true };
  });
  const kept = [...byGear.values()];
  const minKept = kept.length ? Math.min(...kept.map((c) => c.n)) : Infinity;
  const doubtful = unmatched.filter((c) => c.n * EXTRA_RATIO > minKept);
  let why = null;
  if (kept.length < entry.total) why = 'missing';
  else if (doubtful.length) why = 'ambiguous';
  return {
    gears, total: entry.total, learned: kept.length,
    // Numéros sûrs (rapports constructeur) : « probable » tant que tous n'ont pas été vus
    confidence: why ? 'probable' : 'exact',
    gearsKnown: true, why, basis: 'entry', entryMismatch: false,
    dropped: dropped.map(brief),
    extra: doubtful.map(brief)
  };
}

// Table des rapports de la voiture : régime ÷ vitesse pour chaque rapport, appris ou estimé.
// gearsSetting : nombre de rapports renseigné (0 = inconnu).
// tr : pneu et rapports saisis (cleanTransmission). Rapports, pont et pneu saisis : numéros
// d'après eux (entryTable) ; sinon d'après l'étagement de la boîte saisie, sinon l'habituel.
// basis : entry (rapports, pont et pneu saisis) | entry_shape (étagement saisi) | template.
// Rapports saisis un par un : leur nombre l'emporte sur le nombre de rapports de l'onglet
// Véhicule (gearsConflict : les deux diffèrent, la page le signale ; gearsSetting : ce dernier).
function gearTable(profile, gearsSetting = 0, tr = null) {
  const set = Number(gearsSetting) >= 4 && Number(gearsSetting) <= 10 ? Number(gearsSetting) : 0;
  const entry = entryGears(tr);
  const table = gearTableOf(profile, entry ? entry.total : set, entry);
  return Object.assign(table, { gearsSetting: set, gearsConflict: Boolean(entry && set && set !== entry.total) });
}

function gearTableOf(profile, n0, entry) {
  const shapeOf = (n) => (entry && n === entry.total ? entry.shape : template(n));
  // Valeur vue 2 fois seulement, mais qui tombe sur un rapport calculé : retenue
  const nearEntry = (c) => Boolean(entry?.abs) && entry.abs.some((a) => Math.abs(Math.log(c.k / a)) <= Math.log(1 + MATCH));
  let pool = (profile?.clusters || []).filter((c) => c.n >= CONFIRM_N || (c.n >= 2 && nearEntry(c)));
  if (!pool.length) {
    if (entry?.abs) return entryTable(entry, [], []);
    return { gears: [], total: n0, learned: 0, confidence: 'none', gearsKnown: Boolean(n0), dropped: [], extra: [], why: 'none', basis: entry ? 'entry_shape' : 'template', entryMismatch: false };
  }
  // Deux rapports appris trop proches : on garde celui vu à la plus haute vitesse (lecture plus
  // précise), puis le plus vu ; l'autre est écarté (pas effacé : il reste dans le profil).
  // Boîte saisie : l'écart minimal est celui de ses rapports (un peu moins : lectures imprécises).
  pool = [...pool].sort((a, b) => b.k - a.k);
  const dropped = [];
  const step = entry ? Math.min(minStep(n0), Math.max(1.03, entry.minStep * 0.97)) : minStep(n0);
  for (let i = 1; i < pool.length;) {
    if (pool[i - 1].k / pool[i].k >= step) { i++; continue; }
    const a = pool[i - 1], b = pool[i];
    const keepA = (a.v || 0) !== (b.v || 0) ? (a.v || 0) > (b.v || 0) : a.n >= b.n;
    dropped.push(keepA ? b : a);
    pool.splice(keepA ? i : i - 1, 1);
  }
  // Rapports, pont et pneu saisis : numéros d'après eux. Valeurs apprises qui n'y collent pas :
  // numéros d'après l'étagement saisi seul (entryMismatch, saisie à vérifier).
  if (entry?.abs) {
    const fromEntry = entryTable(entry, pool, [...dropped]);
    if (fromEntry) return fromEntry;
  }
  const entryMismatch = Boolean(entry?.abs);
  // Plus de valeurs plausibles que de rapports : parmi celles vues assez souvent pour être un
  // rapport, on garde le jeu dont l'étagement ressemble le plus à une vraie boîte (à égalité, le
  // plus vu). Une valeur tenue longtemps sans être un rapport (régime choisi à la main, patinage)
  // ne chasse donc pas un vrai rapport moins vu.
  let extra = [];
  if (n0 && pool.length > n0) {
    const byN = [...pool].sort((a, b) => b.n - a.n);
    const minTop = byN[n0 - 1].n;
    const cand = byN.filter((c) => c.n * EXTRA_RATIO > minTop).sort((a, b) => b.k - a.k);
    let chosen = byN.slice(0, n0);
    if (cand.length > n0) {
      const t = shapeOf(n0);
      let bestFit = null;
      for (const idx of combos(cand.length, n0)) {
        const r = idx.map((i, j) => Math.log(cand[i].k) - Math.log(t[j]));
        const mean = r.reduce((x, y) => x + y, 0) / r.length;
        const score = r.reduce((x, y) => x + (y - mean) ** 2, 0);
        const seen = idx.reduce((x, i) => x + cand[i].n, 0);
        if (!bestFit || score < bestFit.score - 1e-9 || (Math.abs(score - bestFit.score) <= 1e-9 && seen > bestFit.seen)) {
          bestFit = { score, seen, idx: [...idx] };
        }
      }
      chosen = bestFit.idx.map((i) => cand[i]);
    }
    extra = byN.filter((c) => !chosen.includes(c));
    pool = chosen;
  }
  pool = [...pool].sort((a, b) => b.k - a.k);   // 1re = régime ÷ vitesse le plus grand
  // Nombre de rapports inconnu : 5 ou 6 (boîtes manuelles courantes), celui qui colle le mieux
  const totals = n0 ? [n0] : [...new Set([5, 6, Math.min(pool.length, 10)])].filter((n) => n >= pool.length && n >= 4);

  // Meilleur placement des rapports vus ; « second » = meilleur placement qui les numérote autrement
  let best = null;
  const byNumbering = new Map();
  for (const total of totals) {
    const t = shapeOf(total);
    for (const slots of combos(total, pool.length)) {
      const r = slots.map((s, j) => Math.log(pool[j].k) - Math.log(t[s]));
      const mean = r.reduce((a, x) => a + x, 0) / r.length;
      const score = r.reduce((a, x) => a + (x - mean) ** 2, 0);
      const key = slots.join(',');
      if (!(byNumbering.get(key) <= score)) byNumbering.set(key, score);
      if (!best || score < best.score) best = { total, slots: [...slots], scale: mean, score };
    }
  }
  let second = Infinity;
  for (const [key, score] of byNumbering) if (key !== best.slots.join(',')) second = Math.min(second, score);
  const total = best.total;
  const t = shapeOf(total);

  const gears = t.map((ti, g) => {
    const j = best.slots.indexOf(g);
    return j >= 0
      ? { gear: g + 1, k: pool[j].k, learned: true, n: pool[j].n }
      : { gear: g + 1, k: Math.round(Math.exp(best.scale) * ti * 1000) / 1000, learned: false, n: 0, entry: Boolean(entry) };
  });
  // « exact » : nombre de rapports renseigné, tous vus, et aucune autre valeur vue presque aussi
  // souvent qu'eux. Une valeur écartée (trop proche d'un vrai rapport) ne l'empêche pas : la 1re
  // remplacée un temps par un faux rapport redevient exacte une fois vue.
  const minKept = Math.min(...pool.map((c) => c.n));
  const doubtful = extra.filter((c) => c.n * EXTRA_RATIO > minKept);
  let why = null;   // pourquoi pas « exact »
  if (!n0) why = 'gears_unknown';
  else if (pool.length < total) why = 'missing';
  else if (doubtful.length) why = 'ambiguous';
  let confidence;
  if (!why) confidence = 'exact';
  else if (pool.length >= 2 && second - best.score > 0.01) confidence = 'probable';
  else confidence = 'incertain';
  return {
    gears, total, learned: pool.length, confidence, gearsKnown: Boolean(n0), why,
    basis: entry ? 'entry_shape' : 'template', entryMismatch,
    dropped: dropped.map(brief),
    extra: doubtful.map(brief)
  };
}

// Rapport engagé d'après régime ÷ vitesse
function gearFromRatio(table, rpm, speed) {
  if (!(speed >= 0) || !(rpm >= 0)) return { state: 'unknown' };
  if (speed < 5) return { state: 'stopped' };
  if (!table.gears.length) return { state: 'learning' };
  const k = rpm / speed;
  const tol = Math.log(1 + Math.max(MATCH, 1 / speed));
  let best = null;
  for (const g of table.gears) {
    const d = Math.abs(Math.log(k / g.k));
    if (d <= tol && (!best || d < best.d)) best = { g, d };
  }
  if (best) return { state: 'gear', gear: best.g.gear, estimated: !best.g.learned, fromEntry: Boolean(best.g.entry) };
  if (rpm < 1100) return { state: 'neutral' };   // ralenti en roulant : point mort ou débrayé
  return { state: 'slipping' };                   // changement de rapport, embrayage
}

// Régime dans chaque rapport à cette vitesse ; optimal = le plus haut qui garde le régime
// au-dessus du bas de la plage économique (sinon la 1re)
function optimalGear(table, speed, band) {
  if (!table.gears.length || !(speed >= 10)) return null;
  const rows = table.gears.map((g) => ({ gear: g.gear, rpm: round(g.k * speed, 10), learned: g.learned }));
  let opt = rows[0];
  for (const r of rows) if (r.rpm >= band.lo) opt = r;
  return { gear: opt.gear, rpm: opt.rpm, rows };
}

// Voiture sans rapports fixes : électrique (un seul rapport de réduction), boîte à variation
// continue (CVT : choisie dans l'onglet Véhicule, ou reconnue dans le moteur / modèle)
function noGearsOf(vehicle = {}) {
  if (vehicle.fuel === 'electric') return 'single';
  if (vehicle.gearbox === 'cvt') return 'cvt';
  if (/(?<![a-z])(?:e-?cvt|cvt|ivt|multitronic|xtronic|lineartronic)(?![a-z])/i.test(`${vehicle.engine || ''} ${vehicle.model || ''}`)) return 'cvt';
  return '';
}

// ─── Boîte CVT ─────────────────────────────────────────────────────────────────
// Le rapport varie sans cesse : rien n'est appris en roulant (en D, n'importe quelle valeur peut
// se maintenir). Rapport du moment = régime ÷ vitesse, et rapport de la boîte avec le pont et le
// pneu. Rapports simulés (mode manuel, ou CVT qui imite des passages : « CVT 9 vitesses ») :
// reconnus seulement si leurs rapports, le pont et le pneu sont saisis, lecture stable au-dessus de
// 15 km/h, à moins de 5 % d'un rapport simulé (et de 40 % de l'écart avec ses voisins).
const CVT_STEP_MATCH = 0.05;

// tr/min par km/h de chaque rapport simulé saisi ; null s'il manque les rapports, le pont ou le pneu
function cvtSteps(tr) {
  return entryGears(tr)?.abs || null;
}

function cvtState(steps, tr, mem, rpm, speed, now) {
  if (!(speed >= 5) || !(rpm > 0)) {
    mem.cvtK = null;
    return { k: null, ratio: null, step: null };
  }
  const k = rpm / speed;
  const circ = tireCircumferenceMm(tr.tire);
  const ratio = circ && tr.finalDrive ? r3((k * (circ / 1e6) * 60) / tr.finalDrive) : null;
  const prev = mem.cvtK, prevAt = mem.cvtAt;
  mem.cvtK = k;
  mem.cvtAt = now;
  const stable = prev != null && now - prevAt <= SAMPLE_GAP_MS
    && Math.abs(Math.log(k / prev)) <= Math.log(1 + Math.max(STABLE, 0.6 / speed));
  let step = null;
  if (steps && stable && speed >= LEARN_MIN_SPEED) {
    steps.forEach((a, i) => {
      const gaps = [steps[i - 1], steps[i + 1]].filter(Boolean).map((b) => Math.abs(Math.log(a / b)));
      const tol = Math.min(Math.log(1 + CVT_STEP_MATCH), 0.4 * Math.min(...gaps));
      const d = Math.abs(Math.log(k / a));
      if (d <= tol && (!step || d < step.d)) step = { gear: i + 1, d };
    });
  }
  return { k: Math.round(k * 10) / 10, ratio, step: step ? step.gear : null };
}

// ─── Marche arrière ────────────────────────────────────────────────────────────
// La vitesse OBD (PID 0D) n'a pas de signe et aucun PID standard ne dit que la voiture recule
// (sauf A4 sur quelques voitures récentes). Deux sources, la première l'emporte :
//  B. signal lu dans un calculateur (contacteur de feu de recul, position du levier) : un
//     identifiant constructeur saisi sur la page Moteur & Boîte. Le boîtier lit la requête et
//     envoie la réponse brute ("rs"), décodée ici avec l'octet, le masque et la valeur. Exact.
//  A. sinon estimée par régime ÷ vitesse : en marche arrière il vaut rapport de marche arrière ×
//     pont ÷ roue, en général un peu différent de la 1re. Il faut ce rapport, le pont, le pneu
//     et la 1re (saisie ou apprise). Ne marche pas au ralenti embrayage patinant, ni quand la
//     marche arrière et la 1re sont trop proches (moins de 6 %).

// Lecture du signal (B) dans la trame. st : off (pas de signal saisi) | sim (simulateur) |
// firmware (boîtier qui ne lit pas encore de signal) | pending (boîtier pas encore réglé) |
// not_read (pas lu : 40 km/h ou plus) | refused | no_answer | adapter (adaptateur sans filtre
// ATCRA, ou K-Line) | raw (réponse lue, octet ou valeur pas encore choisis) | short (réponse
// trop courte pour l'octet choisi) | ok (on : true = marche arrière)
function reverseFromSignal(sig, frame, live) {
  if (!sig) return { st: 'off' };
  if (!live) return { st: 'sim' };
  if (typeof frame.rsig !== 'string') return { st: 'firmware' };
  if (frame.rsig !== `${sig.tx}:${sig.req}`) return { st: 'pending' };
  const st = frame.rs_st;
  if (st === 2) return { st: 'refused' };
  if (st === 3) return { st: 'no_answer' };
  if (st === 4) return { st: 'adapter' };
  if (st !== 1) return { st: 'not_read' };
  const raw = String(frame.rs_raw || '');
  if (sig.byte === null || sig.value === null) return { st: 'raw', raw };
  if (raw.length < (sig.byte + 1) * 2) return { st: 'short', raw };
  const b = parseInt(raw.slice(sig.byte * 2, sig.byte * 2 + 2), 16);
  return { st: 'ok', raw, on: (b & sig.mask) === sig.value };
}

// Régime ÷ vitesse attendu en marche arrière (kR) et en 1re (k1), pour l'estimation (A).
// status : ok | missing (rapport de marche arrière, pont ou pneu manquant) | no_first (1re ni
// saisie ni apprise) | too_close (moins de 6 % d'écart). 1re apprise et saisie : la marche
// arrière reçoit la même correction (pneu usé, vitesse lue un peu fausse).
function reverseRef(tr, table) {
  const circ = tireCircumferenceMm(tr.tire);
  const fdR = tr.finalDrive2 || tr.finalDrive;
  if (!circ || !tr.reverseRatio || !fdR) return { status: 'missing' };
  const kOf = (total) => total / ((circ / 1e6) * 60);
  let kR = kOf(tr.reverseRatio * fdR);
  const k1c = tr.gearRatios.length && tr.finalDrive ? kOf(tr.gearRatios[0] * tr.finalDrive) : 0;
  const g1 = table?.gears?.[0];
  const k1L = g1 && g1.gear === 1 && g1.learned && ['exact', 'probable'].includes(table.confidence) ? g1.k : 0;
  if (k1L && k1c) kR *= k1L / k1c;
  const k1 = k1L || k1c;
  if (!k1) return { status: 'no_first', kR: r3(kR) };
  const gap = Math.abs(Math.log(kR / k1));
  return {
    status: gap < Math.log(1 + REV_MIN_GAP) ? 'too_close' : 'ok',
    kR: r3(kR),
    k1: r3(k1),
    k1Source: k1L ? 'appris' : 'saisi',
    gap,
    gapPct: Math.round((Math.exp(gap) - 1) * 100)
  };
}

// Estimation (A), lecture par lecture. Le sens de marche ne change qu'à l'arrêt : les lectures
// d'un même trajet s'additionnent (plus proche de la marche arrière que de la 1re : +, l'inverse : −)
// et la décision ne bascule qu'après environ deux lectures nettes. Seulement les lectures stables
// (embrayage relâché) qui collent à la 1re ou à la marche arrière.
function reverseFromRatio(ref, mem, rpm, speed, now) {
  const s = mem.rev || (mem.rev = { dir: '', ev: 0, prevK: null, at: 0 });
  const cap = 2 * ref.gap, need = 1.5 * ref.gap;
  if (!(speed >= 0) || !(rpm >= 0)) return s.dir === 'R';          // lecture ratée : on garde
  if (speed < REV_STOP_SPEED || now - s.at > SAMPLE_GAP_MS) Object.assign(s, { dir: '', ev: 0, prevK: null });
  s.at = now;
  if (speed < REV_STOP_SPEED) return false;
  if (speed > REV_MAX_SPEED) { Object.assign(s, { dir: 'F', ev: -cap, prevK: null }); return false; }
  if (speed < REV_MIN_SPEED || rpm < REV_MIN_RPM) { s.prevK = null; return s.dir === 'R'; }
  const k = rpm / speed;
  const prev = s.prevK;
  s.prevK = k;
  // Bien en dessous de la 1re et de la marche arrière : 2e ou plus, la voiture avance
  if (k < Math.min(ref.kR, ref.k1) / 1.25) { Object.assign(s, { dir: 'F', ev: -cap }); return false; }
  if (prev == null || Math.abs(Math.log(k / prev)) > Math.log(1 + Math.max(STABLE, 1 / speed))) return s.dir === 'R';
  const tol = Math.log(1 + Math.max(MATCH, 1 / speed));
  const dR = Math.abs(Math.log(k / ref.kR)), d1 = Math.abs(Math.log(k / ref.k1));
  if (Math.min(dR, d1) > tol) return s.dir === 'R';
  s.ev = clamp(s.ev + clamp(d1 - dR, -ref.gap, ref.gap), -cap, cap);
  if (s.ev >= need) s.dir = 'R';
  else if (s.ev <= -need) s.dir = 'F';
  return s.dir === 'R';
}

// ─── Trame reçue ───────────────────────────────────────────────────────────────

const memory = new Map();   // clé voiture → { prevK, prevAt, rev } (lectures précédentes)

// Calcule frame.drive. learn = false pour le simulateur (rien n'est appris).
// Renvoie true si le profil a changé (à enregistrer).
function onFrame(frame, store, { learn = true } = {}) {
  const vehicle = store.activeVehicle || {};
  const specs = cleanSpecs(vehicle);
  const rpm = num(frame.rpm), speed = num(frame.speed);
  const tqPct = num(frame.tq), tqRef = num(frame.tq_ref);
  const a4 = decodeA4(frame.a4_raw);
  const slot = profileFor(store, vehicle, frame.ecu_vin, learn);
  const profile = slot?.profile || null;
  const noGears = noGearsOf(vehicle);
  const tr = cleanTransmission(vehicle);
  const now = frame.ts || Date.now();
  // Marche arrière lue dans un calculateur (B), et lectures précédentes de cette voiture
  const sig = reverseFromSignal(tr.reverseSignal, frame, learn);
  const memKey = slot?.key || '_';
  const mem = memory.get(memKey) || {};
  memory.set(memKey, mem);
  let changed = false;

  // Couple et puissance instantanés (calculateur moteur)
  const refNm = tqRef >= 20 && tqRef <= 3000 ? tqRef : (profile?.refTorqueNm || 0);
  const torqueNm = refNm && tqPct >= -125 && tqPct <= 130 ? Math.round((tqPct / 100) * refNm) : null;
  const powerKw = torqueNm !== null && torqueNm >= 0 && rpm > 0 ? Math.round((torqueNm * rpm / 9549) * 10) / 10 : null;

  if (learn && profile) {
    if (tqRef >= 20 && tqRef <= 3000 && profile.refTorqueNm !== tqRef) { profile.refTorqueNm = tqRef; changed = true; }
    if (a4 && !profile.a4Seen) { profile.a4Seen = true; changed = true; }
    // Pas en marche arrière (lue, ou estimée à la lecture précédente) : elle n'est pas un rapport avant
    if (!noGears && a4?.gear == null && sig.on !== true && mem.rev?.dir !== 'R') {
      if (learnRatio(profile, mem, rpm, speed, now)) changed = true;
    }
    // Pics mesurés (pied au plancher) : couple et puissance les plus hauts, avec leur régime
    if (torqueNm !== null && rpm >= 800) {
      const p = profile.peak || {};
      let up = false;
      if (!(p.torqueNm >= torqueNm)) { p.torqueNm = torqueNm; p.torqueRpm = round(rpm, 50); up = true; }
      if (powerKw !== null && !(p.powerKw >= powerKw)) { p.powerKw = powerKw; p.powerRpm = round(rpm, 50); up = true; }
      if (up) {
        p.at = frame.isoTime || new Date().toISOString();
        profile.peak = p;
        changed = true;
      }
      // Courbe mesurée : couple le plus haut vu par tranche de 250 tr/min (enveloppe)
      if (torqueNm > 0) {
        if (!profile.curve || typeof profile.curve !== 'object') profile.curve = {};
        const bin = String(Math.floor(rpm / CURVE_BIN) * CURVE_BIN);
        if (!(profile.curve[bin]?.[1] >= torqueNm)) {
          profile.curve[bin] = [Math.round(rpm), torqueNm];
          changed = true;
        }
      }
    }
  }

  const table = noGears ? gearTable(null) : gearTable(profile, vehicle.gears, tr);
  const band = rpmBand(vehicle.fuel, specs);
  let gear = null, gearState, gearSource = '', estimated = false, fromEntry = false, confidence = table.confidence;
  // CVT : rapport du moment, et rapport simulé reconnu (rapports simulés saisis)
  const steps = noGears === 'cvt' ? cvtSteps(tr) : null;
  const cvt = noGears === 'cvt' ? cvtState(steps, tr, mem, rpm, speed, now) : null;
  if (cvt?.step) {
    gear = cvt.step;
    gearState = 'gear';
    gearSource = 'cvt_step';
    estimated = true;
    confidence = 'probable';
  } else if (noGears) {
    gearState = noGears;
  } else if (a4 && a4.gear !== null && speed >= 0) {
    gear = a4.gear || null;
    gearState = a4.gear === 0 ? 'neutral' : 'gear';
    gearSource = 'obd';
    confidence = 'exact';
  } else if (table.confidence === 'incertain') {
    // Pas assez de rapports vus pour les numéroter : pas de numéro faux
    gearState = speed < 5 ? 'stopped' : 'learning';
  } else {
    const r = gearFromRatio(table, rpm, speed);
    gearState = r.state;
    if (r.state === 'gear') {
      gear = r.gear;
      estimated = r.estimated;
      fromEntry = r.estimated && r.fromEntry;
      gearSource = 'ratio';
    }
  }

  // Marche arrière : signal du calculateur (B) s'il est lu, sinon estimation (A). Le simulateur
  // ne recule pas : rien n'est estimé pour lui.
  const revRef = noGears ? { status: 'no_gears' } : reverseRef(tr, table);
  let reverse = '';
  if (sig.st === 'ok') {
    if (sig.on) reverse = 'signal';
  } else if (learn && revRef.status === 'ok' && gearSource !== 'obd') {
    if (reverseFromRatio(revRef, mem, rpm, speed, now)) reverse = 'ratio';
  }
  if (reverse) {
    gear = null;
    gearState = 'reverse';
    gearSource = reverse;
    estimated = reverse === 'ratio';
    confidence = reverse === 'signal' ? 'exact' : 'probable';
  }
  const opt = table.confidence === 'incertain' || reverse ? null : optimalGear(table, speed, band);

  frame.drive = {
    gear,
    gear_state: gearState,                 // gear | reverse | neutral | slipping | stopped | learning | unknown
    gear_source: gearSource,               // obd (PID A4) | ratio (régime ÷ vitesse) | signal (marche arrière lue) | cvt_step (rapport simulé de CVT)
    reverse_signal: sig,                   // lecture du signal de marche arrière (reverseFromSignal)
    reverse_ratio: revRef.status,          // estimation de la marche arrière possible : ok | missing | no_first | too_close | no_gears
    gear_confidence: confidence,           // exact | probable | incertain | none
    gear_estimated: estimated,             // rapport pas encore vu, placé d'après l'étagement habituel
    gear_from_entry: fromEntry,            // … ou calculé d'après les rapports de boîte saisis
    gear_ratio: a4?.ratio ?? null,         // rapport de boîte lu (PID A4)
    cvt_k: cvt?.k ?? null,                 // CVT : régime ÷ vitesse du moment (tr/min par km/h)
    cvt_ratio: cvt?.ratio ?? null,         // CVT : rapport de la boîte du moment (pont et pneu saisis)
    cvt_steps: steps ? steps.length : 0,   // CVT : nombre de rapports simulés saisis
    gears_basis: table.basis || 'template', // numéros : entry (rapports, pont et pneu saisis) | entry_shape | template
    gears_learned: table.learned,
    gears_total: table.total,
    gears_known: table.gearsKnown,
    optimal_gear: opt ? opt.gear : null,
    optimal_rpm: opt ? opt.rpm : null,
    rpm_by_gear: opt ? opt.rows : [],
    band,
    torque_nm: torqueNm,
    torque_pct: tqPct >= -125 && tqPct <= 130 ? tqPct : null,
    power_kw: powerKw,
    ref_torque_nm: refNm || null
  };
  return changed;
}

// Vue complète pour la page : caractéristiques, rapports appris, pics mesurés
function profileView(store, vehicle = store.activeVehicle || {}) {
  const slot = profileFor(store, vehicle, '', false);
  const profile = slot?.profile || null;
  const specs = cleanSpecs(vehicle);
  const noGears = noGearsOf(vehicle);
  const tr = cleanTransmission(vehicle);
  const table = noGears ? gearTable(null) : gearTable(profile, vehicle.gears, tr);
  const band = rpmBand(vehicle.fuel, specs);
  const curveSpec = specCurve(specs, vehicle.fuel);
  const redline = curveSpec ? curveSpec.redline : redlineOf(vehicle.fuel, specs);
  const measuredCurve = Object.values(profile?.curve || {})
    .filter((x) => Array.isArray(x) && x[0] > 0 && x[1] > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([rpm, nm]) => ({ rpm, torqueNm: nm, powerKw: Math.round(nm * rpm / 9549 * 10) / 10 }));
  return {
    key: slot?.key || '',
    noGears,
    fuel: vehicle.fuel || 'gasoline',
    gearbox: ['auto', 'cvt'].includes(vehicle.gearbox) ? vehicle.gearbox : 'manual',
    // CVT : tr/min par km/h de chaque rapport simulé saisi (null : pas saisis, ou pas une CVT)
    cvtSteps: noGears === 'cvt' ? cvtSteps(tr) : null,
    gears: Number(vehicle.gears) >= 4 && Number(vehicle.gears) <= 10 ? Number(vehicle.gears) : 0,   // onglet Véhicule
    idleRpm: IDLE_RPM,
    redline,
    specCurve: curveSpec,
    measuredCurve,
    shifts: noGears ? [] : shiftTable(table, band, redline),
    specs,
    transmission: tr,
    // Estimation de la marche arrière (A) : prête ou ce qui manque, écart avec la 1re
    reverseCheck: (() => {
      if (noGears) return { status: 'no_gears' };
      const { gap, ...rest } = reverseRef(tr, table);
      return rest;
    })(),
    catalogPower: catalogPower(vehicle.engine) || catalogPower(vehicle.model),
    band,
    table,
    clusters: profile?.clusters || [],
    peak: profile?.peak || null,
    refTorqueNm: profile?.refTorqueNm || 0,
    a4Seen: Boolean(profile?.a4Seen),
    updatedAt: profile?.updatedAt || null
  };
}

// Réapprendre la boîte de la voiture active (rapports, et pics mesurés si all)
function resetProfile(store, vehicle, all = false) {
  const slot = profileFor(store, vehicle, '', false);
  if (!slot) return false;
  slot.profile.clusters = [];
  if (all) {
    slot.profile.peak = null;
    slot.profile.curve = {};
    slot.profile.refTorqueNm = 0;
  }
  slot.profile.updatedAt = new Date().toISOString();
  memory.delete(slot.key);
  return true;
}

module.exports = {
  onFrame,
  profileView,
  resetProfile,
  cleanSpecs,
  cleanTransmission,
  cleanReverseSignal,
  boxReverseSignal,
  reverseFromSignal,
  reverseRef,
  reverseFromRatio,
  tireCircumferenceMm,
  powerKwFromText,
  catalogPower,
  rpmBand,
  specCurve,
  shiftTable,
  redlineOf,
  decodeA4,
  gearTable,
  gearFromRatio,
  learnRatio,
  KW_PER_CH
};
