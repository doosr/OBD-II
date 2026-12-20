'use strict';

// ═══════════════════════════════════════════════════════════════
//  pedals.js — Contacteurs de frein et d'embrayage
//
//  Aucun PID OBD standard ne donne l'état des pédales : lecture constructeur réglée sur le site,
//  par voiture (VIN, sinon marque + modèle), envoyée au boîtier dans SET_VEHICLE (« bsig »,
//  « csig ») comme celle du levier de boîte. Le boîtier renvoie la réponse brute (« brk »,
//  « clu ») ; l'octet et le masque restent ici et décident « appuyé / relâché ».
//
//  Adresse inconnue (Opel…) : recherche par comparaison. Le boîtier lit une plage d'identifiants
//  d'un calculateur (commande SCAN_IDS), une fois pédale relâchée, une fois pédale enfoncée, et
//  si possible une troisième fois relâchée : l'octet qui suit la pédale est le contacteur, celui
//  qui bouge sans revenir est une autre mesure (compteur, température, tension…).
//
//  Lecture seule : services 1A, 21, 22. Rien de tout cela n'est envoyé à Warsha.
// ═══════════════════════════════════════════════════════════════

const moduleTables = require('./module_tables');

const PEDALS = {
  brake: { label: 'Frein', box: 'bsig' },
  clutch: { label: 'Embrayage', box: 'csig' }
};
const PASSES = {
  off: 'pédale relâchée',
  on: 'pédale enfoncée',
  off2: 'pédale relâchée (vérification)'
};
const SERVICES = {
  '22': { label: '22 — identifiant sur 2 octets (UDS, GMLAN)', width: 4, top: 0x10000 },
  '1A': { label: '1A — identifiant sur 1 octet (GMLAN, KWP2000)', width: 2, top: 0x100 },
  '21': { label: '21 — bloc local sur 1 octet (KWP2000)', width: 2, top: 0x100 }
};
const MAX_SCAN_IDS = 256;     // identifiants par passe (le boîtier n'en lit pas plus)
const MAX_RANGES = 20;        // plages gardées par voiture
const MAX_BYTE = 39;          // le boîtier garde 40 octets de réponse

// Plages proposées pour l'Opel (GMLAN) : aucune adresse publiée, ce sont les familles d'identifiants
// les plus courantes des calculateurs moteur GM, à essayer l'une après l'autre.
const SUGGESTED = {
  gm: [
    { svc: '22', from: '1100', n: 256 },
    { svc: '22', from: '1200', n: 256 },
    { svc: '22', from: '1900', n: 256 },
    { svc: '22', from: '2000', n: 256 },
    { svc: '1A', from: '00', n: 256 }
  ],
  default: [
    { svc: '22', from: 'F400', n: 256 },
    { svc: '21', from: '00', n: 256 },
    { svc: '1A', from: '00', n: 256 }
  ]
};

const TX_11 = /^[0-7][0-9A-F]{2}$/;
const TX_29 = /^18DA[0-9A-F]{2}F1$/;

function hexOf(n, width) {
  return n.toString(16).toUpperCase().padStart(width, '0');
}

function intIn(v, min, max) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  throw err;
}

// ─── Réglage d'une pédale ─────────────────────────────────────────────────────

// Réglage saisi sur le site → { tx, rx, req, byte, mask, on } (lève une erreur lisible)
function cleanSignal(input = {}) {
  const tx = String(input.tx || '').toUpperCase().trim();
  const rx = String(input.rx || '').toUpperCase().trim();
  const req = String(input.req || '').toUpperCase().replace(/\s+/g, '');
  if (!TX_11.test(tx) && !TX_29.test(tx)) fail('Adresse de requête invalide : 3 chiffres hexadécimaux (7E0) ou 18DAxxF1');
  if (rx && (!TX_11.test(rx) || !TX_11.test(tx))) fail('Adresse de réponse invalide : 3 chiffres hexadécimaux (7E8), CAN 11 bits seulement');
  if (!/^(1A|21|22)(?:[0-9A-F]{2}){1,7}$/.test(req)) fail('Requête invalide : service 1A, 21 ou 22 suivi de l’identifiant (ex. 221940)');
  const byte = intIn(input.byte, 0, MAX_BYTE);
  const mask = intIn(input.mask, 1, 255);
  const on = intIn(input.on, 0, 255);
  if (byte === null) fail(`Octet invalide : 0 à ${MAX_BYTE} (0 = premier octet après l’identifiant)`);
  if (mask === null) fail('Masque invalide : 1 à 255 (bit ou bits qui changent)');
  if (on === null || (on & mask) !== on) fail('Valeur « appuyé » invalide : comprise dans le masque');
  return { tx, rx: rx && rx !== hexOf(parseInt(tx, 16) + 8, 3) ? rx : '', req, byte, mask, on };
}

// Lecture envoyée au boîtier : « 7E0:221940:00:01:01 » (adresse, requête, puis octet, masque et
// valeur « appuyé », que le boîtier garde en mémoire permanente sans les utiliser), '' = aucune
function boxSig(sig) {
  if (!sig) return '';
  return `${sig.tx}${sig.rx ? `/${sig.rx}` : ''}:${sig.req}:${hexOf(sig.byte, 2)}:${hexOf(sig.mask, 2)}:${hexOf(sig.on, 2)}`;
}

// Réglage annoncé par le boîtier → { tx, rx, req, byte, mask, on }, null si absent ou illisible
function fromBoxSig(text) {
  const m = /^([0-9A-F]{3}|18DA[0-9A-F]{2}F1)(?:\/([0-9A-F]{3}))?:([0-9A-F]{4,16}):([0-9A-F]{2}):([0-9A-F]{2}):([0-9A-F]{2})$/.exec(String(text || '').toUpperCase());
  if (!m) return null;
  try {
    return cleanSignal({ tx: m[1], rx: m[2] || '', req: m[3], byte: parseInt(m[4], 16), mask: parseInt(m[5], 16), on: parseInt(m[6], 16) });
  } catch (e) {
    return null;
  }
}

// Site redémarré (données effacées sur Render) : réglages repris du boîtier, s'ils sont ceux de
// cette voiture (même VIN) et si le site n'en a aucun pour elle. true si repris.
function adoptFromBox(store, vehicle, p = {}) {
  const vin = String(vehicle?.vin || '').toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || String(p.psig_vin || '').toUpperCase() !== vin) return false;
  const have = signalsFor(store, vehicle);
  if (have.brake || have.clutch) return false;
  const brake = fromBoxSig(p.bsig);
  const clutch = fromBoxSig(p.csig);
  if (!brake && !clutch) return false;
  if (brake) setSignal(store, vehicle, 'brake', brake);
  if (clutch) setSignal(store, vehicle, 'clutch', clutch);
  return true;
}

function allSignals(store) {
  if (!store.pedalSignals || typeof store.pedalSignals !== 'object' || Array.isArray(store.pedalSignals)) store.pedalSignals = {};
  return store.pedalSignals;
}

function signalsFor(store, vehicle) {
  const slot = allSignals(store)[moduleTables.vehicleKey(vehicle)] || {};
  return { brake: slot.brake || null, clutch: slot.clutch || null, updatedAt: slot.updatedAt || null };
}

// Réglage d'une pédale (null = plus de lecture)
function setSignal(store, vehicle, pedal, input) {
  if (!PEDALS[pedal]) fail('Pédale inconnue (brake ou clutch)');
  const sig = input ? cleanSignal(input) : null;
  const all = allSignals(store);
  const key = moduleTables.vehicleKey(vehicle);
  const slot = { ...(all[key] || {}) };
  if (sig) slot[pedal] = { ...sig, updatedAt: new Date().toISOString() };
  else delete slot[pedal];
  if (!slot.brake && !slot.clutch) delete all[key];
  else all[key] = { ...slot, updatedAt: new Date().toISOString() };
  return signalsFor(store, vehicle);
}

// Champs de SET_VEHICLE : { bsig, csig }
function boxSignals(store, vehicle) {
  const s = signalsFor(store, vehicle);
  return { bsig: boxSig(s.brake), csig: boxSig(s.clutch) };
}

// ─── État lu ──────────────────────────────────────────────────────────────────

// state : none (pas de réglage) | firmware (boîtier sans cette lecture) | pending (réglage pas encore
// reçu par le boîtier) | waiting (pas encore lu) | refused | no_answer | impossible | short (réponse
// trop courte pour l'octet réglé) | read (pressed vrai / faux)
function decode(sig, frame, pedal) {
  if (!sig) return { state: 'none' };
  const f = frame || {};
  const boxKey = PEDALS[pedal].box;
  const base = { sig: boxSig(sig), byte: sig.byte, mask: sig.mask, on: sig.on };
  if (f[boxKey] == null) return { ...base, state: 'firmware' };
  if (f[boxKey] !== base.sig) return { ...base, state: 'pending' };
  const st = pedal === 'brake' ? f.brk_st : f.clu_st;
  const raw = (pedal === 'brake' ? f.brk_raw : f.clu_raw) || '';
  if (!st) return { ...base, state: 'waiting' };
  if (st !== 1) return { ...base, state: st === 2 ? 'refused' : st === 3 ? 'no_answer' : 'impossible' };
  if (raw.length < (sig.byte + 1) * 2) return { ...base, state: 'short', raw };
  const value = parseInt(raw.slice(sig.byte * 2, sig.byte * 2 + 2), 16);
  return { ...base, state: 'read', raw, value, pressed: (value & sig.mask) === sig.on };
}

function liveState(store, vehicle, frame) {
  const s = signalsFor(store, vehicle);
  return { brake: decode(s.brake, frame, 'brake'), clutch: decode(s.clutch, frame, 'clutch') };
}

// Valeurs courtes pour le flux (jumeau, courbes) : true appuyé, false relâché, null inconnu
function pressedOf(live) {
  const v = (p) => (p && p.state === 'read' ? p.pressed : null);
  return { brake: v(live?.brake), clutch: v(live?.clutch) };
}

// ─── Recherche d'adresse ──────────────────────────────────────────────────────

// Demande du site → payload de SCAN_IDS et clé de la plage (« 7E0/7E8:22:1900:256 », comme le boîtier)
function cleanScan(input = {}) {
  const tx = String(input.tx || '').toUpperCase().trim();
  const rx = String(input.rx || '').toUpperCase().trim();
  const svc = String(input.svc || '').toUpperCase().trim();
  const def = SERVICES[svc];
  if (!TX_11.test(tx) && !TX_29.test(tx)) fail('Adresse de requête invalide : 3 chiffres hexadécimaux (7E0) ou 18DAxxF1');
  if (rx && (!TX_11.test(rx) || !TX_11.test(tx))) fail('Adresse de réponse invalide : 3 chiffres hexadécimaux (7E8), CAN 11 bits seulement');
  if (!def) fail('Service invalide : 22, 1A ou 21 (lecture seule)');
  const fromTxt = String(input.from ?? '').toUpperCase().trim();
  if (!/^[0-9A-F]{1,4}$/.test(fromTxt)) fail('Début de plage invalide (hexadécimal)');
  const from = parseInt(fromTxt, 16);
  const n = intIn(input.n, 1, MAX_SCAN_IDS);
  if (n === null) fail(`Nombre d’identifiants invalide : 1 à ${MAX_SCAN_IDS}`);
  if (from + n > def.top) fail(`Plage hors limites pour le service ${svc} (fin ${hexOf(def.top - 1, def.width)})`);
  const tag = PASSES[input.tag] ? input.tag : null;
  if (!tag) fail('Passe invalide : off (relâchée), on (enfoncée) ou off2 (vérification)');
  const cleanRx = rx && rx !== hexOf(parseInt(tx, 16) + 8, 3) ? rx : '';
  const key = `${tx}${cleanRx ? `/${cleanRx}` : ''}:${svc}:${hexOf(from, def.width)}:${n}`;
  return { key, tag, payload: { tx, rx: cleanRx, svc, from: hexOf(from, def.width), n, tag } };
}

function allScans(store) {
  if (!store.pedalScans || typeof store.pedalScans !== 'object' || Array.isArray(store.pedalScans)) store.pedalScans = {};
  return store.pedalScans;
}

// « 1900=0A01,1905=FF » → { '1900': '0A01', '1905': 'FF' }
function parseResults(text) {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const m = /^([0-9A-F]{2,4})=([0-9A-F]*)$/i.exec(part.trim());
    if (m) out[m[1].toUpperCase()] = m[2].toUpperCase();
  }
  return out;
}

// Passe terminée reçue du boîtier. Renvoie la passe enregistrée, ou null (déjà enregistrée,
// étiquette inconnue, résultat expiré sur le boîtier).
function recordScan(store, vehicle, frame) {
  const key = String(frame.ids_req || '');
  const tag = frame.ids_tag;
  if (!key || !PASSES[tag]) return null;
  if (frame.ids == null && !frame.ids_err) return null;   // résultat effacé du boîtier (plus de 60 s)
  const scans = allScans(store);
  const vkey = moduleTables.vehicleKey(vehicle);
  const ranges = { ...(scans[vkey] || {}) };
  const results = parseResults(frame.ids);
  const prev = ranges[key]?.[tag];
  if (prev && prev.seq === frame.ids_seq && JSON.stringify(prev.results) === JSON.stringify(results) && prev.err === frame.ids_err) return null;
  const pass = {
    seq: frame.ids_seq,
    at: frame.isoTime || new Date().toISOString(),
    results,
    err: frame.ids_err || '',
    ok: frame.ids_ok ?? 0,
    refused: frame.ids_ref ?? 0,
    none: frame.ids_none ?? 0,
    done: frame.ids_done ?? 0,
    n: frame.ids_n ?? 0,
    more: Boolean(frame.ids_more),
    engine: frame.engine_running === true
  };
  // Nouvelle passe « relâchée » : les autres passes de cette plage ne lui correspondent plus
  const entry = tag === 'off' ? { off: pass } : { ...(ranges[key] || {}), [tag]: pass };
  entry.updatedAt = pass.at;
  delete ranges[key];
  ranges[key] = entry;
  const keys = Object.keys(ranges);
  if (keys.length > MAX_RANGES) keys.slice(0, keys.length - MAX_RANGES).forEach((k) => delete ranges[k]);
  scans[vkey] = ranges;
  return pass;
}

function clearScans(store, vehicle, key) {
  const scans = allScans(store);
  const vkey = moduleTables.vehicleKey(vehicle);
  if (!key) delete scans[vkey];
  else if (scans[vkey]) {
    delete scans[vkey][key];
    if (!Object.keys(scans[vkey]).length) delete scans[vkey];
  }
}

function bitCount(n) {
  let c = 0;
  for (let v = n; v; v >>= 1) c += v & 1;
  return c;
}

function bytesOf(hex) {
  const out = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

// Octets qui changent entre la passe relâchée et la passe enfoncée. Avec la vérification (off2) :
// confirmed = l'octet revient à sa valeur relâchée, noise = il bouge encore (autre mesure).
// Les plus probables d'abord : confirmés, un seul bit changé, peu d'octets changés dans la réponse.
function compare(entry) {
  const off = entry?.off?.results;
  const on = entry?.on?.results;
  if (!off || !on) return [];
  const off2 = entry.off2?.results || null;
  const rows = [];
  for (const id of new Set([...Object.keys(off), ...Object.keys(on)])) {
    if (!(id in off) || !(id in on)) {
      rows.push({ id, kind: id in on ? 'only_on' : 'only_off', off: off[id] ?? null, on: on[id] ?? null, bytes: [] });
      continue;
    }
    if (off[id] === on[id]) continue;
    const a = bytesOf(off[id]);
    const b = bytesOf(on[id]);
    const c = off2 && id in off2 ? bytesOf(off2[id]) : null;
    const bytes = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === b[i] || a[i] === undefined || b[i] === undefined) continue;
      const xor = a[i] ^ b[i];
      const check = c && c[i] !== undefined ? (c[i] === a[i] ? 'confirmed' : 'noise') : null;
      bytes.push({
        i,
        off: a[i],
        on: b[i],
        off2: c && c[i] !== undefined ? c[i] : null,
        bits: bitCount(xor),
        mask: xor,
        value: b[i] & xor,
        check
      });
    }
    if (bytes.length) rows.push({ id, kind: 'changed', off: off[id], on: on[id], off2: off2?.[id] ?? null, bytes });
  }
  const score = (r) => {
    if (r.kind !== 'changed') return 100;
    const best = Math.min(...r.bytes.map((x) => (x.check === 'noise' ? 50 : 0) + (x.check === 'confirmed' ? -20 : 0) + (x.bits === 1 ? 0 : 5)));
    return best + r.bytes.length;
  };
  return rows.sort((x, y) => score(x) - score(y) || x.id.localeCompare(y.id));
}

// Clé de plage → { tx, rx, svc, from, n, req(id) } : requête complète d'un identifiant de la plage
function parseKey(key) {
  const m = /^([0-9A-F]{3}|18DA[0-9A-F]{2}F1)(?:\/([0-9A-F]{3}))?:(1A|21|22):([0-9A-F]{2,4}):(\d+)$/.exec(String(key || ''));
  if (!m) return null;
  return { tx: m[1], rx: m[2] || '', svc: m[3], from: m[4], n: Number(m[5]) };
}

function scansView(store, vehicle) {
  const ranges = allScans(store)[moduleTables.vehicleKey(vehicle)] || {};
  const passView = (p) => (p ? { at: p.at, ok: p.ok, refused: p.refused, none: p.none, done: p.done, n: p.n, more: p.more, err: p.err, engine: p.engine, answered: Object.keys(p.results || {}).length } : null);
  return Object.entries(ranges).reverse().map(([key, entry]) => ({
    key,
    ...parseKey(key),
    updatedAt: entry.updatedAt || null,
    passes: { off: passView(entry.off), on: passView(entry.on), off2: passView(entry.off2) },
    diff: compare(entry).slice(0, 60)
  }));
}

function suggestions(vehicle, store) {
  const table = moduleTables.tableFor(vehicle, store);
  return {
    brand: table.brand,
    modules: table.modules.map((m) => ({ id: m.id, name: m.name, addr: m.addr, rx: m.rx })),
    ranges: SUGGESTED[table.brand] || SUGGESTED.default
  };
}

module.exports = {
  PEDALS,
  PASSES,
  SERVICES,
  MAX_SCAN_IDS,
  cleanSignal,
  boxSig,
  fromBoxSig,
  adoptFromBox,
  signalsFor,
  setSignal,
  boxSignals,
  decode,
  liveState,
  pressedOf,
  cleanScan,
  parseResults,
  recordScan,
  clearScans,
  compare,
  scansView,
  suggestions
};
