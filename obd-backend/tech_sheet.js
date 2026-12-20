// ═══════════════════════════════════════════════════════════════════════════════
//  tech_sheet.js — Fiche technique de la voiture pour le rapport PDF
//
//  Mêmes calculs que la page Moteur & Boîte (TireSpeedCard.jsx) :
//   - roue : référence du pneu → dimensions (tire.js) ;
//   - démultiplication de chaque rapport : rapports constructeur saisis (boîte × pont),
//     sinon déduite des rapports appris en roulant (régime ÷ vitesse) ;
//   - plage d'utilisation : couple maxi → puissance maxi, sinon plage économique ;
//   - passage optimal i → i+1 (formules du cours), t = 1 ÷ (boîte × pont), R roue en m :
//       V optimale = 2 × π × R × t(i+1) × N couple maxi × 60 ÷ 1 000   (km/h)
//       N optimale = V optimale × 1 000 ÷ (2 × π × R × t(i) × 60)      (tr/min)
//  Rayon de roue : rayon de roulement (pneu chargé), comme la page par défaut.
// ═══════════════════════════════════════════════════════════════════════════════
const { parseTire } = require('./tire');

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function rpmLow(text) {
  const n = Number(String(text || '').split('-')[0]);
  return n >= 500 && n <= 9000 ? n : null;
}

// profile : drive_profile.profileView() de la voiture active
function techSheet(profile) {
  if (!profile) return null;
  const tr = profile.transmission || {};
  const tire = parseTire(tr.tire);
  const ratios = Array.isArray(tr.gearRatios) ? tr.gearRatios : [];
  const fd = num(tr.finalDrive) || 0;
  const fd2 = num(tr.finalDrive2) || 0;
  const two = fd2 > 0;
  const split = two ? Math.max(1, Math.min(tr.finalDriveSplit || 4, (ratios.length || 7) - 1)) : 0;
  const table = profile.table || { gears: [], confidence: 'none' };
  const learnedOk = Boolean(table.gears?.length) && ['exact', 'probable'].includes(table.confidence);
  const makerOk = ratios.length > 0 && fd > 0 && (!two || fd2 > 0);

  const circ = tire ? tire.circumferenceMm : 0;   // 2 × π × rayon de roulement
  const kOf = (total) => total / ((circ / 1e6) * 60);
  const pontOf = (gear) => (two && gear > split ? 2 : 1);
  let gears = [];
  let source = '';
  if (tire && makerOk) {
    source = 'constructeur';
    const comparable = learnedOk && table.gears.length === ratios.length;
    gears = ratios.map((r, i) => {
      const pont = pontOf(i + 1);
      const fdv = pont === 2 ? fd2 : fd;
      const total = r * fdv;
      const lg = comparable ? table.gears[i] : null;
      return { gear: i + 1, box: r, pont, fdv, total, k: kOf(total), kMeas: lg?.learned ? lg.k : null, learned: true };
    });
  } else if (tire && learnedOk) {
    source = 'appris';
    gears = table.gears.map((g) => ({ gear: g.gear, total: g.k * (circ / 1e6) * 60, k: g.k, kMeas: null, learned: g.learned }));
  }

  const spec = profile.specCurve || null;
  const band = profile.band || { lo: 1500, hi: 2500 };
  const zone = spec
    ? { lo: spec.torqueRpm[0], hi: Math.max(spec.powerRpm[0], spec.torqueRpm[0] + 300), spec: true }
    : { lo: band.lo, hi: band.hi, spec: false };
  const redline = profile.redline || 6000;

  const rows = gears.map((g) => {
    const vmax = redline / g.k;
    return {
      ...g,
      vFrom: zone.lo / g.k,
      vTo: zone.hi / g.k,
      vmax,
      overTire: Boolean(tire?.speedKmh && !tire.speedOver && vmax > tire.speedKmh),
      gapPct: g.kMeas ? (g.k / g.kMeas - 1) * 100 : null
    };
  });

  const nCmax = rpmLow(profile.specs?.torqueRpm);
  const Rm = tire ? tire.rollingRadiusMm / 1000 : 0;
  const shifts = nCmax && Rm && gears.length >= 2
    ? gears.slice(0, -1).map((g, i) => {
      const next = gears[i + 1];
      const tI = 1 / g.total, tN = 1 / next.total;
      const v = (2 * Math.PI * Rm * tN * nCmax * 60) / 1000;
      const n = (v * 1000) / (2 * Math.PI * Rm * tI * 60);
      return { from: g.gear, to: next.gear, tI, tN, v, n, learned: g.learned && next.learned, overRedline: n > redline };
    })
    : [];

  return {
    tireText: tr.tire || '',
    tire,
    Rm,
    gearbox: profile.gearbox,
    noGears: profile.noGears || '',
    gearsSetting: profile.gears || 0,
    ratios,
    finalDrive: fd,
    finalDrive2: fd2,
    split,
    two,
    source,
    gears: rows,
    learned: { total: table.total || 0, seen: table.learned || 0, confidence: table.confidence || 'none' },
    zone,
    band,
    redline,
    nCmax,
    shifts,
    specs: profile.specs || {},
    specCurve: spec,
    measuredCurve: profile.measuredCurve || [],
    peak: profile.peak || null,
    refTorqueNm: profile.refTorqueNm || 0,
    catalogPower: profile.catalogPower || null,
    a4Seen: Boolean(profile.a4Seen)
  };
}

module.exports = { techSheet };
