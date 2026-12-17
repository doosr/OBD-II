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
// Rapport pas encore appris : sa valeur est placée d'après l'étagement habituel, à ±8 % près
// (1re ÷ 2e : 1,6 à 1,95 selon les boîtes). Lecture reconnue à moins de 12 %, et seulement si
// ce rapport est le plus proche.
const MATCH_ESTIMATED = 0.12;
const CONFIRM_N = 3;          // lectures stables pour retenir un rapport
// Écart minimal entre deux rapports voisins d'une vraie boîte (rapport ÷ rapport suivant) :
// 12 % jusqu'à 6 rapports, 10 % pour 7 et 8 ou nombre inconnu (Mercedes 7G : 1,12), 6 % pour 9
// et 10 (Ford 10R : 1,08). Plus proches, c'est le même rapport appris deux fois (vitesse lue au
// km/h près à basse vitesse, vitesse en retard en accélération, embrayage qui patine).
const minStep = (total) => (total >= 9 ? 1.06 : total >= 7 || !total ? 1.10 : 1.12);
const MAX_CLUSTERS = 14;
const MAX_PROFILES = 60;
const SAMPLE_GAP_MS = 6000;   // deux lectures plus espacées ne se comparent pas
const KW_PER_CH = 0.7355;
const CURVE_BIN = 250;        // tr/min : courbe mesurée, une valeur par tranche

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
//  finalDrive2     : 2e pont des boîtes à double embrayage (DCT 7 : rapports 5 à 7), 0 = un seul pont
//  finalDriveSplit : dernier rapport sur le pont 1 (4 par défaut), 0 = un seul pont
// Gardés sur le serveur avec le véhicule ; jamais envoyés au boîtier ni à Warsha.
const r3 = (x) => Math.round(x * 1000) / 1000;
function cleanTransmission(b = {}) {
  const tire = String(b.tire ?? '').toUpperCase().replace(/[^0-9A-Z/.,() -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const list = Array.isArray(b.gearRatios) ? b.gearRatios.map(num) : [];
  const ok = list.length >= 1 && list.length <= 10 && list.every((r) => r >= 0.3 && r <= 8);
  const gearRatios = ok ? list.map(r3) : [];
  const fd = num(b.finalDrive), fd2 = num(b.finalDrive2), split = Math.round(num(b.finalDriveSplit));
  const finalDrive = fd >= 1.5 && fd <= 8 ? r3(fd) : 0;
  const finalDrive2 = finalDrive && fd2 >= 1.5 && fd2 <= 8 ? r3(fd2) : 0;
  const n = gearRatios.length;
  const splitOk = split >= 1 && split <= 9 && (!n || split < n);
  return {
    tire,
    gearRatios,
    finalDrive,
    finalDrive2,
    finalDriveSplit: finalDrive2 ? (splitOk ? split : Math.max(1, Math.min(4, (n || 5) - 1))) : 0
  };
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
  } else {
    cl.push({ k: Math.round(k * 1000) / 1000, n: 1 });
  }
  // Deux groupes devenus voisins : un seul rapport
  cl.sort((a, b) => b.k - a.k);
  for (let i = cl.length - 1; i > 0; i--) {
    if (Math.abs(Math.log(cl[i - 1].k / cl[i].k)) <= Math.log(1 + SAME_GEAR)) {
      const a = cl[i - 1], b = cl[i], n = a.n + b.n;
      a.k = Math.round(((a.k * a.n + b.k * b.n) / n) * 1000) / 1000;
      a.n = n;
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

// Table des rapports de la voiture : régime ÷ vitesse pour chaque rapport, appris ou estimé.
// gearsSetting : nombre de rapports renseigné (0 = inconnu).
function gearTable(profile, gearsSetting = 0) {
  const n0 = Number(gearsSetting) >= 4 && Number(gearsSetting) <= 10 ? Number(gearsSetting) : 0;
  let pool = (profile?.clusters || []).filter((c) => c.n >= CONFIRM_N);
  if (!pool.length) return { gears: [], total: n0, learned: 0, confidence: 'none', gearsKnown: Boolean(n0) };
  // Deux groupes trop proches pour être deux rapports : un seul rapport (moyenne pondérée).
  // Les groupes appris restent tels quels dans le profil.
  pool = [...pool].sort((a, b) => b.k - a.k);
  const step = minStep(n0);
  const merged = [];
  for (const c of pool) {
    const last = merged[merged.length - 1];
    if (last && last.k / c.k < step) {
      const n = last.n + c.n;
      last.k = Math.round(((last.k * last.n + c.k * c.n) / n) * 1000) / 1000;
      last.n = n;
    } else {
      merged.push({ k: c.k, n: c.n });
    }
  }
  pool = merged;
  if (n0 && pool.length > n0) pool = [...pool].sort((a, b) => b.n - a.n).slice(0, n0);
  pool = [...pool].sort((a, b) => b.k - a.k);   // 1re = régime ÷ vitesse le plus grand
  // Nombre de rapports inconnu : 5 ou 6 (boîtes manuelles courantes), celui qui colle le mieux
  const totals = n0 ? [n0] : [...new Set([5, 6, Math.min(pool.length, 10)])].filter((n) => n >= pool.length && n >= 4);

  // Meilleur placement des rapports vus ; « second » = meilleur placement qui les numérote autrement
  let best = null;
  const byNumbering = new Map();
  for (const total of totals) {
    const t = template(total);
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
  // Nombre de rapports inconnu : aucun rapport inventé au-dessus du plus haut appris (une boîte 5
  // ne doit pas montrer une « 6 ≈ »). Les rapports du haut s'apprennent vite, à allure stable : un
  // rapport de plus s'ajoutera dès qu'il sera vu. La numérotation reste celle du meilleur placement.
  let total = best.total, scale = best.scale;
  const top = best.slots[best.slots.length - 1] + 1;
  if (!n0 && top < total) {
    total = Math.max(4, top);
    const tt = template(total);
    scale = best.slots.reduce((a, s, j) => a + Math.log(pool[j].k) - Math.log(tt[s]), 0) / pool.length;
  }
  const t = template(total);

  const gears = t.map((ti, g) => {
    const j = best.slots.indexOf(g);
    return j >= 0
      ? { gear: g + 1, k: pool[j].k, learned: true, n: pool[j].n }
      : { gear: g + 1, k: Math.round(Math.exp(scale) * ti * 1000) / 1000, learned: false, n: 0 };
  });
  let confidence;
  if (pool.length === total && n0) confidence = 'exact';
  else if (pool.length >= 2 && second - best.score > 0.01) confidence = 'probable';
  else confidence = 'incertain';
  return { gears, total, learned: pool.length, confidence, gearsKnown: Boolean(n0) };
}

// Rapport engagé d'après régime ÷ vitesse
function gearFromRatio(table, rpm, speed) {
  if (!(speed >= 0) || !(rpm >= 0)) return { state: 'unknown' };
  if (speed < 5) return { state: 'stopped' };
  if (!table.gears.length) return { state: 'learning' };
  const k = rpm / speed;
  // Rapport le plus proche, reconnu s'il est dans sa tolérance (plus large s'il n'est pas appris)
  let best = null;
  for (const g of table.gears) {
    const d = Math.abs(Math.log(k / g.k));
    if (!best || d < best.d) best = { g, d };
  }
  const tol = Math.log(1 + Math.max(best.g.learned ? MATCH : MATCH_ESTIMATED, 1 / speed));
  if (best.d <= tol) return { state: 'gear', gear: best.g.gear, estimated: !best.g.learned };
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

// tr/min par km/h de chaque rapport simulé saisi (1er en premier) ; null s'il manque les rapports
// (2 au moins, décroissants), le pont ou le pneu
function cvtSteps(tr) {
  const ratios = tr?.gearRatios || [];
  const circ = tireCircumferenceMm(tr?.tire);
  if (ratios.length < 2 || !tr.finalDrive || !circ) return null;
  const ks = ratios.map((r) => (r * tr.finalDrive) / ((circ / 1e6) * 60));
  if (ks.some((k, i) => i > 0 && !(k < ks[i - 1]))) return null;
  return ks.map((k) => Math.round(k * 1000) / 1000);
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

// ─── Levier de boîte automatique ──────────────────────────────────────────────
// Aucun PID OBD standard ne donne la position du levier : lecture constructeur envoyée au
// boîtier (« lsig » de SET_VEHICLE) d'après la marque, réponse brute décodée ici.
// VW / Audi / Škoda / Seat / Cupra à boîte DSG : calculateur de boîte 7E1 (réponse 7E9),
// lecture 22 38 15, premier octet = levier (github.com/mrfixpl/MQB-sniffer : Golf 7 2016,
// DQ250 ; à vérifier sur les autres boîtes, DQ200, DQ381…).
const LEVER_SIGNALS = [{
  id: 'vag-dsg',
  label: 'VW / Audi / Škoda / Seat DSG',
  makes: /^(?:vw|volkswagen|audi|skoda|seat|cupra)(?![a-z])/i,
  sig: '7E1:223815',
  positions: { 0: 'P', 1: 'R', 2: 'N', 3: 'D', 4: 'S', 5: 'M' }
}];
const LEVER_MODE = { P: 'parking', R: 'marche arrière', N: 'point mort', D: 'automatique', S: 'sport (automatique)', M: 'manuel' };

function leverDefFor(vehicle = {}) {
  if (vehicle.gearbox !== 'auto') return null;
  const make = String(vehicle.make || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  return LEVER_SIGNALS.find((s) => s.makes.test(make)) || null;
}

// Lecture à envoyer au boîtier pour cette voiture : « 7E1:223815 », '' = aucune
function leverSignalFor(vehicle) {
  return leverDefFor(vehicle)?.sig || '';
}

// État du levier pour la page. state : read (pos lue) | unknown (octet inconnu) | waiting (pas
// encore lu) | pending (réglage pas encore reçu par le boîtier) | firmware (boîtier sans cette
// lecture) | refused | no_answer | impossible. null = pas de lecture connue pour cette voiture.
function leverState(vehicle, frame) {
  const def = leverDefFor(vehicle);
  if (!def) return null;
  const base = { sig: def.sig, label: def.label };
  if (frame.lsig == null) return { ...base, state: 'firmware' };
  if (frame.lsig !== def.sig) return { ...base, state: 'pending' };
  const st = frame.lv_st;
  if (!st) return { ...base, state: 'waiting' };
  if (st !== 1) return { ...base, state: st === 2 ? 'refused' : st === 3 ? 'no_answer' : 'impossible' };
  const raw = frame.lv_raw || '';
  const pos = raw.length >= 2 ? def.positions[parseInt(raw.slice(0, 2), 16)] || null : null;
  return { ...base, state: pos ? 'read' : 'unknown', pos, mode: pos ? LEVER_MODE[pos] : null, raw };
}

// ─── Trame reçue ───────────────────────────────────────────────────────────────

const memory = new Map();   // clé voiture → { prevK, prevAt } (lectures précédentes)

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
  let changed = false;

  // Couple et puissance instantanés (calculateur moteur)
  const refNm = tqRef >= 20 && tqRef <= 3000 ? tqRef : (profile?.refTorqueNm || 0);
  const torqueNm = refNm && tqPct >= -125 && tqPct <= 130 ? Math.round((tqPct / 100) * refNm) : null;
  const powerKw = torqueNm !== null && torqueNm >= 0 && rpm > 0 ? Math.round((torqueNm * rpm / 9549) * 10) / 10 : null;

  if (learn && profile) {
    if (tqRef >= 20 && tqRef <= 3000 && profile.refTorqueNm !== tqRef) { profile.refTorqueNm = tqRef; changed = true; }
    if (a4 && !profile.a4Seen) { profile.a4Seen = true; changed = true; }
    if (!noGears && a4?.gear == null) {
      const mem = memory.get(slot.key) || {};
      memory.set(slot.key, mem);
      if (learnRatio(profile, mem, rpm, speed, frame.ts || Date.now())) changed = true;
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

  const table = noGears ? gearTable(null) : gearTable(profile, vehicle.gears);
  const band = rpmBand(vehicle.fuel, specs);
  let gear = null, gearState, gearSource = '', estimated = false, confidence = table.confidence;
  // CVT : rapport du moment, et rapport simulé reconnu (rapports simulés saisis)
  const tr = cleanTransmission(vehicle);
  const steps = noGears === 'cvt' ? cvtSteps(tr) : null;
  let cvt = null;
  if (noGears === 'cvt') {
    const memKey = slot?.key || '_';
    const mem = memory.get(memKey) || {};
    memory.set(memKey, mem);
    cvt = cvtState(steps, tr, mem, rpm, speed, frame.ts || Date.now());
  }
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
      gearSource = 'ratio';
    }
  }
  const opt = table.confidence === 'incertain' ? null : optimalGear(table, speed, band);

  frame.drive = {
    gear,
    gear_state: gearState,                 // gear | neutral | slipping | stopped | learning | unknown | single | cvt
    gear_source: gearSource,               // obd (PID A4) | ratio (régime ÷ vitesse) | cvt_step (rapport simulé de CVT)
    gear_confidence: confidence,           // exact | probable | incertain | none
    gear_estimated: estimated,             // rapport pas encore vu, placé d'après l'étagement habituel
    gear_ratio: a4?.ratio ?? null,         // rapport de boîte lu (PID A4)
    cvt_k: cvt?.k ?? null,                 // CVT : régime ÷ vitesse du moment (tr/min par km/h)
    cvt_ratio: cvt?.ratio ?? null,         // CVT : rapport de la boîte du moment (pont et pneu saisis)
    cvt_steps: steps ? steps.length : 0,   // CVT : nombre de rapports simulés saisis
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
    ref_torque_nm: refNm || null,
    lever: learn ? leverState(vehicle, frame) : null   // levier de boîte lu (P R N D S M) ; simulateur : null
  };
  return changed;
}

// Vue complète pour la page : caractéristiques, rapports appris, pics mesurés
function profileView(store, vehicle = store.activeVehicle || {}) {
  const slot = profileFor(store, vehicle, '', false);
  const profile = slot?.profile || null;
  const specs = cleanSpecs(vehicle);
  const noGears = noGearsOf(vehicle);
  const table = noGears ? gearTable(null) : gearTable(profile, vehicle.gears);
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
    cvtSteps: noGears === 'cvt' ? cvtSteps(cleanTransmission(vehicle)) : null,
    gears: Number(vehicle.gears) >= 4 && Number(vehicle.gears) <= 10 ? Number(vehicle.gears) : 0,   // onglet Véhicule
    idleRpm: IDLE_RPM,
    redline,
    specCurve: curveSpec,
    measuredCurve,
    shifts: noGears ? [] : shiftTable(table, band, redline),
    specs,
    transmission: cleanTransmission(vehicle),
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
  powerKwFromText,
  catalogPower,
  rpmBand,
  specCurve,
  shiftTable,
  redlineOf,
  decodeA4,
  leverSignalFor,
  leverState,
  gearTable,
  gearFromRatio,
  learnRatio,
  KW_PER_CH
};
