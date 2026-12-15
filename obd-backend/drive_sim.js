// Simulateur de conduite : une voiture à boîte manuelle connue (rapports, pont, pneu), pour
// essayer l'apprentissage des rapports et la carte « Quel rapport mettre ? » sans voiture.
//
// - « auto » : un trajet complet qui passe tous les rapports (démarrage, allure stable dans
//   chaque rapport, changements de rapport débrayé, freinage, arrêt), en boucle.
//   Option « embrayage qui patine » : la 1re est lâchée sous 15 km/h et la 2e repart en
//   patinant, ce qui crée un faux rapport (le cas d'une capture d'écran du 15/12/2026).
// - « manuel » : régime et vitesse choisis à la main (curseurs de la page Moteur & Boîte).
//
// La voiture simulée apprend dans son propre store, en mémoire : les rapports appris des
// vraies voitures ne sont jamais touchés. Rien n'est envoyé à Warsha.
//
// Vitesse envoyée en km/h entiers, tronquée comme celle de l'OBD (PID 0D).

const CIRC_M = 1.95;   // pneu 205/55 R16, circonférence de roulement

// Étagements usuels (boîte, pont) : écarts entre rapports > 12 %, comme une vraie boîte
const BOXES = {
  4: { ratios: [3.45, 1.94, 1.29, 0.97], final: 4.06 },
  5: { ratios: [3.73, 2.14, 1.41, 1.12, 0.89], final: 4.19 },
  6: { ratios: [3.82, 2.16, 1.48, 1.12, 0.92, 0.77], final: 3.94 },
  7: { ratios: [3.77, 2.27, 1.52, 1.16, 0.93, 0.78, 0.66], final: 3.61 }
};
const IDLE = 800;
const RATES = { 1: 1200, 4: 300 };   // ms entre deux lectures (le boîtier : une toutes les 1 à 2 s)

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r1 = (x) => Math.round(x * 10) / 10;

// tr/min par km/h dans chaque rapport
function ksOf(gears) {
  const b = BOXES[gears] || BOXES[5];
  return b.ratios.map((r) => (r * b.final * 1000) / 60 / CIRC_M);
}

function vehicleOf(s) {
  return {
    make: 'Simulateur',
    model: `Boîte ${s.gears} rapports`,
    year: '',
    engine: s.fuel === 'diesel' ? 'Diesel simulé' : 'Essence simulée',
    fuel: s.fuel,
    cyl: 4,
    gearbox: 'manual',
    gears: s.gearsKnown ? s.gears : 0,   // 0 = nombre de rapports pas renseigné
    powerKw: 0, powerRpm: '', torqueNm: 0, torqueRpm: '',
    tire: '', gearRatios: [], finalDrive: 0, finalDrive2: 0, finalDriveSplit: 0, reverseRatio: 0,
    vin: ''
  };
}

function create() {
  const s = {
    mode: 'auto',        // auto | manual
    gears: 5,
    gearsKnown: true,
    fuel: 'gasoline',
    slip: false,
    rate: 1,             // 1 = temps réel, 4 = quatre fois plus vite
    manual: { rpm: IDLE, speed: 0 },
    plan: [], step: 0, cycles: 0,
    last: null,
    store: null          // store de la voiture simulée (activeVehicle + driveProfiles)
  };
  s.store = { activeVehicle: vehicleOf(s), driveProfiles: {} };
  return s;
}

// Réglages envoyés par la page ; renvoie true si la voiture simulée a changé (nouveau trajet)
function update(s, b = {}) {
  let changed = false;
  if (['auto', 'manual'].includes(b.mode) && b.mode !== s.mode) { s.mode = b.mode; changed = true; }
  const g = parseInt(b.gears, 10);
  if (BOXES[g] && g !== s.gears) { s.gears = g; changed = true; }
  if (typeof b.gearsKnown === 'boolean' && b.gearsKnown !== s.gearsKnown) { s.gearsKnown = b.gearsKnown; changed = true; }
  if (['gasoline', 'diesel'].includes(b.fuel) && b.fuel !== s.fuel) { s.fuel = b.fuel; changed = true; }
  if (typeof b.slip === 'boolean' && b.slip !== s.slip) { s.slip = b.slip; changed = true; }
  if (RATES[b.rate]) s.rate = Number(b.rate);
  if (b.rpm !== undefined) s.manual.rpm = clamp(Math.round(Number(b.rpm) || 0), 0, 8000);
  if (b.speed !== undefined) s.manual.speed = clamp(Math.round(Number(b.speed) || 0), 0, 250);
  // Garder les profils déjà appris (un par réglage de boîte et de carburant)
  if (changed) {
    s.store.activeVehicle = vehicleOf(s);
    s.plan = []; s.step = 0;
  }
  return changed;
}

// Un trajet : liste de lectures { v (km/h vrais), gear (null = débrayé), slip, label }
function buildPlan(s) {
  const ks = ksOf(s.gears);
  const n = ks.length;
  const steps = [];
  const push = (v, gear, label, slip = 0) => steps.push({ v: Math.max(0, v), gear, slip, label });
  let v = 0;
  for (let i = 0; i < 3; i++) push(0, null, 'Arrêt, ralenti');
  // Allure stable dans chaque rapport vers 2 300 tr/min, jamais sous 19 km/h (apprise dès 15 km/h)
  const cruise = (g) => clamp(2300 / ks[g - 1], 19, 130);
  for (let g = 1; g <= n; g++) {
    if (g === 1 && s.slip) {
      // 1re lâchée à 13 km/h, jamais apprise ; la 2e repart en patinant de 15 à 17 km/h
      while (v < 13) { v = Math.min(13, v + 3); push(v, 1, 'Démarrage en 1re (lâchée sous 15 km/h)'); }
      push(v, null, 'Passage de la 2e, débrayé');
      for (let i = 0; i < 5; i++) { v = 15 + i * 0.4; push(v, 2, '2e, embrayage qui patine (faux rapport)', 0.08); }
      continue;
    }
    const target = g === n ? Math.max(cruise(g), 90) : cruise(g);
    const acc = g <= 2 ? 3 : 2.5;
    while (v < target - 0.5) { v = Math.min(target, v + acc); push(v, g, `Accélération en ${g === 1 ? '1re' : `${g}e`}`); }
    const hold = g === n ? 8 : 5;
    for (let i = 0; i < hold; i++) push(target + Math.sin(i * 1.7) * 0.4, g, `Allure stable en ${g === 1 ? '1re' : `${g}e`}`);
    v = target;
    if (g < n) push(v - 0.5, null, `Passage de la ${g + 1}e, débrayé`);
  }
  while (v > 0) { v = Math.max(0, v - 8); push(v, null, 'Freinage, débrayé'); }
  return steps;
}

// Lecture suivante : { rpm, speed, load, tps, trueGear, label }
function tick(s) {
  const ks = ksOf(s.gears);
  let rpm, v, gear = null, label, slip = 0;
  if (s.mode === 'manual') {
    v = s.manual.speed;
    rpm = s.manual.rpm;
    label = 'Réglage manuel';
    const k = v > 0 ? rpm / v : 0;
    ks.forEach((kg, i) => { if (v >= 5 && Math.abs(Math.log(k / kg)) < 0.03) gear = i + 1; });
  } else {
    if (s.step >= s.plan.length) {
      s.plan = buildPlan(s);
      s.step = 0;
      s.cycles += 1;
    }
    const p = s.plan[s.step++];
    v = p.v; gear = p.gear; label = p.label; slip = p.slip;
    if (gear) rpm = ks[gear - 1] * v * (1 + slip);
    else {
      // débrayé : le moteur redescend vers le ralenti
      const prev = s.last ? s.last.rpm : IDLE;
      rpm = Math.max(IDLE, prev * 0.72);
    }
    // démarrage : l'embrayage patine, le moteur ne descend pas sous 1 000 tr/min (lectures sous 15 km/h, pas apprises)
    if (gear && v < 10) rpm = Math.max(1000 + v * 60, rpm);
    rpm *= 1 + Math.sin(s.step * 2.3) * 0.004;
    if (v === 0) rpm = IDLE + Math.sin(s.step) * 15;
  }
  const speed = Math.floor(v);
  rpm = Math.round(rpm);
  const accel = s.mode === 'auto' && /Accélération|patine/.test(label);
  const load = rpm < 50 ? 0 : clamp(Math.round(18 + (accel ? 45 : 0) + speed * 0.15), 10, 95);
  const out = { rpm, speed, load, tps: clamp(Math.round(load * 0.6), 0, 100), trueGear: gear, label, slip };
  s.last = out;
  return out;
}

function intervalMs(s) {
  return s.mode === 'manual' ? 1000 : RATES[s.rate] || RATES[1];
}

// Pour la page : réglages, vraie boîte (pour comparer avec ce qui est appris), lecture en cours
function view(s, active) {
  const ks = ksOf(s.gears);
  return {
    active: Boolean(active),
    mode: s.mode,
    gears: s.gears,
    gearsKnown: s.gearsKnown,
    fuel: s.fuel,
    slip: s.slip,
    rate: s.rate,
    manual: { ...s.manual },
    vehicle: s.store.activeVehicle,
    box: ks.map((k, i) => ({ gear: i + 1, k: r1(k), ratio: (BOXES[s.gears] || BOXES[5]).ratios[i] })),
    final: (BOXES[s.gears] || BOXES[5]).final,
    tire: '205/55 R16',
    last: s.last,
    step: s.step,
    steps: s.plan.length,
    cycles: s.cycles
  };
}

module.exports = { create, update, tick, view, intervalMs, ksOf, BOXES };
