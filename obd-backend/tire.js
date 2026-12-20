// Pneu : référence du flanc → dimensions de la roue (normes ETRTO / ISO 4000), pour le rapport PDF.
// Mêmes règles que l'application (obd-frontend/src/lib/tire.js) : à garder identiques.
//  « 205/55 R16 91V » : largeur 205 mm, série 55 (hauteur du flanc = 55 % de la largeur),
//  R = radial, jante 16 pouces, indice de charge 91 (615 kg), symbole de vitesse V (240 km/h).
//  Pneus en pouces (4x4) : « 31x10.50 R15 109Q » (diamètre 31″, largeur 10,5″, jante 15″).

const INCH = 25.4;
// Circonférence de roulement ≈ 3,05 × diamètre extérieur (ETRTO, pneus de tourisme)
const ROLLING_FACTOR = 3.05;

// Indice de charge → charge maxi par pneu (kg)
const LOAD_KG = [
  250, 257, 265, 272, 280, 290, 300, 307, 315, 325, 335, 345, 355, 365, 375, 387, 400, 412, 425, 437, // 60-79
  450, 462, 475, 487, 500, 515, 530, 545, 560, 580, 600, 615, 630, 650, 670, 690, 710, 730, 750, 775, // 80-99
  800, 825, 850, 875, 900, 925, 950, 975, 1000, 1030, 1060, 1090, 1120, 1150, 1180, 1215, 1250, 1285, // 100-117
  1320, 1360, 1400, 1450, 1500, 1550, 1600, 1650, 1700 // 118-126
];
function loadKg(index) {
  const i = Number(index) - 60;
  return i >= 0 && i < LOAD_KG.length ? LOAD_KG[i] : null;
}

// Symbole de vitesse → vitesse maxi du pneu (km/h)
const SPEED_KMH = { L: 120, M: 130, N: 140, P: 150, Q: 160, R: 170, S: 180, T: 190, U: 200, H: 210, V: 240, W: 270, Y: 300 };

const METRIC = /^(P|LT|T)?(\d{3})\/(\d{2})(ZR|R|D|B|-)?(\d{2}(?:\.5)?)(C)?(?:(\d{2,3})(?:\/(\d{2,3}))?(\(?)([A-Z])\)?)?(XL|RF|REINF)?$/;
const FLOTATION = /^(\d{2}(?:\.\d)?)X(\d{1,2}(?:\.\d{1,2})?)(R|-)?(\d{2}(?:\.5)?)(LT|C)?(?:(\d{2,3})([A-Z]))?$/;
const CONSTRUCTION = { R: 'radiale', ZR: 'radiale, haute vitesse', D: 'diagonale', B: 'diagonale ceinturée', '-': 'diagonale' };

// Référence → { ref, dimensions en mm, rayon de roulement, indices, parts } ; null si illisible.
// parts : morceaux de la référence et leur signification (lecture du flanc dans le rapport).
function parseTire(text) {
  const raw = String(text || '').toUpperCase().replace(/,/g, '.').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const t = raw.replace(/ /g, '');
  let widthMm, aspect, rimIn, li = null, li2 = null, ss = '', over = false, construction = 'R', ref, flotation = false;
  let parts = [];

  let m = t.match(METRIC);
  if (m) {
    const [, prefix = '', w, a, constr = '', rim, comm = '', l1, l2, paren, sym, xl = ''] = m;
    widthMm = Number(w);
    aspect = Number(a);
    rimIn = Number(rim);
    construction = constr || 'R';
    li = l1 ? Number(l1) : null;
    li2 = l2 ? Number(l2) : null;
    ss = sym || '';
    over = Boolean(paren) || (construction === 'ZR' && !ss);
    if (widthMm < 115 || widthMm > 405 || aspect < 20 || aspect > 95) return null;
    const size = construction === '-' ? `${widthMm}/${aspect}-${rim}` : `${widthMm}/${aspect} ${construction}${rim}`;
    const service = li ? ` ${li}${li2 ? `/${li2}` : ''}${ss ? (paren ? `(${ss})` : ss) : ''}` : '';
    ref = `${prefix}${size}${comm}${service}${xl ? ` ${xl}` : ''}`;
    parts = [
      prefix && { code: prefix, label: prefix === 'P' ? 'Pneu tourisme (norme américaine)' : prefix === 'LT' ? 'Pneu camionnette (light truck)' : 'Roue de secours temporaire' },
      { code: w, label: 'Largeur de la bande de roulement (mm)' },
      { code: a, label: 'Série : hauteur du flanc en % de la largeur' },
      { code: construction, label: `Structure ${CONSTRUCTION[construction] || 'radiale'}` },
      { code: rim, label: 'Diamètre de la jante (pouces)' },
      comm && { code: comm, label: 'Pneu utilitaire (renforcé)' },
      li && { code: `${li}${li2 ? `/${li2}` : ''}`, label: `Indice de charge${loadKg(li) ? ` : ${loadKg(li)} kg par pneu` : ''}${li2 ? ' (montage simple / jumelé)' : ''}` },
      ss && { code: paren ? `(${ss})` : ss, label: `Symbole de vitesse : ${paren ? 'plus de ' : ''}${SPEED_KMH[ss] || '?'} km/h` },
      xl && { code: xl, label: 'Pneu renforcé (charge supérieure)' }
    ].filter(Boolean);
  } else if ((m = t.match(FLOTATION))) {
    const [, d, w, constr = 'R', rim, lt = '', l1, sym] = m;
    const dIn = Number(d), wIn = Number(w);
    rimIn = Number(rim);
    if (dIn < 22 || dIn > 46 || wIn < 6 || wIn > 18 || dIn <= rimIn) return null;
    flotation = true;
    widthMm = wIn * INCH;
    aspect = ((dIn - rimIn) / 2 / wIn) * 100;
    construction = constr;
    li = l1 ? Number(l1) : null;
    ss = sym || '';
    ref = `${d}x${w} ${constr === '-' ? '-' : constr}${rim}${lt}${li ? ` ${li}${ss}` : ''}`;
    parts = [
      { code: d, label: 'Diamètre extérieur (pouces)' },
      { code: w, label: 'Largeur (pouces)' },
      { code: constr, label: `Structure ${CONSTRUCTION[constr] || 'radiale'}` },
      { code: rim, label: 'Diamètre de la jante (pouces)' },
      lt && { code: lt, label: 'Pneu camionnette / utilitaire' },
      li && { code: String(li), label: `Indice de charge${loadKg(li) ? ` : ${loadKg(li)} kg par pneu` : ''}` },
      ss && { code: ss, label: `Symbole de vitesse : ${SPEED_KMH[ss] || '?'} km/h` }
    ].filter(Boolean);
  } else {
    return null;
  }
  if (rimIn < 10 || rimIn > 26) return null;

  const sidewallMm = (widthMm * aspect) / 100;
  const rimMm = rimIn * INCH;
  const diameterMm = rimMm + 2 * sidewallMm;
  const circumferenceMm = ROLLING_FACTOR * diameterMm;
  const rollingRadiusMm = circumferenceMm / (2 * Math.PI);
  return {
    ref,
    flotation,
    widthMm,
    aspect,
    sidewallMm,
    rimIn,
    rimMm,
    diameterMm,
    radiusMm: diameterMm / 2,          // rayon libre (pneu gonflé, sans charge)
    rollingRadiusMm,                   // rayon de roulement (dynamique), sert aux vitesses
    circumferenceMm,                   // distance parcourue en un tour de roue
    revPerKm: 1e6 / circumferenceMm,
    construction: CONSTRUCTION[construction] || 'radiale',
    loadIndex: li,
    loadKg: loadKg(li),
    speedSymbol: ss,
    speedKmh: SPEED_KMH[ss] || (construction === 'ZR' ? 240 : null),
    speedOver: over,                   // « (Y) » ou ZR sans symbole : au-delà de cette vitesse
    parts
  };
}

module.exports = { parseTire, loadKg, ROLLING_FACTOR };
