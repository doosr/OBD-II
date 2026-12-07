// import_box_dtc.js — copie les descriptions de codes défaut du boîtier (en français) dans le serveur.
//
// Le 2026-12-07 le boîtier a perdu ses tables (DTC_DESCRIPTIONS 0, flash plein). Elles restent dans
// obd-firmware/src/dtc_lookup.cpp (codes génériques) et vehicle_dtc.cpp (P1xxx par constructeur) :
// ce script les lit et écrit obd-backend/box_dtc_fr.json, utilisé par catalog_service.resolveDtc.
//   node obd-backend/tools/import_box_dtc.js
const fs = require('fs');
const path = require('path');

const FW = path.join(__dirname, '..', '..', 'obd-firmware', 'src');
const OUT = path.join(__dirname, '..', 'box_dtc_fr.json');
const ENTRY = /\{\s*"([PCBU][0-9A-F]{4})"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*"(\w+)"\s*,\s*"(\w+)"\s*\}/g;

function entries(text) {
  const out = {};
  for (const m of text.matchAll(ENTRY)) out[m[1]] = { desc: m[2], severity: m[3], system: m[4] };
  return out;
}

const generic = entries(fs.readFileSync(path.join(FW, 'dtc_lookup.cpp'), 'utf8'));

// Tables constructeur : un bloc « static const MfrDtcRecord XXX_P1[] = { … }; » par groupe
const mfrText = fs.readFileSync(path.join(FW, 'vehicle_dtc.cpp'), 'utf8').replace(/\r\n/g, '\n');
const mfr = {};
for (const m of mfrText.matchAll(/static const MfrDtcRecord (\w+)_P1\[\]\s*=\s*\{([\s\S]*?)\n\};/g)) {
  mfr[m[1]] = entries(m[2]);
}

const count = (o) => Object.keys(o).length;
fs.writeFileSync(OUT, JSON.stringify({ source: 'obd-firmware dtc_lookup.cpp + vehicle_dtc.cpp', generic, mfr }, null, 1) + '\n');
console.log(`box_dtc_fr.json : ${count(generic)} codes génériques, ` +
  Object.entries(mfr).map(([k, v]) => `${k} ${count(v)}`).join(', '));
