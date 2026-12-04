'use strict';

// ═══════════════════════════════════════════════════════════════
//  mode06.js — Décodage des autotests OBD (mode 06, CAN, SAE J1979 / ISO 15031-5)
//
//  Le boîtier envoie les valeurs brutes : "m06": [[mid, tid, uas, valeur, min, max], …].
//  Ici : nom du moniteur, nom du test (tests normalisés), unité et échelle (UAS), et
//  résultat. Le résultat se calcule sur les valeurs brutes, il ne dépend pas de l'échelle.
//  UAS absent de la table : valeurs brutes, sans unité (jamais une unité inventée).
// ═══════════════════════════════════════════════════════════════

function monitorName(mid) {
  const bankSensor = (first) => {
    const n = mid - first;
    return `banc ${Math.floor(n / 4) + 1} sonde ${(n % 4) + 1}`;
  };
  if (mid >= 0x01 && mid <= 0x10) return `Sonde O2 ${bankSensor(0x01)}`;
  if (mid >= 0x21 && mid <= 0x24) return `Catalyseur banc ${mid - 0x20}`;
  if (mid >= 0x31 && mid <= 0x34) return `EGR banc ${mid - 0x30}`;
  if (mid >= 0x35 && mid <= 0x38) return `Distribution variable (VVT) banc ${mid - 0x34}`;
  if (mid === 0x39) return 'Fuite EVAP (bouchon ouvert / 0,150")';
  if (mid === 0x3A) return 'Fuite EVAP (0,090")';
  if (mid === 0x3B) return 'Fuite EVAP (0,040")';
  if (mid === 0x3C) return 'Fuite EVAP (0,020")';
  if (mid === 0x3D) return 'Débit de purge EVAP';
  if (mid >= 0x41 && mid <= 0x50) return `Chauffage sonde O2 ${bankSensor(0x41)}`;
  if (mid >= 0x61 && mid <= 0x64) return `Catalyseur chauffé banc ${mid - 0x60}`;
  if (mid >= 0x71 && mid <= 0x74) return `Air secondaire ${mid - 0x70}`;
  if (mid >= 0x81 && mid <= 0x84) return `Système carburant banc ${mid - 0x80}`;
  if (mid >= 0x85 && mid <= 0x86) return `Régulation de suralimentation banc ${mid - 0x84}`;
  if (mid >= 0x90 && mid <= 0x91) return `Piège à NOx banc ${mid - 0x8F}`;
  if (mid >= 0x98 && mid <= 0x99) return `Catalyseur NOx (SCR) banc ${mid - 0x97}`;
  if (mid === 0xA1) return 'Ratés d’allumage (général)';
  if (mid >= 0xA2 && mid <= 0xAD) return `Ratés d’allumage cylindre ${mid - 0xA1}`;
  if (mid >= 0xB0 && mid <= 0xB1) return `Filtre à particules banc ${mid - 0xAF}`;
  return `Moniteur ${hex(mid)}`;
}

// Tests normalisés (0x01-0x7F) ; 0x80 et plus : propres au constructeur
function testName(mid, tid) {
  if (mid >= 0xA2 && mid <= 0xAD) {
    if (tid === 0x0B) return 'Ratés (moyenne des 10 derniers cycles)';
    if (tid === 0x0C) return 'Ratés (dernier / cycle en cours)';
  }
  const o2 = {
    0x01: 'Tension seuil riche → pauvre',
    0x02: 'Tension seuil pauvre → riche',
    0x03: 'Tension basse (calcul du temps de bascule)',
    0x04: 'Tension haute (calcul du temps de bascule)',
    0x05: 'Temps de bascule riche → pauvre',
    0x06: 'Temps de bascule pauvre → riche',
    0x07: 'Tension minimale pendant le test',
    0x08: 'Tension maximale pendant le test',
    0x09: 'Temps entre deux transitions',
    0x0A: 'Période de la sonde'
  };
  if (mid >= 0x01 && mid <= 0x10 && o2[tid]) return o2[tid];
  return tid >= 0x80 ? `Test constructeur ${hex(tid)}` : `Test ${hex(tid)}`;
}

// UAS : [facteur, unité, décalage]. 0x01-0x7F non signés, 0x81-0xFE signés.
const UAS = {
  0x01: [1, ''], 0x02: [0.1, ''], 0x03: [0.01, ''], 0x04: [0.001, ''],
  0x05: [0.0000305, ''], 0x06: [0.000305, ''],
  0x07: [0.25, 'tr/min'], 0x08: [0.01, 'km/h'], 0x09: [1, 'km/h'],
  0x0A: [0.122, 'mV'], 0x0B: [0.001, 'V'], 0x0C: [0.01, 'V'],
  0x0D: [0.00390625, 'mA'], 0x0E: [0.001, 'A'], 0x0F: [0.01, 'A'],
  0x10: [1, 'ms'], 0x11: [100, 'ms'], 0x12: [1, 's'],
  0x13: [1, 'mΩ'], 0x14: [1, 'Ω'], 0x15: [1, 'kΩ'],
  0x16: [0.1, '°C', -40], 0x17: [0.01, 'kPa'], 0x18: [0.0117, 'kPa'], 0x19: [0.079, 'kPa'],
  0x1A: [1, 'kPa'], 0x1B: [10, 'kPa'], 0x1C: [0.01, '°'], 0x1D: [0.5, '°'],
  0x1E: [0.0000305, 'λ'], 0x1F: [0.05, 'AFR'], 0x20: [0.0039062, ''],
  0x21: [1, 'mHz'], 0x22: [1, 'Hz'], 0x23: [1, 'kHz'], 0x24: [1, 'coups'], 0x25: [1, 'km'],
  0x26: [0.1, 'mV/ms'], 0x27: [0.01, 'g/s'], 0x28: [1, 'g/s'], 0x29: [0.25, 'Pa/s'],
  0x2A: [0.001, 'kg/h'], 0x2B: [1, 'commutations'], 0x2C: [0.01, 'g/cyl'],
  0x2D: [0.01, 'mg/course'], 0x2F: [0.01, '%'], 0x30: [0.001526, '%'], 0x31: [0.001, 'L'],
  0x81: [1, ''], 0x82: [0.1, ''], 0x83: [0.01, ''], 0x84: [0.001, ''],
  0x85: [0.0000305, ''], 0x86: [0.000305, ''],
  0x8A: [0.122, 'mV'], 0x8B: [0.001, 'V'], 0x8C: [0.01, 'V'],
  0x8D: [0.00390625, 'mA'], 0x8E: [0.001, 'A'], 0x90: [1, 'ms'], 0x96: [0.1, '°C'],
  0x9C: [0.01, '°'], 0x9D: [0.5, '°'], 0xA8: [1, 'g/s'], 0xA9: [0.25, 'Pa/s'],
  0xAF: [0.01, '%'], 0xB0: [0.003052, '%'], 0xFC: [0.01, 'kPa'], 0xFD: [0.001, 'kPa'], 0xFE: [0.25, 'Pa']
};

function hex(n) {
  return '0x' + Number(n).toString(16).toUpperCase().padStart(2, '0');
}

function signed16(n) {
  return n >= 0x8000 ? n - 0x10000 : n;
}

function round(x) {
  return Math.round(x * 10000) / 10000;
}

// [[mid, tid, uas, val, min, max], …] → tests décodés ; entrées invalides ignorées
function decodeMode06(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw.slice(0, 64)) {
    if (!Array.isArray(r) || r.length < 6 || !r.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xFFFF)) continue;
    const [mid, tid, uas, rv, rmin, rmax] = r;
    const isSigned = uas >= 0x80;
    const v = isSigned ? signed16(rv) : rv;
    const lo = isSigned ? signed16(rmin) : rmin;
    const hi = isSigned ? signed16(rmax) : rmax;
    const scale = UAS[uas];
    const conv = (x) => (scale ? round(x * scale[0] + (scale[2] || 0)) : x);
    out.push({
      mid, tid, uas,
      monitor: monitorName(mid),
      test: testName(mid, tid),
      value: conv(v), min: conv(lo), max: conv(hi),
      unit: scale ? scale[1] : '',
      scaled: Boolean(scale),   // false : valeurs brutes, unité inconnue
      pass: v >= lo && v <= hi
    });
  }
  return out;
}

module.exports = { decodeMode06, monitorName };
