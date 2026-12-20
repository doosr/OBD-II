// Logo du constructeur (public/logos/logo_<marque>.png), affiché quand la marque est identifiée.
// Même règle que obd-backend/brand_logos.js (rapport PDF) : à garder identiques.
const LOGOS = new Set([
  'acura', 'alfa_romeo', 'aston_martin', 'audi', 'bentley', 'bmw', 'buick', 'cadillac', 'chevrolet', 'chrysler',
  'citroen', 'dodge', 'ferrari', 'fiat', 'ford', 'genesis', 'gmc', 'honda', 'hyundai', 'infiniti', 'jaguar', 'jeep',
  'kia', 'lamborghini', 'land_rover', 'lexus', 'lincoln', 'maserati', 'mazda', 'mercedes_benz', 'mini', 'mitsubishi',
  'nissan', 'opel', 'peugeot', 'porsche', 'ram', 'renault', 'rolls_royce', 'seat', 'skoda', 'subaru', 'tesla',
  'toyota', 'volkswagen', 'volvo'
]);

// Autres écritures d'une même marque → nom du fichier
const ALIASES = {
  vw: 'volkswagen',
  volkswagen_vw: 'volkswagen',
  mercedes: 'mercedes_benz',
  mercedes_amg: 'mercedes_benz',
  daimler: 'mercedes_benz',
  alfa: 'alfa_romeo',
  rolls: 'rolls_royce',
  range_rover: 'land_rover',
  landrover: 'land_rover',
  chevy: 'chevrolet',
  ram_trucks: 'ram',
  mini_cooper: 'mini',
  bmw_mini: 'mini'
};

function slug(make) {
  return String(make || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// « Mercedes-Benz » → mercedes_benz ; « Ford Motor Company » → ford ; jamais au milieu d'un mot
export function brandLogoKey(make) {
  const s = slug(make);
  if (!s) return null;
  const direct = ALIASES[s] || s;
  if (LOGOS.has(direct)) return direct;
  const words = s.split('_');
  for (let n = words.length - 1; n >= 1; n -= 1) {
    const head = words.slice(0, n).join('_');
    const k = ALIASES[head] || head;
    if (LOGOS.has(k)) return k;
  }
  return null;
}

export function brandLogoUrl(make) {
  const k = brandLogoKey(make);
  return k ? `/logos/logo_${k}.png` : null;
}
