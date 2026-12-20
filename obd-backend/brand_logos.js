// ═══════════════════════════════════════════════════════════════════════════════
//  brand_logos.js — Logo du constructeur d'après la marque identifiée (rapport PDF)
//
//  Les logos sont des PNG « logo_<marque>.png » (minuscules, « _ » entre les mots) :
//  obd-frontend/public/logos, copiés dans public/logos à la construction du site.
//  Même règle que obd-frontend/src/lib/brandLogo.js : à garder identiques.
// ═══════════════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');

const DIRS = [
  path.join(__dirname, 'public', 'logos'),                    // site construit (Render)
  path.join(__dirname, '..', 'obd-frontend', 'public', 'logos')   // dépôt complet, site pas encore construit
];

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
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // Citroën → Citroen, Škoda → Skoda
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

let cache = null;
function available() {
  if (cache) return cache;
  cache = new Map();
  for (const dir of DIRS) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      const m = f.match(/^logo_([a-z0-9_]+)\.png$/);
      if (m && !cache.has(m[1])) cache.set(m[1], path.join(dir, f));
    }
  }
  return cache;
}

// Clé du logo pour une marque (« Mercedes-Benz » → mercedes_benz), null si pas de logo.
// La marque peut être suivie d'autres mots (« Ford Motor Company », « BMW Moto ») ; jamais
// de correspondance au milieu d'un mot (« Ram » ne prend pas « Rambler »).
function logoKey(make) {
  const s = slug(make);
  if (!s) return null;
  const keys = available();
  const direct = ALIASES[s] || s;
  if (keys.has(direct)) return direct;
  const words = s.split('_');
  for (let n = words.length - 1; n >= 1; n -= 1) {
    const head = words.slice(0, n).join('_');
    const k = ALIASES[head] || head;
    if (keys.has(k)) return k;
  }
  return null;
}

function logoPath(make) {
  const k = logoKey(make);
  return k ? available().get(k) : null;
}

module.exports = { logoKey, logoPath, slug };
