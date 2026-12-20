// Logo du constructeur (public/logos/logo_<marque>.png), affiché quand la marque est identifiée.
// Même règle que obd-backend/brand_logos.js (rapport PDF) : à garder identiques.
const LOGOS = new Set([
  'abarth', 'acura', 'alfa_romeo', 'alpine', 'aston_martin', 'audi', 'bentley', 'bmw', 'buick', 'cadillac',
  'caterham', 'changan', 'chery', 'chevrolet', 'chrysler', 'citroen', 'cupra', 'dacia', 'daewoo', 'daihatsu',
  'datsun', 'dodge', 'ds', 'ferrari', 'fiat', 'fisker', 'ford', 'geely', 'genesis', 'gmc', 'great_wall', 'hafei',
  'haval', 'holden', 'honda', 'hummer', 'hyundai', 'infiniti', 'isuzu', 'iveco', 'jac', 'jaguar', 'jeep', 'kia',
  'ktm', 'lada', 'lamborghini', 'lancia', 'land_rover', 'lexus', 'lifan', 'ligier', 'lincoln', 'lotus', 'mahindra',
  'man', 'maserati', 'mazda', 'mclaren', 'mercedes_benz', 'mercury', 'mg', 'mini', 'mitsubishi', 'morgan', 'nissan',
  'opel', 'peugeot', 'pontiac', 'porsche', 'proton', 'ram', 'renault', 'rolls_royce', 'rover', 'saab', 'samsung',
  'saturn', 'scion', 'seat', 'skoda', 'smart', 'ssangyong', 'subaru', 'suzuki', 'tata', 'tesla', 'toyota',
  'vauxhall', 'volkswagen', 'volvo', 'zotye'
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
  bmw_mini: 'mini',
  gwm: 'great_wall',
  renault_samsung: 'samsung',
  ssang_yong: 'ssangyong',
  kgm: 'ssangyong',
  kg_mobility: 'ssangyong',
  ds_automobiles: 'ds',
  great_wall_motors: 'great_wall'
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
