// Motorisations d'un modèle du catalogue (champ « engines » : familles séparées par « / »,
// ex. « 1.4-1.6 VTi-THP / 1.4-1.6 HDi »), avec le carburant de chacune, et proposition
// d'après le VIN : cylindrée décodée, diesel ou essence vu par le boîtier dans la voiture.

export const FUEL_LABELS = {
  gasoline: 'Essence',
  diesel: 'Diesel',
  hybrid: 'Hybride',
  electric: 'Électrique',
  lpg: 'GPL'
};

const CATALOG_FUEL = { Essence: 'gasoline', Diesel: 'diesel', Hybride: 'hybrid', 'Électrique': 'electric', GPL: 'lpg' };

// « Corsa-e » (minuscule) mais pas « Drive-E » (moteurs thermiques Volvo)
const RE_ELECTRIC = /(^|[\s/(])[eEëË]-[A-Za-z0-9]|-e\b(?![-'])|\b[Ee][Vv]\b|[ée]lectrique|[Ee]lectric|\b[Zz]\.?[Ee]\.?(?=\s|$)|\b[Kk][Ww][Hh]\b|\bBEV\b/;
const RE_HYBRID = /\bphev\b|\bhev\b|\bmhev\b|hybrid|hybride|\bgte\b|e-tech(?!\s*electric)|e-cvt|\bhsd\b/i;
const RE_LPG = /\bgpl\b|\blpg\b|eco-?g\b|bi-?fuel/i;
const RE_DIESEL = /\b(diesel|b?l?u?e?hdi|e-?hdi|d-?hdi|dci|tdi|cdti|crdi|tdci|d-?4d|i-?dtec|dtec|jtd|jtdm|multijet|cdi|sdi|tci|vcdi|xdi|ddis|dicor|bluetec|ecoblue|duratorq|mzr-cd|skyactiv-d|crdi|tdv6|tdv8|sd4|td4|td|d|tid|ddi|dti|dt|did|di-d)\b(?!['’])/i;

// Notations constructeur : BMW « 320d » / « 320i », Audi « S4 » / « RS6 », électriques « i4 », « e-tron »
const RE_DIESEL_CODE = /(^|[^\d.])\d{2,3}d\b/i;
// i3 / i4 / iX en minuscule : « I6 » est un 6 cylindres en ligne
const RE_ELECTRIC_CODE = /\b[eE][dD]rive\b|\bi[3-8X]\b|\biX\d?\b|e-tron|\bEQ[A-Z]\b/;
// Hybrides : Lexus « 300h », rechargeables BMW « 530e », Land Rover « P400e »
const RE_HYBRID_CODE = /\d{3}h\+?(?![a-z])|\d{2,3}e\b/i;
const RE_PETROL_CODE = /(^|[^\d.])\d{2,3}i\b|\br?s\d\b|\bm\d{1,3}i?\b|\bamg\b|\bv(8|10|12)\b|\bgti\b|\bt?fsi\b|\btsi\b|\bvtec\b|\bvti\b|\bthp\b|\bpuretech\b|\btce\b|\bmpi\b|\bt-?jet\b/i;

// Carburant d'une famille de moteurs ; null si on ne peut pas le dire
function fuelOf(text, modelFuels) {
  // Ordre : « E-Tech 145 » est hybride et « e-HDi » diesel, pas électriques
  if (RE_HYBRID.test(text)) return 'hybrid';
  if (RE_LPG.test(text)) return 'lpg';
  if (RE_DIESEL.test(text) || RE_DIESEL_CODE.test(text)) return 'diesel';
  if (RE_ELECTRIC.test(text) || RE_ELECTRIC_CODE.test(text)) return 'electric';
  if (RE_HYBRID_CODE.test(text)) return 'hybrid';
  const fuels = (modelFuels || []).map((f) => CATALOG_FUEL[f]).filter(Boolean);
  if (RE_PETROL_CODE.test(text) && (!fuels.length || fuels.includes('gasoline'))) return 'gasoline';
  if (fuels.length === 1) return fuels[0];
  // Le reste d'un modèle qui a de l'essence : moteur essence (« 1.2 PureTech », « 2.0 TSI »)
  if (fuels.includes('gasoline') && /\d[.,]\d/.test(text)) return 'gasoline';
  return null;
}

// Cylindrées citées (en litres) : « 1.0-1.4-1.6 GTI » → [1.0, 1.4, 1.6] ; « 1598 cc » → [1.6]
export function displacements(text) {
  const s = String(text || '');
  const out = [];
  for (const m of s.matchAll(/(?<![\d.])(\d)[.,](\d)(?![\d])/g)) out.push(Number(`${m[1]}.${m[2]}`));
  for (const m of s.matchAll(/(?<!\d)(\d{3,4})\s*(?:cc|cm3|cm³)/gi)) out.push(Math.round(Number(m[1]) / 100) / 10);
  return out.filter((v) => v >= 0.6 && v <= 8);
}

// Choix proposés pour un modèle du catalogue
export function engineOptions(model) {
  if (!model || typeof model.engines !== 'string') return [];
  return model.engines
    .split(/\s+\/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((label) => ({ label, fuel: fuelOf(label, model.fuels) }));
}

// Le modèle était-il vendu cette année-là ?
export function modelCoversYear(model, year) {
  const y = Number(year);
  if (!y || !model) return true;
  const start = Number(model.start) || 0;
  const end = Number(model.end) || 9999;
  return y >= start - 1 && y <= end + 1;   // ±1 an : année modèle du VIN
}

// Ce que le VIN et la voiture disent du moteur :
//   fuel : 'diesel' / 'spark' (allumage commandé : essence, hybride, GPL) d'après les moniteurs
//          OBD lus par le boîtier, sinon le carburant décodé avec le VIN
//   litres : cylindrées du moteur décodé avec le VIN (NHTSA, tables constructeur)
export function vinEngineHints(activeVehicle, liveData) {
  const vin = String(activeVehicle?.vin || '');
  if (vin.length !== 17) return null;
  let fuel = null;
  let fuelSource = '';
  if (liveData?.readiness_known && liveData.source !== 'simulator') {
    fuel = liveData.diesel ? 'diesel' : 'spark';
    fuelSource = 'lu dans la voiture';
  } else if (['diesel', 'electric', 'hybrid', 'lpg'].includes(activeVehicle?.fuel)) {
    fuel = activeVehicle.fuel;
    fuelSource = 'décodé avec le VIN';
  }
  const engineText = activeVehicle?.engine && activeVehicle.engine !== '—' ? activeVehicle.engine : '';
  return {
    year: /^\d{4}$/.test(String(activeVehicle?.year || '')) ? String(activeVehicle.year) : '',
    fuel,
    fuelSource,
    litres: displacements(engineText),
    engineText
  };
}

// Score d'une motorisation face au VIN (0 = rien ne la désigne, négatif = contredite)
export function engineScore(option, hints) {
  if (!hints) return 0;
  let score = 0;
  if (hints.fuel && option.fuel) {
    const spark = ['gasoline', 'hybrid', 'lpg'].includes(option.fuel);
    if (hints.fuel === 'spark') score += spark ? 2 : -5;
    else score += option.fuel === hints.fuel ? 3 : -5;
  }
  if (hints.litres.length) {
    const own = displacements(option.label);
    if (own.length) {
      const lo = Math.min(...own) - 0.05;
      const hi = Math.max(...own) + 0.05;
      score += hints.litres.some((l) => l >= lo && l <= hi) ? 4 : -2;
    }
  }
  if (hints.engineText && option.label.toLowerCase() === hints.engineText.toLowerCase()) score += 10;
  return score;
}
