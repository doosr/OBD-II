'use strict';

// ═══════════════════════════════════════════════════════════════
//  dtc_clear.js — Effacement des codes défaut dans la voiture
//
//  Deux façons d'effacer, toutes deux faites par le boîtier, dans la voiture :
//   - tout (mode 04, OBD) : tous les codes moteur / émissions de tous les calculateurs OBD ;
//   - ciblé (UDS 14, CAN) : un code précis, ou tous les codes d'un seul calculateur.
//  Beaucoup de calculateurs refusent d'effacer un code seul (NRC 31) : il faut alors effacer
//  tous ses codes. Le site n'affiche « effacé » qu'après la réponse du boîtier, qui relit
//  ensuite les défauts : un code effacé qui revient = panne toujours présente.
//
//  Commande au boîtier : CLEAR_DTC, payload {"t":[["760", dtc, "768"], …]} (adresse de requête hex,
//  dtc = code + sous-code sur 3 octets, 16777215 = tous ses codes, adresse de réponse si elle
//  n'est pas requête + 8 : VW 713 → 77D…) ; sans payload = mode 04.
//  Réponse du boîtier : "clr_seq" (+1 par effacement), "clr_msg", "clr": [[adresse, dtc, résultat, nrc]…]
//  avec adresse "0" = effacement complet (mode 04) ; résultat 1 effacé, 0 refusé, -1 pas de
//  réponse, -2 impossible (ligne K, adaptateur sans filtre).
// ═══════════════════════════════════════════════════════════════

const ALL = 0xFFFFFF;
const MAX_TARGETS = 40;

const NRC_TEXT = {
  0x10: 'refus du calculateur',
  0x11: 'effacement non pris en charge par ce calculateur',
  0x12: 'type d’effacement non pris en charge',
  0x13: 'demande mal formée',
  0x22: 'conditions non remplies : contact mis, moteur à l’arrêt',
  0x31: 'ce calculateur n’efface pas un code seul : effacer tous ses codes',
  0x33: 'accès sécurisé refusé',
  0x72: 'échec de l’écriture dans la mémoire du calculateur',
  0x7F: 'effacement impossible dans cette session du calculateur'
};

const hex = (n, w = 2) => Number(n).toString(16).toUpperCase().padStart(w, '0');

// "C0040" + sous-code 0x1C → nombre UDS sur 3 octets (0x40 40 1C)
function dtcToNumber(code, ftb = 0) {
  const c = String(code || '').toUpperCase();
  if (!/^[PCBU][0-3][0-9A-F]{3}$/.test(c)) return null;
  const a = ('PCBU'.indexOf(c[0]) << 6) | (parseInt(c[1], 16) << 4) | parseInt(c[2], 16);
  const b = parseInt(c.slice(3), 16);
  return ((a << 16) | (b << 8) | (ftb & 0xFF)) >>> 0;
}

function dtcFromNumber(n) {
  const a = (n >> 16) & 0xFF;
  const b = (n >> 8) & 0xFF;
  return { code: `${'PCBU'[(a >> 6) & 3]}${((a >> 4) & 3)}${hex(a & 0x0F, 1)}${hex(b)}`, ftb: n & 0xFF };
}

// Sous-code : nombre (modules) ou texte hexadécimal "1C" (liste des défauts du boîtier)
function parseFtb(x) {
  if (Number.isInteger(x)) return x & 0xFF;
  const s = String(x || '').trim();
  return /^[0-9A-F]{1,2}$/i.test(s) ? parseInt(s, 16) : 0;
}

// Calculateur qui a répondu ("7E8", "768", "18DAF110" ; "10" en ligne K) → adresse de requête
function requestAddrFromEcu(ecu) {
  const e = String(ecu || '').toUpperCase().trim();
  if (/^[0-7][0-9A-F]{2}$/.test(e) && parseInt(e, 16) >= 8) return hex(parseInt(e, 16) - 8, 3);
  if (/^18DAF1[0-9A-F]{2}$/.test(e)) return `18DA${e.slice(6)}F1`;
  return null;   // ligne K / J1850 : pas d'effacement ciblé, seulement le mode 04
}

function validAddr(a) {
  const s = String(a || '').toUpperCase().trim();
  return /^[0-7][0-9A-F]{2}$/.test(s) || /^18DA[0-9A-F]{2}F1$/.test(s) ? s : null;
}

// Éléments choisis sur le site → cibles pour le boîtier.
// item : { addr: "760" } (adresse de requête, modules) ou { ecu: "7E8" } (liste des défauts),
//        + { code: "C0040", ftb: 28 | "1C" } pour un code précis, ou { all: true } pour tout le calculateur.
function buildTargets(items) {
  const targets = [];
  const rejected = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, MAX_TARGETS * 2)) {
    const label = it?.code ? String(it.code).toUpperCase() : `calculateur ${it?.name || it?.addr || it?.ecu || ''}`.trim();
    const tx = validAddr(it?.addr) || requestAddrFromEcu(it?.ecu);
    if (!tx) {
      rejected.push({ label, reason: 'voiture en ligne K (ou calculateur inconnu) : seul l’effacement complet (mode 04) est possible' });
      continue;
    }
    let dtc = ALL;
    let code = '';
    let ftb = 0;
    if (!it.all && it.code) {
      ftb = parseFtb(it.ftb);
      dtc = dtcToNumber(it.code, ftb);
      code = String(it.code).toUpperCase();
      if (dtc === null) {
        rejected.push({ label, reason: 'code défaut invalide' });
        continue;
      }
    }
    const rxRaw = String(it?.rx || '').toUpperCase().trim();
    const rx = /^[0-7][0-9A-F]{2}$/.test(rxRaw) && tx.length === 3 && rxRaw !== tx ? rxRaw : '';
    targets.push({ tx, rx, dtc, all: dtc === ALL, code, ftb, name: String(it?.name || '').slice(0, 30) });
  }
  // Doublons retirés ; « tout le calculateur » remplace ses codes un par un
  const allTx = new Set(targets.filter((t) => t.all).map((t) => t.tx));
  const seen = new Set();
  const out = targets.filter((t) => {
    if (!t.all && allTx.has(t.tx)) return false;
    const k = `${t.tx}:${t.dtc}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, MAX_TARGETS);
  return { targets: out, rejected };
}

function payloadFor(targets) {
  return { t: targets.map((t) => (t.rx ? [t.tx, t.dtc, t.rx] : [t.tx, t.dtc])) };
}

function resultText(res, nrc, full) {
  if (res === 1) return full ? 'Codes effacés dans la voiture' : 'Effacé dans la voiture';
  if (res === 0) return NRC_TEXT[nrc] ? `Refusé : ${NRC_TEXT[nrc]}` : `Refusé par le calculateur (code NRC 0x${hex(nrc)})`;
  if (res === -2) return 'Impossible : voiture en ligne K ou adaptateur sans filtre — utiliser « Tout effacer » (mode 04)';
  return 'Pas de réponse du calculateur';
}

// "clr" du boîtier → résultats lisibles
function decodeResults(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TARGETS).map((r) => {
    if (!Array.isArray(r)) return null;
    const txRaw = String(r[0] || '').toUpperCase();
    const full = txRaw === '0' || txRaw === '';
    const n = Number.isInteger(r[1]) ? r[1] >>> 0 : ALL;
    const res = Number.isInteger(r[2]) ? r[2] : -1;
    const nrc = Number.isInteger(r[3]) ? r[3] & 0xFF : 0;
    const all = full || n === ALL;
    const d = all ? { code: '', ftb: 0 } : dtcFromNumber(n);
    return {
      addr: full ? '*' : (txRaw.length <= 3 ? txRaw.padStart(3, '0') : txRaw),
      all,
      full,
      code: d.code,
      ftb: d.ftb,
      label: full ? 'Tous les codes moteur (mode 04)' : all ? 'Tous les codes du calculateur' : (d.ftb ? `${d.code}-${hex(d.ftb)}` : d.code),
      res,
      ok: res === 1,
      nrc,
      needsAll: res === 0 && nrc === 0x31 && !all,   // proposer « effacer tous ses codes »
      text: resultText(res, nrc, full)
    };
  }).filter(Boolean);
}

module.exports = { ALL, buildTargets, payloadFor, decodeResults, requestAddrFromEcu, dtcToNumber, dtcFromNumber, resultText };
