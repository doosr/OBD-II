// ═══════════════════════════════════════════════════════════════════════════════
//  fuel_rate.js — Débit de carburant instantané estimé (L/h), moteurs essence
//
//  Aucune voiture ne donne « ses litres » par l'OBD standard (le PID 5E, débit de carburant,
//  n'existe que sur quelques voitures récentes et le boîtier ne le lit pas). Le carburant est
//  donc déduit de la masse d'air aspirée : un moteur essence brûle 14,7 g d'air par gramme
//  d'essence (mélange stœchiométrique), corrigé par les corrections de mélange (STFT + LTFT).
//
//  Masse d'air :
//   - 'maf' : débitmètre d'air (PID 10), quand le moteur en a un (Opel Z14XEP…) ;
//   - 'map' : sinon pression collecteur (PID 0B) × cylindrée × régime (« speed density »),
//             pour les moteurs sans débitmètre (VW TSI, beaucoup de turbos récents) :
//             masse = P × V × remplissage × (tr/min ÷ 120) ÷ (R × T). Remplissage moyen 0,85,
//             air d'admission = air extérieur + 15 °C (PID 46 ; 20 °C s'il n'est pas lu).
//             Précision d'environ ±10-15 % ; la cylindrée (carte grise P.1) est indispensable.
//  Diesel : pas d'estimation (il aspire toujours plus d'air qu'il n'en brûle).
//  Décélération pied levé : injection coupée sur les moteurs essence modernes → 0.
// ═══════════════════════════════════════════════════════════════════════════════

const AFR_GASOLINE = 14.7;
const GASOLINE_G_PER_L = 745;
const R_AIR = 287.05;      // J/(kg·K)
const VE = 0.85;           // remplissage moyen
const INTAKE_RISE = 15;    // °C au-dessus de l'air extérieur (sous capot, turbo + échangeur)
const DEFAULT_AMB = 20;    // °C si la voiture ne donne pas la température extérieure

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function fuelKind(fuel) {
  const f = String(fuel || '').toLowerCase();
  if (f.includes('diesel') || f === 'gazole') return 'diesel';
  if (f.includes('elec') || f.includes('élec')) return 'electric';
  return 'gasoline';   // essence, hybride, GPL : moteur thermique à mélange stœchiométrique
}

// Cylindrée (litres) lue dans un texte de motorisation, 0 si absente ou ambiguë :
// « 1598 cm3 », « 1.2 TSI », « Z14XEP » (codes moteur Opel / GM : 14 → 1,4 l).
// « 1.0-2.0 TSI » (plusieurs cylindrées possibles) → 0 : à saisir.
function displacementFromText(text) {
  const s = String(text || '');
  const cc = [...s.matchAll(/(?<!\d)(\d{3,4})\s*(?:cc|cm3|cm³)/gi)].map((m) => Number(m[1]) / 1000);
  const dec = [...s.matchAll(/(?<![\d.])(\d)[.,](\d)(?![\d])/g)].map((m) => Number(`${m[1]}.${m[2]}`));
  const gm = [...s.matchAll(/\b[XYZABC](\d{2})[A-Z]{2,4}\b/g)].map((m) => Number(m[1]) / 10);
  const all = [...cc, ...dec, ...gm].filter((v) => v >= 0.6 && v <= 8);
  const distinct = [...new Set(all.map((v) => Math.round(v * 10) / 10))];
  return distinct.length === 1 ? all[0] : 0;
}

// Cylindrée du véhicule (litres) : saisie (cm³, carte grise P.1), sinon motorisation sans ambiguïté
function displacementL(vehicle = {}) {
  const cc = Number(vehicle.displacementCc);
  if (cc >= 50 && cc <= 10000) return cc / 1000;
  return displacementFromText(vehicle.engine);
}

// Masse d'air aspirée (g/s) : { gps, src } ou { gps: null, why }
function airMass(frame, dispL) {
  const maf = num(frame.maf);
  if (maf !== null && maf >= 0) return { gps: maf, src: 'maf' };
  const map = num(frame.map), rpm = num(frame.rpm);
  if (map === null || map <= 0 || rpm === null) return { gps: null, why: 'no_air' };
  if (!(dispL > 0)) return { gps: null, why: 'need_disp' };
  const tK = (num(frame.amb_temp) ?? DEFAULT_AMB) + INTAKE_RISE + 273.15;
  return { gps: (map * dispL * rpm * VE * 1000) / (120 * R_AIR * tK), src: 'map' };
}

// Débit de carburant (L/h) de la trame. opts : kind ('gasoline'…), dispL (litres), footOff
// (pied levé : true / false ; null si inconnu → coupure reconnue à la seule charge très basse).
// Résultat : { lh, src: 'maf' | 'map' } ou { lh: null, why: 'diesel' | 'electric' | 'off' | 'no_air' | 'need_disp' }
function fuelRate(frame, opts = {}) {
  const kind = opts.kind || 'gasoline';
  if (kind !== 'gasoline') return { lh: null, why: kind };
  const rpm = num(frame.rpm);
  if (rpm !== null && rpm <= 300) return { lh: null, why: 'off' };
  const air = airMass(frame, opts.dispL);
  if (air.gps === null) return { lh: null, why: air.why };
  const speed = num(frame.speed) ?? 0, load = num(frame.load);
  const lowLoad = load !== null && load < 25;
  const footOff = opts.footOff === true || (opts.footOff == null && load !== null && load < 12);
  // Décélération pied levé : injection coupée
  if (footOff && lowLoad && speed > 15 && (rpm ?? 0) > 1100) return { lh: 0, src: air.src };
  const trim = 1 + ((num(frame.stft) ?? 0) + (num(frame.ltft) ?? 0)) / 100;
  const k = Math.max(0.7, Math.min(1.3, trim));
  return { lh: ((air.gps * 3600) / AFR_GASOLINE / GASOLINE_G_PER_L) * k, src: air.src };
}

module.exports = { fuelRate, airMass, displacementL, displacementFromText, fuelKind, AFR_GASOLINE, GASOLINE_G_PER_L };
