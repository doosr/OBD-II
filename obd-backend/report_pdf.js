// ═══════════════════════════════════════════════════════════════════════════════
//  report_pdf.js — Rapport expert du véhicule en PDF (A4)
//
//  Mise en page « rapport expert » : en-tête (bloc atelier, titre, logo du constructeur),
//  ligne Véhicule / Période, sections à bandeau (libellé | unité | valeur | objectif),
//  renvois (1) (2)…, légende des objectifs, puis le diagnostic atelier et les annexes
//  (graphique 3D + tableau croisé par page, liens internes « Graphique n / Tableau n »).
//
//  Polices standard Helvetica (jeu WinAnsi) : le texte passe par safe(), qui remplace
//  les caractères hors de ce jeu (→, ≥, ✓, emoji…).
// ═══════════════════════════════════════════════════════════════════════════════
const PDFDocument = require('pdfkit');
const brandLogos = require('./brand_logos');
const { BANDS } = require('./trip_stats');

const C = {
  brand: '#0e7490',
  brandDark: '#0b3a4a',
  sub: '#dde3ea',
  border: '#c5ced8',
  text: '#1f2933',
  muted: '#7b8794',
  faint: '#aab4bf',
  green: '#16a34a',
  orange: '#f59e0b',
  red: '#dc2626',
  grey: '#a3adb8',
  zone: '#c9f0cf',
  white: '#ffffff'
};
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const ML = 34;
const W = PAGE_W - 2 * ML;
const LIMIT = 762;                 // bas de la zone de contenu (pied de page en dessous)
const STRIP = 22;                  // bande verticale à gauche des sections
const COLS = { label: 278, unit: 82, value: 96, ind: 49 };   // + STRIP = W

// ─── Texte ────────────────────────────────────────────────────────────────────
const REPL = {
  '→': '->', '←': '<-', '⇒': '=>', '≥': '>=', '≤': '<=', '≈': '~', '≠': '!=', '✓': 'OK', '✔': 'OK',
  '✗': 'X', '✘': 'X', '⚠': '!', '−': '-', '‐': '-', '‑': '-', '\u202F': ' ', '\u2009': ' ', '\u00A0': ' ',
  '\u2007': ' ', '·': '·', '∙': '·', '…': '…', '½': '½', 'Ω': 'Ohm', 'µ': 'µ', '³': '³', '²': '²'
};
const WIN_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
function safe(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    if (REPL[ch] !== undefined) { out += REPL[ch]; continue; }
    const c = ch.codePointAt(0);
    if (c === 10) { out += ch; continue; }
    if (c < 32) continue;
    if (c < 127 || (c >= 160 && c <= 255) || WIN_EXTRA.has(ch)) { out += ch; continue; }
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (base && base.codePointAt(0) < 127) out += base;
  }
  return out;
}

// ─── Nombres, durées, dates ───────────────────────────────────────────────────
// Nom affiché de la source : les identifiants internes ('esp32'…) restent tels quels (sessions
// déjà enregistrées, comparaisons) ; seul le nom montré devient celui du boîtier, Diaginov.
function sourceLabel(src) {
  if (!src) return '';
  const s = String(src);
  if (/^esp-?32$/i.test(s)) return 'Diaginov';
  if (/^esp-?32-bridge/i.test(s)) return 'Diaginov (pont)';
  return s.replace(/esp-?32/gi, 'Diaginov');
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
function fmt(n, d = 1) {
  if (!isNum(n)) return null;
  const fixed = Math.abs(n).toFixed(d);
  const [i, f] = fixed.split('.');
  const neg = n < 0 && Number(fixed) !== 0;
  return `${neg ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${f ? `,${f}` : ''}`;
}
function hms(sec) {
  if (!isNum(sec)) return null;
  const s = Math.max(0, Math.round(sec));
  const p = (x) => String(x).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}
function makeDateFmt(tz) {
  let zone = 'Africa/Tunis';
  try { if (tz) { new Intl.DateTimeFormat('fr-FR', { timeZone: tz }); zone = tz; } } catch { /* fuseau inconnu */ }
  const f = new Intl.DateTimeFormat('fr-FR', {
    timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  return (iso, withSec = true) => {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}${withSec ? `:${p.second}` : ''}`;
  };
}

// ─── Couleurs ─────────────────────────────────────────────────────────────────
function mix(hex, other, t) {
  const a = hex.match(/\w\w/g).map((x) => parseInt(x, 16));
  const b = other.match(/\w\w/g).map((x) => parseInt(x, 16));
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
const lighten = (h, t) => mix(h, '#ffffff', t);
const darken = (h, t) => mix(h, '#000000', t);

// ─── Objectifs (indicatifs, véhicule léger) ───────────────────────────────────
// low : plus petit = mieux (vert ≤ good, orange ≤ warn) ; high : plus grand = mieux
const OBJ = {
  idlePct: { label: 'Temps passé au ralenti', unit: '%', dir: 'low', good: 10, warn: 20 },
  greenPct: { label: '% temps en zone verte (véhicule roulant)', unit: '%', dir: 'high', good: 60, warn: 40 },
  fuelAbovePct: { label: '% carburant consommé au-delà de la zone verte', unit: '%', dir: 'low', good: 15, warn: 30 },
  fuelIdlePct: { label: 'Carburant consommé au ralenti', unit: '%', dir: 'low', good: 5, warn: 10 },
  luggingPct: { label: 'Sous-régime chargé (moteur qui peine)', unit: '%', dir: 'low', good: 2, warn: 5 },
  footOffPct: { label: '% temps pied levé', unit: '%', dir: 'high', good: 25, warn: 20 },
  harshBrakePer100: { label: 'Freinages brusques', unit: 'nb/100km', dir: 'low', good: 2, warn: 5 },
  harshAccelPer100: { label: 'Accélérations brusques', unit: 'nb/100km', dir: 'low', good: 2, warn: 5 },
  optimalPct: { label: '% temps sur le rapport conseillé', unit: '%', dir: 'high', good: 70, warn: 50 },
  tempMax: { label: 'Température maxi du liquide', unit: '°C', dir: 'low', good: 105, warn: 110 },
  voltMinOff: { label: 'Tension batterie mini moteur arrêté', unit: 'V', dir: 'high', good: 12.2, warn: 11.8 },
  trim: { label: 'Corrections de mélange (valeur absolue)', unit: '%', dir: 'low', good: 5, warn: 10 }
};
function objStatus(key, v) {
  const o = OBJ[key];
  if (!o) return null;
  if (!isNum(v)) return 'none';
  if (o.dir === 'low') return v <= o.good ? 'green' : v <= o.warn ? 'orange' : 'red';
  return v >= o.good ? 'green' : v >= o.warn ? 'orange' : 'red';
}
const STATUS_COLOR = { green: C.green, orange: C.orange, red: C.red, none: C.grey };

const FUEL_LABEL = { gasoline: 'Essence', diesel: 'Diesel', electric: 'Électrique', hybrid: 'Hybride', lpg: 'GPL' };
const GEARBOX_LABEL = { manual: 'Manuelle', auto: 'Automatique', cvt: 'Variation continue (CVT)' };
const KW_PER_CH = 0.7355;
const gearName = (g) => (g === 1 ? '1re' : `${g}e`);
const ratioText = (r) => String(r).replace('.', ',');
const CONFIDENCE = { exact: 'numérotation exacte', probable: 'numérotation probable', incertain: 'numérotation incertaine', none: 'aucun rapport appris' };

// Valeurs lues par le boîtier : clé, libellé, PID (mode 01), unité, décimales
const READ_PIDS = [
  ['rpm', 'Régime moteur', '0C', 'tr/min', 0],
  ['speed', 'Vitesse du véhicule', '0D', 'km/h', 0],
  ['temp', 'Température du liquide de refroidissement', '05', '°C', 0],
  ['oil_temp', 'Température de l\'huile moteur', '5C', '°C', 0],
  ['volt', 'Tension batterie (prise OBD)', 'ATRV', 'V', 2],
  ['load', 'Charge moteur calculée', '04', '%', 0],
  ['map', 'Pression d\'admission (MAP)', '0B', 'kPa', 0],
  ['tps', 'Position du papillon des gaz', '11', '%', 0],
  ['maf', 'Débit d\'air (MAF)', '10', 'g/s', 1],
  ['o2', 'Sonde O2 amont (B1S1)', '14', 'V', 3],
  ['stft', 'Correction carburant court terme (STFT B1)', '06', '%', 1],
  ['ltft', 'Correction carburant long terme (LTFT B1)', '07', '%', 1],
  ['frp', 'Pression de la rampe d\'injection', '23', 'bar', 0],
  ['ign', 'Avance à l\'allumage', '0E', '°', 0],
  ['fuel_level', 'Niveau de carburant', '2F', '%', 0],
  ['amb_temp', 'Température de l\'air extérieur', '46', '°C', 0],
  ['torque_nm', 'Couple moteur (calculé : % réel × couple de référence)', '62 × 63', 'N·m', 0],
  ['power_kw', 'Puissance moteur (calculée : couple × régime)', '', 'kW', 1]
];
const READINESS = [
  ['mis', 'Ratés d\'allumage'], ['cat', 'Catalyseur'], ['o2', 'Sondes à oxygène'],
  ['egr', 'Recirculation des gaz (EGR)'], ['evap', 'Vapeurs de carburant (EVAP)'], ['air', 'Air secondaire']
];
const AI_GRAVITY = { aucun_probleme: ['Aucun problème', 'green'], a_surveiller: ['À surveiller', 'orange'], a_reparer: ['À réparer', 'red'], urgent: ['Urgent', 'red'] };
const AI_DRIVE = { oui: ['Oui', 'green'], avec_precaution: ['Avec précaution', 'orange'], non: ['Non', 'red'] };
const AI_PROB = { haute: 'red', moyenne: 'orange', faible: 'green' };

// ═══════════════════════════════════════════════════════════════════════════════
function renderReportPdf(report, opts = {}) {
  return new Promise((resolve, reject) => {
    const v = report.vehicle || {};
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 30, bottom: 30, left: ML, right: ML },
      bufferPages: true,
      autoFirstPage: false,
      info: {
        Title: safe(`Rapport expert — ${[v.make, v.model].filter(Boolean).join(' ')}`),
        Author: 'Inovaria OBD II',
        Subject: safe(`Rapport ${report.reportId}`),
        Creator: 'Inovaria OBD II Studio'
      }
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      draw(doc, report, opts);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

function draw(doc, report, opts) {
  const v = report.vehicle || {};
  const drv = report.driving || {};
  const s = drv.summary || null;
  const dfmt = makeDateFmt(opts.tz);
  const client = opts.client || {};
  const logo = brandLogos.logoPath(v.make);
  const vehLine = safe([client.plate, v.make, v.model, v.year].filter(Boolean).join(' ') || 'Véhicule');
  const periodLine = s
    ? `Période : Du ${dfmt(s.startedAt, false)} au ${dfmt(s.endedAt, false)}`
    : 'Période : aucun parcours enregistré';
  const NA = (n) => ({ na: n });
  const val = (x, d = 1, na = 2) => (isNum(x) ? fmt(x, d) : NA(na));

  // Annexes présentes (liens du tableau principal)
  const annex = {
    g1: Boolean(s?.grids?.tLoad),
    g2: Boolean(s?.grids?.tSpeed),
    g3: Boolean(s?.grids?.fLoad),
    g4: Boolean(s?.grids?.fSpeed),
    g5: Boolean(s && (s.gearStarts || s.gearTimePct))
  };
  const backTo = {};   // annexe → page qui y renvoie

  let y = 0;
  let pageNo = 0;
  let section = null;

  // ─── Pages, en-têtes ──────────────────────────────────────────────────────
  function brandBlock(x, y0, w, h, big) {
    doc.rect(x, y0, w, h).fill(C.brand);
    doc.rect(x, y0 + h - (big ? 4 : 3), w, big ? 4 : 3).fill(C.brandDark);
    doc.fillColor(C.white).font('Helvetica-Bold');
    if (big) {
      doc.fontSize(17).text('INOVARIA', x + 10, y0 + 12, { lineBreak: false });
      doc.fontSize(17).text('OBD II', x + 10, y0 + 31, { lineBreak: false });
      doc.font('Helvetica').fontSize(11).text('DIAGNOSTIC', x + 10, y0 + 60, { lineBreak: false });
      doc.fontSize(11).text('& TÉLÉMÉTRIE', x + 10, y0 + 74, { lineBreak: false });
      if (opts.host) doc.fontSize(6.5).text(safe(opts.host), x + 10, y0 + h - 18, { width: w - 20, lineBreak: false });
    } else {
      doc.fontSize(8.5).text('INOVARIA', x + 6, y0 + 10, { lineBreak: false });
      doc.fontSize(8.5).text('OBD II', x + 6, y0 + 21, { lineBreak: false });
      doc.font('Helvetica').fontSize(6).text('DIAGNOSTIC', x + 6, y0 + 36, { lineBreak: false });
    }
  }

  function makeLogo(x, y0, w, h) {
    if (logo) {
      try { doc.image(logo, x, y0, { fit: [w, h], align: 'center', valign: 'center' }); return true; } catch { /* PNG illisible */ }
    }
    return false;
  }

  function newPage() {
    doc.addPage();
    pageNo += 1;
    doc.addNamedDestination(`p${pageNo}`);
    if (pageNo === 1) {
      brandBlock(ML, 28, 140, 118, true);
      doc.font('Helvetica-Bold').fontSize(23).fillColor(C.brand)
        .text('RAPPORT EXPERT', ML + 150, 52, { width: W - 150 - 120, align: 'center', lineBreak: false });
      doc.font('Helvetica').fontSize(9.5).fillColor(C.muted)
        .text('Diagnostic véhicule & analyse de conduite', ML + 150, 82, { width: W - 150 - 120, align: 'center', lineBreak: false });
      doc.fontSize(8).text(safe(`Rapport N° ${report.reportId}`), ML + 150, 98, { width: W - 150 - 120, align: 'center', lineBreak: false });
      const lx = PAGE_W - ML - 104;
      if (!makeLogo(lx, 30, 104, 84)) {
        doc.roundedRect(lx, 34, 104, 76, 6).lineWidth(1).strokeColor(C.border).stroke();
        doc.font('Helvetica-Bold').fontSize(12).fillColor(C.text)
          .text(safe(v.make || 'Véhicule'), lx + 4, 64, { width: 96, align: 'center', lineBreak: false });
      }
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.text)
        .text(safe([v.make, v.model].filter(Boolean).join(' ')), lx - 20, 120, { width: 144, align: 'center', height: 10, ellipsis: true });
      doc.font('Helvetica').fontSize(8.5).fillColor(C.muted);
      doc.text(fitText(`Véhicule : ${vehLine}${v.vin ? ` — VIN ${v.vin}` : ''}`, W / 2 + 40, 8.5), ML, 166, { lineBreak: false });
      doc.text(fitText(periodLine, W / 2 - 50, 8.5), ML + W / 2 + 50, 166, { width: W / 2 - 50, align: 'right', lineBreak: false });
      y = 182;
    } else {
      brandBlock(ML, 24, 58, 50, false);
      doc.font('Helvetica').fontSize(11).fillColor(C.text).text('INOVARIA OBD II', ML + 70, 30, { lineBreak: false });
      doc.font('Helvetica').fontSize(17).fillColor(C.brand).text('RAPPORT EXPERT', ML + 70, 47, { lineBreak: false });
      makeLogo(PAGE_W - ML - 70, 24, 70, 50);
      y = 92;
    }
  }

  function footer(n, total) {
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(C.muted);
    const lines = [
      `Véhicule : ${vehLine}`,
      periodLine,
      `Inovaria OBD II · Rapport ${report.reportId}${s?.simulated ? ' · DONNÉES DE SIMULATION' : ''}`
    ];
    lines.forEach((l, i) => doc.text(safe(l), ML + 70, 790 + i * 11, { width: W - 140, align: 'center', lineBreak: false }));
    doc.font('Helvetica').fontSize(10).fillColor(C.brand).text(`${n} / ${total}`, ML, 812, { lineBreak: false });
    makeLogo(PAGE_W - ML - 56, 784, 56, 42);
  }

  function fitText(str, width, size, font = 'Helvetica') {
    let t = safe(str);
    doc.font(font).fontSize(size);
    if (doc.widthOfString(t) <= width) return t;
    while (t.length > 1 && doc.widthOfString(`${t}…`) > width) t = t.slice(0, -1);
    return `${t}…`;
  }

  function ensure(h) {
    if (y + h <= LIMIT) return;
    newPage();
    if (section) sectionBar(`${section} (suite)`, true);
  }

  // ─── Éléments de tableau ──────────────────────────────────────────────────
  function sectionBar(title, cont = false) {
    if (!cont) { section = null; ensure(17 + 34); section = title; }
    doc.rect(ML, y, W, 17).fill(C.brand);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.white).text(safe(title), ML + STRIP + 6, y + 4.5, { lineBreak: false });
    y += 17;
  }

  function strip(h) {
    doc.rect(ML, y, STRIP, h).fill(C.brand);
  }

  function sub(title, right = '') {
    ensure(15 + 18);
    strip(15);
    doc.rect(ML + STRIP, y, W - STRIP, 15).fill(C.sub);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.brand).text(safe(title), ML + STRIP + 4, y + 4, { lineBreak: false });
    if (right) {
      doc.text(fitText(right, COLS.value + COLS.ind + 30, 8.5, 'Helvetica-Bold'), ML + STRIP + COLS.label + COLS.unit - 30, y + 4,
        { width: COLS.value + COLS.ind + 30, align: 'center', lineBreak: false });
    }
    y += 15;
  }

  function cellBorder(x, w, h) {
    doc.rect(x, y, w, h).lineWidth(0.5).strokeColor(C.border).stroke();
  }

  // Ligne libellé | unité | valeur | objectif. value : texte, { na: n } ou { link, text }
  function row(label, unit, value, ind = null) {
    doc.font('Helvetica').fontSize(8.3);
    const lw = COLS.label - 22;
    const lh = doc.heightOfString(safe(label), { width: lw });
    // Texte long sans objectif (motorisation, protocole…) : sur les colonnes valeur + objectif, à la ligne
    const plain = typeof value === 'string' || typeof value === 'number' ? safe(String(value)) : null;
    const span = plain !== null && !ind && doc.widthOfString(plain) > COLS.value - 6;
    const vh = span ? doc.heightOfString(plain, { width: COLS.value + COLS.ind - 8 }) : 0;
    const h = Math.max(16, lh + 6, vh + 6);
    ensure(h);
    strip(h);
    let x = ML + STRIP;
    cellBorder(x, COLS.label, h);
    doc.font('Helvetica').fontSize(8.3).fillColor(C.text).text(safe(label), x + 16, y + (h - lh) / 2 + 0.5, { width: lw });
    x += COLS.label;
    cellBorder(x, COLS.unit, h);
    if (unit) doc.fillColor(C.text).text(safe(unit), x, y + (h - 9.6) / 2 + 0.5, { width: COLS.unit, align: 'center', lineBreak: false });
    x += COLS.unit;
    if (value && typeof value === 'object' && value.link) {
      cellBorder(x, COLS.value + COLS.ind, h);
      if (annex[value.link]) {
        backTo[value.link] = `p${pageNo}`;
        doc.fillColor(C.brand).text(safe(value.text), x, y + (h - 9.6) / 2 + 0.5,
          { width: COLS.value + COLS.ind, align: 'center', underline: true, goTo: value.link, lineBreak: false });
      } else {
        doc.fillColor(C.faint).text('(2)', x, y + (h - 9.6) / 2 + 0.5, { width: COLS.value + COLS.ind, align: 'center', lineBreak: false });
      }
      y += h;
      return;
    }
    if (span) {
      cellBorder(x, COLS.value + COLS.ind, h);
      doc.font('Helvetica').fontSize(8.3).fillColor(C.text).text(plain, x + 4, y + (h - vh) / 2 + 0.5, { width: COLS.value + COLS.ind - 8, align: 'center' });
      y += h;
      return;
    }
    cellBorder(x, COLS.value, h);
    const isNa = value && typeof value === 'object' && value.na;
    const txt = isNa ? `(${value.na})` : value == null ? '' : String(value);
    doc.fillColor(isNa ? C.faint : C.text).text(fitText(txt, COLS.value - 4, 8.3), x + 2, y + (h - 9.6) / 2 + 0.5,
      { width: COLS.value - 4, align: 'center', lineBreak: false });
    x += COLS.value;
    cellBorder(x, COLS.ind, h);
    if (ind) {
      const color = STATUS_COLOR[ind] || C.grey;
      doc.rect(x + (COLS.ind - 22) / 2, y + (h - 13) / 2, 22, 13).fill(color);
    }
    y += h;
  }

  function gap(h = 6) { y += h; }

  function note(text, color = C.muted, size = 7.5) {
    doc.font('Helvetica').fontSize(size);
    const h = doc.heightOfString(safe(text), { width: W });
    ensure(h + 2);
    doc.fillColor(color).text(safe(text), ML, y, { width: W });
    y += h + 2;
  }

  function box(text, color) {
    doc.font('Helvetica-Bold').fontSize(8.5);
    const h = doc.heightOfString(safe(text), { width: W - 20 }) + 12;
    ensure(h + 6);
    doc.roundedRect(ML, y, W, h, 4).lineWidth(1).fillAndStroke(lighten(color, 0.88), color);
    doc.fillColor(darken(color, 0.25)).text(safe(text), ML + 10, y + 6, { width: W - 20 });
    y += h + 8;
  }

  // Tableau libre : cols [{ title, w, align }], rows [[cell…]] ; cell texte ou { text, color, bold, dot }
  function table(cols, rows, { header = true, size = 7.8, zebra = false, minH = 15 } = {}) {
    const x0 = ML + STRIP;
    const hdrH = 15;
    const drawHeader = () => {
      strip(hdrH);
      let x = x0;
      doc.rect(x0, y, W - STRIP, hdrH).fill(C.sub);
      for (const c of cols) {
        doc.font('Helvetica-Bold').fontSize(7.8).fillColor(C.brand)
          .text(fitText(c.title, c.w - 6, 7.8, 'Helvetica-Bold'), x + 3, y + 4, { width: c.w - 6, align: c.align || 'center', lineBreak: false });
        x += c.w;
      }
      y += hdrH;
    };
    if (header) { ensure(hdrH + minH); drawHeader(); }
    rows.forEach((r, ri) => {
      doc.font('Helvetica').fontSize(size);
      const heights = r.map((cell, i) => {
        const t = typeof cell === 'object' && cell ? cell.text : cell;
        doc.font(cell?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
        return doc.heightOfString(safe(t ?? ''), { width: cols[i].w - (cell?.dot ? 20 : 8) });
      });
      const h = Math.max(minH, Math.max(...heights) + 6);
      if (y + h > LIMIT) { newPage(); if (section) sectionBar(`${section} (suite)`, true); if (header) drawHeader(); }
      strip(h);
      if (zebra && ri % 2 === 1) doc.rect(x0, y, W - STRIP, h).fill('#f6f8fa');
      let x = x0;
      r.forEach((cell, i) => {
        const c = cols[i];
        cellBorder(x, c.w, h);
        const o = typeof cell === 'object' && cell ? cell : { text: cell };
        let tx = x + 4;
        let tw = c.w - 8;
        if (o.dot) {
          doc.rect(x + 4, y + (h - 9) / 2, 9, 9).fill(STATUS_COLOR[o.dot] || o.dot);
          tx += 13; tw -= 12;
        }
        doc.font(o.bold ? 'Helvetica-Bold' : (o.mono ? 'Courier-Bold' : 'Helvetica')).fontSize(size).fillColor(o.color || C.text);
        const th = doc.heightOfString(safe(o.text ?? ''), { width: tw });
        doc.text(safe(o.text ?? ''), tx, y + (h - th) / 2 + 0.5, { width: tw, align: o.align || c.align || 'center' });
        x += c.w;
      });
      y += h;
    });
  }

  // ═══ 1. Informations générales ═════════════════════════════════════════════
  newPage();
  if (s?.simulated) {
    box('Données du simulateur du site : aucune trame réelle du boîtier pour ce véhicule. Ce rapport sert d\'exemple et ne décrit pas une vraie voiture.', C.red);
  } else if (!s) {
    box('Aucune donnée de conduite enregistrée pour ce véhicule : branchez le boîtier et roulez pour remplir l\'analyse de conduite (valeurs (2) ci-dessous). Le diagnostic atelier est complet.', C.orange);
  }

  sectionBar('Informations générales');
  sub('Caractérisation du véhicule', [v.make, v.model].filter(Boolean).join(' '));
  row('Numéro de châssis (VIN)', '', v.vin || NA(1));
  row('Marque / Modèle', '', [v.make, v.model].filter(Boolean).join(' ') || NA(1));
  row('Année', '', v.year || NA(1));
  row('Motorisation', '', v.engine || NA(1));
  row('Carburant', '', FUEL_LABEL[String(v.fuel || '').toLowerCase()] || v.fuel || NA(1));
  const gb = report.gearbox || {};
  row('Boîte de vitesses', '', gb.type
    ? `${GEARBOX_LABEL[gb.type] || gb.type}${gb.gears && gb.type !== 'cvt' ? ` ${gb.gears} rapports` : ''}`
    : (v.transmission || NA(1)));
  if (v.power || v.displacement) row('Puissance / Cylindrée', '', [v.power, v.displacement].filter(Boolean).join(' — '));
  const tech = report.tech || null;
  const tire = tech?.tire || null;
  if (tech?.specs?.powerKw || tech?.specs?.torqueNm) {
    row('Puissance / couple maxi (fiche du véhicule)', '', [
      tech.specs.powerKw ? `${fmt(tech.specs.powerKw, 0)} kW (${fmt(tech.specs.powerKw / KW_PER_CH, 0)} ch)` : '',
      tech.specs.torqueNm ? `${fmt(tech.specs.torqueNm, 0)} N·m` : ''
    ].filter(Boolean).join(' — '));
  }
  row('Pneumatiques', '', tire ? `${tire.ref} (${tire.construction})` : tech ? 'Non renseignés (page Moteur & Boîte)' : NA(1));
  // Voiture non branchée : boîte, pneu et rapports viennent de sa fiche enregistrée
  if (report.sheet?.kind === 'saved') {
    row('Boîte, pneu et rapports', '', `Fiche du véhicule enregistrée le ${dfmt(report.sheet.savedAt, false) || '—'} (véhicule non branché)`);
  }
  row('Protocole OBD-II', '', v.protocols || NA(1));
  const odo = report.odometer;
  row(odo?.source === 'manual' ? `Kilométrage relevé au compteur (saisi le ${dfmt(odo.readAt, false) || '—'})` : 'Kilométrage relevé dans la voiture',
    'km', isNum(odo?.km) ? fmt(odo.km, 0) : NA(1));
  // Kilométrage estimé : relevé + km mesurés par le boîtier (vitesse OBD) depuis la saisie
  if (odo?.source === 'manual' && isNum(odo.driven) && odo.driven >= 0.5) {
    row(`Kilométrage estimé (relevé + ${fmt(odo.driven, 0)} km mesurés par le boîtier)`, 'km', fmt(odo.estKm, 0));
  }
  if (client.name) row('Client (carte grise)', '', client.name);
  if (client.plate) row('Immatriculation', '', client.plate);
  row('Zone verte (plage de régime économique) (4)', 'tr/min', s?.band ? `${fmt(s.band.lo, 0)}-${fmt(s.band.hi, 0)}` : NA(2));

  sub('Caractérisation du parcours');
  row('Début du parcours', '', s ? dfmt(s.startedAt) : NA(2));
  row('Fin du parcours', '', s ? dfmt(s.endedAt) : NA(2));
  if (s && s.tripCount > 1) row('Nombre de parcours (tests) sur la période', 'nb', fmt(s.tripCount, 0));
  row('Distance parcourue', 'km', s ? val(s.distanceKm, 1) : NA(2));
  if (s && isNum(s.odoFirst) && isNum(s.odoLast)) row('Compteur kilométrique début / fin', 'km', `${fmt(s.odoFirst, 0)} / ${fmt(s.odoLast, 0)}`);
  row('Temps moteur tournant', 'hh:mm:ss', s ? hms(s.engineSec) : NA(2));
  row('Vitesse moyenne moteur tournant', 'km/h', s ? val(s.avgSpeedEngine, 1) : NA(2));
  row('Temps véhicule roulant', 'hh:mm:ss', s ? hms(s.movingSec) : NA(2));
  row('Vitesse moyenne véhicule roulant', 'km/h', s ? val(s.avgSpeedMoving, 1) : NA(2));
  row('Temps passé au ralenti', '%', s ? val(s.idlePct, 1) : NA(2), objStatus('idlePct', s?.idlePct));
  row('Vitesse maximale', 'km/h', s ? val(s.maxSpeed, 0) : NA(2));
  row('Régime moteur maximal', 'tr/min', s ? val(s.maxRpm, 0) : NA(2));
  row('Temps (Charge, Régime moteur)', '', { link: 'g1', text: 'Graphique 1 / Tableau 1' });
  row('Temps moteur tournant (Vitesse, Régime moteur)', '', { link: 'g2', text: 'Graphique 2 / Tableau 2' });

  const fna = s ? s.fuelNa : 2;
  // Pression collecteur lue mais cylindrée inconnue : ce qu'il manque, plutôt que « non disponible »
  const fv = (x, d = 1) => (s && isNum(x) ? fmt(x, d) : s?.fuelWhy === 'need_disp' ? 'Cylindrée à renseigner' : NA(fna));
  sub('Résultat du parcours');
  row('Consommation moyenne (3)', 'l/100km', fv(s?.fuelL100));
  if (s?.fuelPart && isNum(s.fuelCoverPct)) {
    row('Part du temps moteur où la consommation est estimée (3)', '%', fmt(s.fuelCoverPct, 0));
  }
  row('Carburant consommé (3)', 'l', fv(s?.fuelL, 2));
  row('Consommation moyenne moteur tournant (3)', 'l/h', fv(s?.fuelLh, 2));
  row('Consommation moyenne véhicule roulant (3)', 'l/100km', fv(s?.fuelMovingL100));
  row('Nombre de tours moteur', 'nb/100km', s ? val(s.revsPer100, 0) : NA(2));
  row('Émission de CO2 (3)', 'g/km', fv(s?.co2gkm, 0));
  row('Carburant consommé (Charge, Régime moteur)', '', { link: 'g3', text: 'Graphique 3 / Tableau 3' });
  row('Carburant consommé (Vitesse, Régime moteur)', '', { link: 'g4', text: 'Graphique 4 / Tableau 4' });

  if (drv.trips && drv.trips.length > 1 && drv.selected === 'all') {
    gap(8);
    sub(`Parcours de la période (${drv.trips.length})`);
    table(
      [{ title: 'Début', w: 130 }, { title: 'Fin', w: 130 }, { title: 'Distance (km)', w: 80 }, { title: 'Moteur tournant', w: 85 }, { title: 'Trames', w: 80 }],
      drv.trips.slice(0, 20).map((t) => [dfmt(t.startedAt, false) || '', dfmt(t.endedAt, false) || '', fmt(t.km, 1), hms(t.engineSec), fmt(t.frames, 0)]),
      { header: true, minH: 14 }
    );
  }

  // ═══ 2. Analyse de la conduite ═════════════════════════════════════════════
  gap(10);
  sectionBar('Analyse de la conduite');
  sub('Dynamisme de conduite');
  row('% temps en zone verte, véhicule roulant (4)', '%', s ? val(s.greenPct) : NA(2), objStatus('greenPct', s?.greenPct));
  row('% distance parcourue en zone verte (4)', '%', s ? val(s.greenKmPct) : NA(2));
  row('% carburant consommé en zone verte (3)(4)', '%', fv(s?.fuelGreenPct));
  row('Consommation moyenne en zone verte (3)(4)', 'l/100km', fv(s?.fuelGreenL100));
  row('% temps au-delà de la zone verte (4)', '%', s ? val(s.abovePct) : NA(2));
  row('% carburant consommé au-delà de la zone verte (3)(4)', '%', fv(s?.fuelAbovePct), objStatus('fuelAbovePct', s?.fuelAbovePct));
  row('Consommation moyenne au-delà de la zone verte (3)(4)', 'l/100km', fv(s?.fuelAboveL100));
  row('Nombre de dépassements de la zone verte (4)', 'nb/100km', s ? val(s.greenExceedPer100) : NA(2));
  row('% temps sous la zone verte (4)', '%', s ? val(s.belowPct) : NA(2));
  row('% temps en sous-régime chargé (moteur qui peine)', '%', s ? val(s.luggingPct) : NA(2), objStatus('luggingPct', s?.luggingPct));
  row('% temps à pleine charge (charge > 90 %)', '%', s ? val(s.fullLoadPct) : NA(2));
  row('Charge moteur moyenne', '%', s ? val(s.avgLoad) : NA(2));

  sub('Ralenti');
  row('Temps passé au ralenti', '%', s ? val(s.idlePct) : NA(2), objStatus('idlePct', s?.idlePct));
  row('Carburant consommé au ralenti (3)', '%', fv(s?.fuelIdlePct), objStatus('fuelIdlePct', s?.fuelIdlePct));
  row('Consommation moyenne au ralenti (3)', 'l/h', fv(s?.fuelIdleLh, 2));
  row('Ralentis de plus de 5 minutes', 'nb', s ? fmt(s.longIdle, 0) : NA(2));

  sub('Anticipation');
  row('% temps pied levé, véhicule roulant (5)', '%', s ? val(s.footOffPct, 1, 1) : NA(2), objStatus('footOffPct', s?.footOffPct));
  row('Nombre d\'arrêts véhicule', 'nb/100km', s ? val(s.stopsPer100) : NA(2));
  row('Nombre d\'appuis sur la pédale de frein (6)', 'nb/100km', s ? (s.brakeOk ? val(s.brakePer100) : NA(1)) : NA(2));
  row('Nombre d\'appuis sur la pédale de frein par arrêt (6)', 'nb', s ? (s.brakeOk ? val(s.brakePerStop) : NA(1)) : NA(2));
  row('Freinages brusques (> 3,5 m/s²)', 'nb/100km', s ? val(s.harshBrakePer100) : NA(2), objStatus('harshBrakePer100', s?.harshBrakePer100));
  row('Accélérations brusques (> 3,0 m/s²)', 'nb/100km', s ? val(s.harshAccelPer100) : NA(2), objStatus('harshAccelPer100', s?.harshAccelPer100));
  row('Décélération maximale', 'm/s²', s ? val(s.maxDecel, 2) : NA(2));
  row('Accélération maximale', 'm/s²', s ? val(s.maxAccel, 2) : NA(2));

  sub('Boîte de vitesses');
  row('Type de boîte', '', gb.type ? (GEARBOX_LABEL[gb.type] || gb.type) : NA(1));
  row('Changements de rapport', 'nb/100km', s ? (s.gearOk ? val(s.shiftsPer100) : NA(1)) : NA(2));
  row('% temps sur le rapport conseillé', '%', s ? (s.gearOk ? val(s.optimalPct) : NA(1)) : NA(2), objStatus('optimalPct', s?.optimalPct));
  row('Rapport engagé au démarrage / temps par rapport', '', { link: 'g5', text: 'Graphique 5 / Graphique 6' });

  // ═══ 3. Santé moteur & empreinte carbone ═══════════════════════════════════
  gap(10);
  sectionBar('Santé moteur et empreinte carbone');
  row('Température maximale du liquide de refroidissement', '°C', s ? val(s.tempMax, 0) : NA(2), s ? objStatus('tempMax', s.tempMax) : null);
  row('Temps de mise en température (de moins de 60 °C à 70 °C)', 'hh:mm:ss', s ? (isNum(s.warmUpSec) ? hms(s.warmUpSec) : NA(2)) : NA(2));
  row('Température maximale de l\'huile', '°C', s ? val(s.oilMax, 0, 1) : NA(2));
  row('Tension batterie minimale, moteur arrêté (contact mis)', 'V', s ? val(s.voltMinOff, 2) : NA(2), s ? objStatus('voltMinOff', s.voltMinOff) : null);
  row('Tension de charge minimale / maximale, moteur tournant', 'V',
    s && isNum(s.voltMinRun) ? `${fmt(s.voltMinRun, 2)} / ${fmt(s.voltMaxRun, 2)}` : NA(s ? 1 : 2));
  row('Tension de charge moyenne, moteur tournant', 'V', s ? val(s.voltAvgRun, 2, 1) : NA(2));
  row('Correction de mélange court terme moyenne (STFT)', '%', s ? val(s.stftAvg, 1, 1) : NA(2), s && isNum(s.stftAvg) ? objStatus('trim', Math.abs(s.stftAvg)) : null);
  row('Correction de mélange long terme moyenne (LTFT)', '%', s ? val(s.ltftAvg, 1, 1) : NA(2), s && isNum(s.ltftAvg) ? objStatus('trim', Math.abs(s.ltftAvg)) : null);
  row('Émission de CO2 (3)', 'g/km', fv(s?.co2gkm, 0));
  row('CO2 émis sur la période (3)', 'kg', fv(s?.co2kg, 2));
  row('Voyant moteur (MIL) en fin de période', '', s?.last ? (s.last.mil ? 'Allumé' : 'Éteint') : NA(2), s?.last ? (s.last.mil ? 'red' : 'green') : null);

  // ═══ 4. Alertes et évènements ══════════════════════════════════════════════
  gap(10);
  sectionBar('Alertes et évènements');
  const alerts = (s?.alerts || []).filter((a) => a.count > 0);
  const tripDtcs = s?.dtcs || [];
  row('Codes défaut relevés pendant la période', 'nb', s ? fmt(tripDtcs.length, 0) : NA(2), s ? (tripDtcs.length ? 'red' : 'green') : null);
  row('Alertes de seuil (surchauffe, tension, régime, vitesse, voyant)', 'nb', s ? fmt(alerts.reduce((n, a) => n + a.count, 0), 0) : NA(2),
    s ? (alerts.length ? 'orange' : 'green') : null);
  row('Codes défaut actifs ou enregistrés (diagnostic atelier)', 'nb', fmt((report.dtcs || []).length, 0), (report.dtcs || []).length ? 'red' : 'green');

  sub('Détails des alertes');
  const alertRows = [
    ...tripDtcs.map((d) => [
      { text: `${d.code}${d.desc ? ` — ${d.desc}` : ''}`, dot: d.severity === 'critical' ? 'red' : 'orange', align: 'left' },
      fmt(d.n, 0), fmt(d.km, 1), hms(d.sec), ''
    ]),
    ...alerts.map((a) => [
      { text: a.label, dot: a.key === 'mil' || a.key === 'overheat' ? 'red' : 'orange', align: 'left' },
      fmt(a.count, 0), isNum(a.km) ? fmt(a.km, 1) : '', hms(a.sec),
      isNum(a.extreme) ? `${fmt(a.extreme, a.unit === 'V' ? 2 : 0)} ${a.unit}` : ''
    ])
  ];
  table(
    [{ title: 'Description', w: 225, align: 'left' }, { title: 'Nb. apparitions', w: 66 }, { title: 'Distance (km)', w: 66 },
      { title: 'Durée (hh:mm:ss)', w: 74 }, { title: 'Valeur extrême', w: 74 }],
    alertRows.length ? alertRows : [[{ text: s ? 'Aucune alerte ni code défaut pendant la période' : 'Pas de parcours enregistré (2)', color: C.muted, align: 'left' }, '', '', '', '']]
  );

  sub('Détails des évènements');
  const events = (s?.events || []).slice(-25);
  table(
    [{ title: 'Date', w: 108 }, { title: 'Évènement', w: 245, align: 'left' }, { title: 'Valeur', w: 74 }, { title: 'Km compteur', w: 78 }],
    events.length
      ? events.map((e) => [dfmt(e.at) || '', { text: e.label, align: 'left' }, e.value || '', isNum(e.odo) ? fmt(e.odo, 0) : ''])
      : [['', { text: s ? 'Aucun évènement' : 'Pas de parcours enregistré (2)', color: C.muted, align: 'left' }, '', '']]
  );

  gap(8);
  section = null;
  note('(1) : Non disponible pour ce véhicule (signal non fourni par la voiture ou non lu par le boîtier).');
  note('(2) : Pas assez de données sur la période pour cette valeur.');
  note('(3) : Estimation à partir du débit d\'air (MAF) ou, sans débitmètre, de la pression collecteur, du régime et de la cylindrée (environ ±10-15 %), et des corrections de mélange ; moteurs essence uniquement ; injection coupée en décélération comptée à 0. Estimation sur une partie des parcours seulement : moyennes calculées sur cette partie.');
  note(`(4) : Zone verte = plage de régime économique de ce véhicule${s?.band ? ` (${fmt(s.band.lo, 0)}-${fmt(s.band.hi, 0)} tr/min)` : ''}, mesurée véhicule roulant.`);
  note('(5) : Pied levé estimé : papillon des gaz revenu à sa position fermée, apprise pendant le parcours.');
  note('(6) : Seulement si le contacteur de frein est lu par le boîtier (page Moteur & Boîte, « Contacteurs de pédales »).');

  // Légende des objectifs
  gap(10);
  section = null;
  ensure(16 + 15 + 13 * 14 + 16);   // légende d'un seul tenant
  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.brand)
    .text('Signalétique couleurs des objectifs de conduite et de santé (valeurs indicatives, véhicule léger)', ML, y, { lineBreak: false });
  y += 14;
  const legendKeys = ['idlePct', 'greenPct', 'fuelAbovePct', 'fuelIdlePct', 'luggingPct', 'footOffPct', 'harshBrakePer100', 'harshAccelPer100', 'optimalPct', 'tempMax', 'voltMinOff', 'trim'];
  const th = (o, which) => {
    const n = (x) => fmt(x, Number.isInteger(x) ? 0 : 1);
    if (o.dir === 'low') {
      return which === 'green' ? `<= ${n(o.good)} ${o.unit}` : which === 'orange' ? `${n(o.good)} à ${n(o.warn)} ${o.unit}` : `> ${n(o.warn)} ${o.unit}`;
    }
    return which === 'green' ? `>= ${n(o.good)} ${o.unit}` : which === 'orange' ? `${n(o.warn)} à ${n(o.good)} ${o.unit}` : `< ${n(o.warn)} ${o.unit}`;
  };
  table(
    [{ title: 'Indicateur', w: 205, align: 'left' }, { title: 'Objectif atteint', w: 100 }, { title: 'À surveiller', w: 100 }, { title: 'Hors objectif', w: 100 }],
    legendKeys.map((k) => {
      const o = OBJ[k];
      return [{ text: o.label, align: 'left' }, { text: th(o, 'green'), dot: 'green' }, { text: th(o, 'orange'), dot: 'orange' }, { text: th(o, 'red'), dot: 'red' }];
    }),
    { minH: 14, size: 7.5 }
  );
  gap(3);
  note('Carré gris : objectif défini mais valeur non disponible sur la période.', C.muted, 7);

  // ═══ Fiche technique : roue, transmission, moteur (page Moteur & Boîte) ════
  function chartBlock(title, h, drawFn) {
    ensure(15 + h + 2);
    sub(title);
    strip(h);
    drawFn(ML + STRIP, y, W - STRIP, h);
    y += h;
  }

  gap(14);
  section = null;
  sectionBar('Roue et pneumatiques');
  if (!tire) {
    row('Référence du pneu (flanc)', '', !tech
      ? 'Aucune fiche enregistrée pour ce véhicule : le brancher, renseigner son pneu (onglet Véhicule) et enregistrer'
      : tech.tireText ? `Référence illisible : ${tech.tireText}` : 'Non renseignée (page Moteur & Boîte, « Pneu, roue et vitesse optimale »)');
  } else {
    {
      const bh = 238;
      ensure(bh);
      strip(bh);
      cellBorder(ML + STRIP, W - STRIP, bh);
      drawWheel(doc, ML + STRIP, y, W - STRIP, bh, tire);
      y += bh;
    }
    sub('Dimensions de la roue (normes ETRTO / ISO 4000)', tire.ref);
    row('Structure du pneu', '', tire.construction.charAt(0).toUpperCase() + tire.construction.slice(1));
    row('Largeur de la bande de roulement', 'mm', fmt(tire.widthMm, 0));
    row(`Hauteur du flanc (série ${fmt(tire.aspect, 0)} : ${fmt(tire.aspect, 0)} % de la largeur)`, 'mm', fmt(tire.sidewallMm, 1));
    row('Diamètre de la jante', 'pouces / mm', `${fmt(tire.rimIn, 1)}" = ${fmt(tire.rimMm, 1)}`);
    row('Diamètre extérieur (jante + 2 × flanc)', 'mm', fmt(tire.diameterMm, 1));
    row('Rayon libre (pneu gonflé, sans charge)', 'mm', fmt(tire.radiusMm, 1));
    row('Rayon de roulement (pneu chargé, en roulant) : sert aux calculs de vitesse', 'mm', fmt(tire.rollingRadiusMm, 1));
    row('Circonférence de roulement (3,05 × diamètre extérieur)', 'mm', fmt(tire.circumferenceMm, 0));
    row('Tours de roue par kilomètre', 'tr/km', fmt(tire.revPerKm, 0));
    row('Rotation de la roue à 100 km/h', 'tr/min', fmt((100 * tire.revPerKm) / 60, 0));
    if (tire.loadIndex) row(`Indice de charge ${tire.loadIndex} : charge maxi par pneu`, 'kg', tire.loadKg ? fmt(tire.loadKg, 0) : 'hors table');
    if (tire.loadKg) row('Charge maxi admissible sur les 4 pneus', 'kg', fmt(4 * tire.loadKg, 0));
    if (tire.speedKmh) row(`Vitesse maxi du pneu${tire.speedSymbol ? ` (symbole ${tire.speedSymbol})` : ''}`, 'km/h', `${tire.speedOver ? 'plus de ' : ''}${fmt(tire.speedKmh, 0)}`);
    row('Coordonnées (centre O de la roue)', 'mm',
      `sommet (0 ; +${fmt(tire.radiusMm, 0)}) · contact au sol (0 ; -${fmt(tire.rollingRadiusMm, 0)}) · bord de jante (±${fmt(tire.rimMm / 2, 0)} ; 0)`);
  }

  if (tech) {
    const zone = tech.zone;
    gap(10);
    sectionBar('Transmission et vitesses par rapport');
    row('Type de boîte', '', `${GEARBOX_LABEL[tech.gearbox] || 'Manuelle'}${tech.gearsSetting && tech.gearbox !== 'cvt' ? ` ${tech.gearsSetting} rapports` : ''}`);
    row(tech.gearbox === 'cvt' ? 'Rapports simulés saisis (1er en premier)' : 'Rapports de boîte saisis (1re en premier)', '',
      tech.ratios.length ? tech.ratios.map(ratioText).join('   ') : 'Non renseignés (fiche technique constructeur)');
    row(tech.two ? `Ponts : pont 1 (rapports 1 à ${tech.split}) / pont 2` : 'Rapport de pont', '',
      tech.finalDrive ? (tech.two ? `${ratioText(tech.finalDrive)} / ${ratioText(tech.finalDrive2)}` : ratioText(tech.finalDrive)) : 'Non renseigné');
    if (!tech.noGears) {
      row('Rapports appris en roulant (régime ÷ vitesse)', 'nb',
        `${fmt(tech.learned.seen, 0)}${tech.learned.total ? ` / ${fmt(tech.learned.total, 0)}` : ''} (${CONFIDENCE[tech.learned.confidence] || tech.learned.confidence})`);
    }
    row(`Plage d'utilisation du moteur (${zone.spec ? 'couple maxi -> puissance maxi' : 'plage économique'})`, 'tr/min', `${fmt(zone.lo, 0)}-${fmt(zone.hi, 0)}`);
    row('Régime maxi retenu pour les calculs', 'tr/min', fmt(tech.redline, 0));

    const gears = tech.gears || [];
    if (gears.length) {
      const compare = gears.some((g) => isNum(g.gapPct));
      sub(`Démultiplication et vitesses par rapport (${tech.source === 'constructeur' ? 'rapports constructeur saisis' : 'déduites des rapports appris'})`);
      table(
        [{ title: 'Rapport', w: 52 }, { title: tech.source === 'constructeur' ? (tech.two ? 'Boîte × pont 1 ou 2' : 'Boîte × pont') : 'Démultiplication', w: compare ? 135 : 160 },
          { title: `Plage d'utilisation (km/h)`, w: compare ? 118 : 143 }, { title: `Vitesse à ${fmt(tech.redline, 0)} tr/min`, w: compare ? 120 : 150 },
          ...(compare ? [{ title: 'Écart vitesse OBD', w: 80 }] : [])],
        gears.map((g) => [
          { text: `${gearName(g.gear)}${g.learned ? '' : ' (estimé)'}`, bold: true },
          tech.source === 'constructeur'
            ? `${ratioText(g.box)} × ${ratioText(g.fdv)}${tech.two ? ` (pont ${g.pont})` : ''} = ${fmt(g.total, 2)}`
            : fmt(g.total, 2),
          { text: `${fmt(g.vFrom, 0)} -> ${fmt(g.vTo, 0)}`, bold: true },
          { text: `${fmt(g.vmax, 0)} km/h${g.overTire ? ` (au-delà du pneu : ${fmt(tire.speedKmh, 0)})` : ''}`, color: g.overTire ? C.red : C.text },
          ...(compare ? [isNum(g.gapPct) ? `${g.gapPct > 0 ? '+' : ''}${fmt(g.gapPct, 1)} %` : '—'] : [])
        ]),
        { size: 7.6, minH: 14 }
      );
      gap(4);
      note(`Vitesse (km/h) = régime × ${fmt(tire.circumferenceMm / 1000, 3)} m (circonférence de roulement) × 60 ÷ (1 000 × démultiplication). `
        + `Plage d'utilisation : vitesse du véhicule quand le moteur est entre ${fmt(zone.lo, 0)} et ${fmt(zone.hi, 0)} tr/min dans ce rapport.`
        + (compare ? ' Écart vitesse OBD : vitesse lue par la voiture comparée à la vitesse calculée ; plus de 5 % = pneu d\'une autre taille ou rapports à vérifier.' : ''));

      if (tech.shifts.length) {
        sub(`Passage optimal des rapports : V et N optimales (couple maxi à ${fmt(tech.nCmax, 0)} tr/min)`);
        table(
          [{ title: 'Passage', w: 75 }, { title: 't i', w: 70 }, { title: 't i+1', w: 70 }, { title: 'V optimale (km/h)', w: 140 }, { title: 'N optimale dans le rapport i (tr/min)', w: 150 }],
          tech.shifts.map((x) => [
            { text: `${gearName(x.from)} -> ${gearName(x.to)}`, bold: true },
            fmt(x.tI, 4),
            fmt(x.tN, 4),
            { text: fmt(x.v, 1), bold: true },
            { text: `${fmt(x.n, 0)}${x.overRedline ? ' (au-delà du régime maxi)' : ''}`, bold: true, color: x.overRedline ? C.red : C.text }
          ]),
          { size: 7.6, minH: 14 }
        );
        gap(4);
        note(`V optimale i->i+1 = 2 × pi × R roue × t(i+1) × N couple maxi × 60 ÷ 1 000 ; N optimale = V optimale × 1 000 ÷ (2 × pi × R roue × t(i) × 60). `
          + `t = 1 ÷ (boîte × pont) = tours de roue par tour moteur ; R roue = ${fmt(tech.Rm, 4)} m (rayon de roulement). `
          + 'Passé à cette vitesse, le moteur retombe au régime de couple maxi dans le rapport suivant : meilleure reprise et consommation contenue.');
      } else if (gears.length >= 2) {
        note('Régime de couple maxi non renseigné (onglet Véhicule) : V et N optimales de passage non calculées.');
      }

      chartBlock('Vitesse selon le régime dans chaque rapport (calculée avec le pneu)', 262, (cx, cy, cw, ch) => {
        const R = tech.redline;
        const kMin = Math.min(...gears.map((g) => g.k));
        const yMax = niceMax(Math.min(R / kMin, 300));
        const limit = tire.speedKmh && !tire.speedOver && tire.speedKmh < yMax ? tire.speedKmh : null;
        const path = [];
        if (tech.shifts.length) {
          path.push({ x: tech.nCmax, y: tech.nCmax / gears[0].k });
          tech.shifts.forEach((x) => { path.push({ x: x.n, y: x.v }); path.push({ x: tech.nCmax, y: x.v }); });
        }
        xyChart(doc, cx, cy, cw, ch, {
          xDomain: [0, R], yDomain: [0, yMax],
          xTicks: ticks(0, R, 1000), yTicks: ticks(0, yMax, niceStep(yMax, 6)),
          xLabel: 'Régime moteur (tr/min)', yLabel: 'Vitesse (km/h)',
          xBands: [{ from: zone.lo, to: zone.hi, color: '#dcfce7' }],
          yBands: limit ? [{ from: limit, to: yMax, color: '#fee2e2', label: `Au-delà de la vitesse maxi du pneu (${fmt(limit, 0)} km/h)` }] : [],
          legend: [
            { label: 'Rapport (pointillés : estimé)', color: '#475569' },
            { label: `Plage d'utilisation ${fmt(zone.lo, 0)}-${fmt(zone.hi, 0)} tr/min`, color: C.green, width: 3 },
            ...(path.length ? [{ label: 'Passage optimal (V et N optimales)', color: C.orange, dot: true }] : [])
          ],
          series: [
            ...gears.map((g) => {
              const xEnd = Math.min(R, yMax * g.k);
              return { points: [{ x: 0, y: 0 }, { x: xEnd, y: xEnd / g.k }], color: '#475569', width: 1.1, dash: g.learned ? null : [4, 3],
                endLabel: { text: gearName(g.gear), at: { x: xEnd, y: xEnd / g.k } } };
            }),
            ...gears.map((g) => ({ points: [{ x: zone.lo, y: zone.lo / g.k }, { x: zone.hi, y: zone.hi / g.k }], color: C.green, width: 3 })),
            ...(path.length ? [{ points: path, color: C.orange, width: 1.6, dots: true }] : [])
          ]
        });
      });
    } else {
      gap(4);
      note(!tire
        ? 'Pneu non renseigné : vitesses par rapport et passages optimaux non calculés.'
        : tech.noGears && !tech.ratios.length
          ? 'Voiture sans rapports à apprendre : saisissez son rapport de réduction (rapports : 1, pont : réduction) pour la courbe de vitesse.'
          : 'Saisissez les rapports de boîte et de pont (fiche technique), ou roulez quelques secondes à allure stable dans chaque rapport pour que la boîte soit apprise : '
            + 'le rapport donnera alors les vitesses par rapport et les passages optimaux.');
    }

    // Moteur : couple et puissance
    const sp = tech.specs || {};
    const curve = tech.specCurve;
    const meas = tech.measuredCurve || [];
    const peak = tech.peak;
    gap(10);
    sectionBar('Moteur : couple et puissance');
    const rpmTxt = (r) => (r ? String(r).split('-').map((x) => fmt(Number(x), 0)).join('-') : '');
    row('Couple maxi constructeur', 'N·m', sp.torqueNm ? fmt(sp.torqueNm, 0) : 'Non renseigné');
    row('Régime de couple maxi', 'tr/min', sp.torqueRpm ? rpmTxt(sp.torqueRpm) : 'Non renseigné');
    row('Puissance maxi constructeur', 'kW (ch)', sp.powerKw ? `${fmt(sp.powerKw, 1)} (${fmt(sp.powerKw / KW_PER_CH, 0)})` : 'Non renseignée');
    row('Régime de puissance maxi', 'tr/min', sp.powerRpm ? rpmTxt(sp.powerRpm) : 'Non renseigné');
    if (peak && isNum(peak.torqueNm)) {
      row(`Couple maxi mesuré par le calculateur (à ${fmt(peak.torqueRpm, 0)} tr/min)`, 'N·m', fmt(peak.torqueNm, 0));
      if (sp.torqueNm) row('Couple mesuré / couple constructeur', '%', fmt((100 * peak.torqueNm) / sp.torqueNm, 0));
    }
    if (peak && isNum(peak.powerKw)) {
      row(`Puissance maxi mesurée (à ${fmt(peak.powerRpm, 0)} tr/min)`, 'kW (ch)', `${fmt(peak.powerKw, 1)} (${fmt(peak.powerKw / KW_PER_CH, 0)})`);
      if (sp.powerKw) row('Puissance mesurée / puissance constructeur', '%', fmt((100 * peak.powerKw) / sp.powerKw, 0));
    }
    row('Couple de référence du calculateur (PID 63)', 'N·m', tech.refTorqueNm ? fmt(tech.refTorqueNm, 0) : NA(1));
    if (peak?.at || curve?.adjusted) gap(4);
    if (peak?.at) note(`Pics mesurés : valeurs les plus hautes calculées par le calculateur moteur (PID 62 × PID 63), dernière mise à jour le ${dfmt(peak.at, false)}. `
      + 'Ils n\'atteignent les valeurs constructeur que pied au plancher, moteur chaud.');
    if (curve?.adjusted) note('Puissance maxi impossible au régime saisi avec ce couple maxi : courbe recalée, fiche du véhicule à vérifier.', C.orange);

    if (curve || meas.length) {
      chartBlock(`Courbe caractéristique du moteur${curve ? ' (forme approchée passant par les valeurs constructeur)' : ' (mesurée)'}`, 262, (cx, cy, cw, ch) => {
        const pts = curve?.points || [];
        const R = curve?.redline || tech.redline;
        const maxT = Math.max(1, ...pts.map((p) => p.torqueNm), ...meas.map((p) => p.torqueNm));
        const maxP = Math.max(1, ...pts.map((p) => p.powerKw), ...meas.map((p) => p.powerKw));
        const stepT = niceStepUp((maxT * 1.08) / 5), stepP = niceStepUp((maxP * 1.08) / 5);
        const markers = [];
        if (curve) {
          markers.push({ x: (curve.torqueRpm[0] + curve.torqueRpm[1]) / 2, y: curve.torqueNm, color: '#2563eb', label: `Couple maxi ${fmt(curve.torqueNm, 0)} N·m` });
          markers.push({ x: curve.powerRpm[0], y: curve.powerKw, axis: 'y2', color: C.orange, label: `Puissance maxi ${fmt(curve.powerKw, 0)} kW` });
        }
        xyChart(doc, cx, cy, cw, ch, {
          xDomain: [0, R], yDomain: [0, stepT * 5], y2Domain: [0, stepP * 5],
          xTicks: ticks(0, R, 1000), yTicks: ticks(0, stepT * 5, stepT), y2Ticks: ticks(0, stepP * 5, stepP),
          xLabel: 'Régime moteur (tr/min)', yLabel: 'Couple (N·m)', y2Label: 'Puissance (kW)',
          xBands: tech.band ? [{ from: tech.band.lo, to: tech.band.hi, color: '#dcfce7' }] : [],
          legend: [
            ...(curve ? [{ label: 'Couple (constructeur)', color: '#2563eb' }, { label: 'Puissance (constructeur)', color: C.orange }] : []),
            ...(meas.length ? [{ label: 'Couple mesuré', color: '#1e3a8a', dot: true, noLine: true }, { label: 'Puissance mesurée', color: '#b45309', dot: true, noLine: true }] : []),
            ...(tech.band ? [{ label: `Zone verte ${fmt(tech.band.lo, 0)}-${fmt(tech.band.hi, 0)} tr/min`, color: '#bbf7d0', box: true }] : [])
          ],
          series: [
            ...(pts.length ? [
              { points: pts.map((p) => ({ x: p.rpm, y: p.torqueNm })), color: '#2563eb', width: 1.8 },
              { points: pts.map((p) => ({ x: p.rpm, y: p.powerKw })), color: C.orange, width: 1.8, axis: 'y2' }
            ] : []),
            ...(meas.length ? [
              { points: meas.map((p) => ({ x: p.rpm, y: p.torqueNm })), color: '#1e3a8a', dots: true, line: false, dotR: 1.8 },
              { points: meas.map((p) => ({ x: p.rpm, y: p.powerKw })), color: '#b45309', dots: true, line: false, dotR: 1.8, axis: 'y2' }
            ] : [])
          ],
          markers
        });
      });
    }
  }

  // ═══ 5. Diagnostic atelier ═════════════════════════════════════════════════
  gap(14);
  const h = report.health || {};
  sectionBar('Diagnostic atelier — indice de santé du véhicule');
  {
    const bh = 54;
    ensure(bh);
    strip(bh);
    const color = h.score >= 85 ? C.green : h.score >= 60 ? C.orange : C.red;
    cellBorder(ML + STRIP, W - STRIP, bh);
    doc.font('Helvetica-Bold').fontSize(30).fillColor(color).text(String(h.score ?? '—'), ML + STRIP + 12, y + 10, { width: 70, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(9).fillColor(C.muted).text('/ 100', ML + STRIP + 82, y + 26, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(color).text(safe(h.verdict?.label || ''), ML + STRIP + 130, y + 12, { width: W - STRIP - 140, lineBreak: false });
    doc.font('Helvetica').fontSize(8.5).fillColor(C.text).text(safe(h.verdict?.summary || ''), ML + STRIP + 130, y + 28, { width: W - STRIP - 140 });
    y += bh;
  }

  gap(10);
  sectionBar('Contrôles automatisés des systèmes');
  table(
    [{ title: 'Système', w: 140, align: 'left' }, { title: 'Valeur', w: 110 }, { title: 'Détail', w: 195, align: 'left' }, { title: 'État', w: 60 }],
    (h.checks || []).map((c) => [
      { text: c.system, bold: true, align: 'left' },
      c.value || '',
      { text: c.detail || '', align: 'left' },
      { text: c.status === 'ok' ? 'OK' : c.status === 'warn' ? 'À surveiller' : 'Critique', dot: c.status === 'ok' ? 'green' : c.status === 'warn' ? 'orange' : 'red', align: 'left' }
    ]),
    { size: 7.6 }
  );

  // ─── Données lues par le boîtier ───────────────────────────────────────────
  const snap = report.telemetrySnapshot || null;
  const pidStats = s?.pids || {};
  gap(10);
  sectionBar('Données lues par le boîtier OBD-II');
  sub('Liaison et identification', snap ? `Dernière lecture : ${dfmt(snap.capturedAt) || ''}` : '');
  if (!snap) {
    table([{ title: '', w: W - STRIP }], [[{ text: 'Aucune lecture du boîtier pour ce véhicule.', color: C.muted, align: 'left' }]], { header: false });
  } else {
    row('Source de la lecture', '', snap.simulated ? 'SIMULATEUR DU SITE (pas une vraie voiture)' : (sourceLabel(snap.conn_mode || snap.source) || NA(1)));
    row('Protocole OBD-II', '', snap.proto || NA(1));
    row('Interface de diagnostic', '', snap.elm || NA(1));
    row('Calculateurs OBD qui répondent', 'nb', isNum(snap.ecus) && snap.ecus > 0 ? fmt(snap.ecus, 0) : NA(1));
    row('VIN lu dans la voiture (mode 09)', '', snap.ecu_vin || NA(1),
      snap.ecu_vin ? (v.vin && snap.ecu_vin !== v.vin ? 'orange' : 'green') : null);
    if (snap.vin_make) row('Décodage du VIN par le boîtier (sans internet)', '', [snap.vin_make, snap.vin_country, snap.vin_year].filter(Boolean).join(' · '));
    row('Moteur tournant à la lecture', '', snap.engine_running == null ? NA(1) : snap.engine_running ? 'Oui' : 'Non');
    row('Voyant moteur (MIL)', '', snap.mil == null ? NA(1) : snap.mil ? 'Allumé' : 'Éteint', snap.mil == null ? null : snap.mil ? 'red' : 'green');
  }

  {
    const pv = (x, d) => (isNum(x) ? fmt(x, d) : '—');
    const shown = READ_PIDS.filter(([k]) => isNum(snap?.[k]) || pidStats[k]);
    const missing = READ_PIDS.filter(([k]) => !(isNum(snap?.[k]) || pidStats[k])).map(([, label]) => label.split(' (')[0]);
    sub('Valeurs lues', s ? `Période : ${s.tripCount > 1 ? `${s.tripCount} parcours` : '1 parcours'}, ${fmt(s.frames, 0)} trames` : '');
    table(
      [{ title: 'Paramètre', w: 150, align: 'left' }, { title: 'PID 01', w: 42 }, { title: 'Unité', w: 42 }, { title: 'Dernière lecture', w: 71 },
        { title: 'Mini', w: 50 }, { title: 'Moyenne', w: 50 }, { title: 'Maxi', w: 50 }, { title: 'Lectures', w: 50 }],
      shown.length
        ? shown.map(([k, label, pid, unit, d]) => {
          const st = pidStats[k];
          return [{ text: label, align: 'left' }, pid, unit, { text: pv(snap?.[k], d), bold: true }, pv(st?.min, d), pv(st?.avg, d), pv(st?.max, d), st ? fmt(st.n, 0) : '—'];
        })
        : [[{ text: 'Aucune valeur lue pour ce véhicule.', color: C.muted, align: 'left' }, '', '', '', '', '', '', '']],
      { size: 7.3, minH: 13 }
    );
    if (missing.length && missing.length < READ_PIDS.length) {
      gap(4);
      note(`Non lus par le boîtier sur ce véhicule (signal absent ou non annoncé par la voiture) : ${missing.join(', ')}. Une valeur non lue n'est jamais comptée comme 0.`);
    }
  }

  if (snap && (snap.ff_dtc || isNum(snap.ff_rpm))) {
    sub('Image figée (freeze frame) : conditions au moment du défaut', snap.ff_dtc ? `Code ${snap.ff_dtc}` : '');
    row('Régime moteur', 'tr/min', isNum(snap.ff_rpm) ? fmt(snap.ff_rpm, 0) : NA(1));
    row('Vitesse du véhicule', 'km/h', isNum(snap.ff_spd) ? fmt(snap.ff_spd, 0) : NA(1));
    row('Température du liquide de refroidissement', '°C', isNum(snap.ff_tmp) ? fmt(snap.ff_tmp, 0) : NA(1));
    row('Charge moteur', '%', isNum(snap.ff_load) ? fmt(snap.ff_load, 0) : NA(1));
  }

  if (snap) {
    sub('Moniteurs de disponibilité (readiness)', snap.readiness_known ? (snap.diesel ? 'Moteur diesel' : 'Moteur essence') : '');
    if (!snap.readiness_known || !snap.sys) {
      table([{ title: '', w: W - STRIP }], [[{ text: 'Moniteurs non lus (voiture non branchée ou réponse absente).', color: C.muted, align: 'left' }]], { header: false });
    } else {
      const cell = ([k, label]) => {
        const okm = snap.sys[k] !== false;
        return [{ text: label, align: 'left' }, { text: okm ? 'Prêt' : 'Non prêt', dot: okm ? 'green' : 'orange', align: 'left' }];
      };
      const rowsR = [];
      for (let i = 0; i < READINESS.length; i += 2) rowsR.push([...cell(READINESS[i]), ...(READINESS[i + 1] ? cell(READINESS[i + 1]) : ['', ''])]);
      table([{ title: 'Moniteur', w: 165, align: 'left' }, { title: 'État', w: 87.5 }, { title: 'Moniteur', w: 165, align: 'left' }, { title: 'État', w: 87.5 }], rowsR, { size: 7.5, minH: 14 });
      gap(4);
      note('Prêt : autotest du calculateur terminé depuis le dernier effacement des codes. Non prêt : autotest à refaire en roulant (contrôle technique refusé si plusieurs moniteurs ne sont pas prêts).');
    }
  }

  const m06 = Array.isArray(snap?.mode06) ? snap.mode06 : [];
  if (m06.length) {
    const fails = m06.filter((t) => !t.pass);
    sub('Autotests des moniteurs (mode 06)', `${m06.length} tests lus, ${fails.length} hors limites`);
    const list = [...fails, ...m06.filter((t) => t.pass)].slice(0, 40);
    const num06 = (x, t) => (isNum(x) ? `${fmt(x, Number.isInteger(x) ? 0 : 3)}${t.unit ? ` ${t.unit}` : ''}` : '');
    table(
      [{ title: 'Moniteur', w: 120, align: 'left' }, { title: 'Test', w: 150, align: 'left' }, { title: 'Valeur', w: 62 }, { title: 'Mini', w: 58 }, { title: 'Maxi', w: 58 }, { title: 'Résultat', w: 57 }],
      list.map((t) => [
        { text: t.monitor || '', align: 'left' },
        { text: t.test || '', align: 'left' },
        { text: num06(t.value, t), bold: true },
        num06(t.min, t),
        num06(t.max, t),
        { text: t.pass ? 'Bon' : 'Hors limites', dot: t.pass ? 'green' : 'red', align: 'left' }
      ]),
      { size: 7, minH: 13 }
    );
    if (m06.length > list.length || m06.some((t) => !t.scaled)) gap(4);
    if (m06.length > list.length) note(`${m06.length - list.length} autres tests dans les limites non affichés.`);
    if (m06.some((t) => !t.scaled)) note('Valeur sans unité : valeur brute du calculateur (unité non définie par la norme pour ce test).');
  }

  const dtcs = report.dtcs || [];
  gap(10);
  sectionBar(`Analyse détaillée des codes défaut (${dtcs.length})`);
  if (!dtcs.length) {
    table([{ title: '', w: W - STRIP }], [[{ text: 'Aucun code défaut enregistré pour ce véhicule.', color: C.green, bold: true, align: 'left' }]], { header: false });
  } else {
    for (const d of dtcs) {
      const state = d.activeNow ? 'Actif en direct' : d.cleared ? 'Effacé' : 'Non effacé';
      table(
        [{ title: '', w: 70 }, { title: '', w: 325, align: 'left' }, { title: '', w: 110 }],
        [[
          { text: d.code, mono: true, color: d.severity === 'critical' ? C.red : C.text },
          { text: `${d.desc || ''}${d.system ? `  (${d.system})` : ''}`, bold: true, align: 'left' },
          { text: `${state} (x${d.occurrenceCount || 1})`, dot: d.activeNow || !d.cleared ? 'red' : 'green', align: 'left' }
        ]],
        { header: false, size: 7.8 }
      );
      const lines = [
        ['Causes probables', (d.causes || []).join(' • ')],
        ['Symptômes', (d.symptoms || []).join(' • ')],
        ['Actions recommandées', (d.solutions || []).join(' • ')]
      ].filter(([, t]) => t);
      if (lines.length) {
        table([{ title: '', w: 110, align: 'left' }, { title: '', w: 395, align: 'left' }],
          lines.map(([k, t]) => [{ text: k, bold: true, color: C.brand, align: 'left' }, { text: t, align: 'left' }]),
          { header: false, size: 7.4, minH: 13 });
      }
      gap(4);
    }
  }

  // ─── Pré-diagnostic IA (dernière analyse gardée pour cette voiture) ───────
  const ai = report.ai;
  if (ai && ai.diagnosis) {
    const dg = ai.diagnosis;
    const grav = AI_GRAVITY[dg.gravite] || [dg.gravite || '', 'none'];
    const drive = AI_DRIVE[dg.peut_rouler] || [dg.peut_rouler || '', 'none'];
    gap(6);
    sectionBar('Pré-diagnostic par intelligence artificielle (indicatif)');
    row('Gravité estimée', '', grav[0], grav[1]);
    row('Le véhicule peut rouler', '', drive[0], drive[1]);
    row('Analyse du', '', `${dfmt(ai.created_at, false) || ''}${ai.dtc_codes?.length ? ` — codes ${ai.dtc_codes.join(', ')}` : ' — aucun code défaut'}`);
    if (dg.resume) {
      table([{ title: '', w: W - STRIP }], [[{ text: dg.resume, align: 'left' }]], { header: false, size: 7.8 });
    }
    const causes = (dg.causes || []).slice(0, 6);
    if (causes.length) {
      sub('Causes probables');
      table(
        [{ title: 'Cause', w: 135, align: 'left' }, { title: 'Probabilité', w: 70 }, { title: 'Explication, vérifications et pièces', w: 300, align: 'left' }],
        causes.map((c) => [
          { text: c.titre || '', bold: true, align: 'left' },
          { text: (c.probabilite || '').charAt(0).toUpperCase() + (c.probabilite || '').slice(1), dot: AI_PROB[c.probabilite] || 'none', align: 'left' },
          { text: [c.explication, c.verifications?.length ? `Vérifier : ${c.verifications.join(' • ')}` : '', c.pieces?.length ? `Pièces : ${c.pieces.join(', ')}` : '']
            .filter(Boolean).join('\n'), align: 'left' }
        ]),
        { size: 7.3, minH: 14 }
      );
    }
    const extra = [
      ['Actions immédiates', (dg.actions_immediates || []).join(' • ')],
      ['Conseils de conduite', dg.conseils_conduite || ''],
      ['Données à vérifier', (dg.donnees_a_verifier || []).join(' • ')]
    ].filter(([, t]) => t);
    if (extra.length) {
      table([{ title: '', w: 120, align: 'left' }, { title: '', w: 385, align: 'left' }],
        extra.map(([k, t]) => [{ text: k, bold: true, color: C.brand, align: 'left' }, { text: t, align: 'left' }]),
        { header: false, size: 7.3, minH: 13 });
    }
    gap(4);
    note(`Analyse générée automatiquement par un modèle d'IA${ai.model ? ` (${ai.model})` : ''} à partir des données lues par le boîtier : à confirmer par le technicien, elle ne remplace pas un contrôle.`);
  }

  const mods = report.modules;
  gap(6);
  sectionBar('Calculateurs du véhicule');
  if (!mods) {
    table([{ title: '', w: W - STRIP }], [[{ text: 'Calculateurs non lus pour ce véhicule (page Moniteurs, « Lire les calculateurs », voiture branchée).', color: C.muted, align: 'left' }]], { header: false });
  } else if (mods.error) {
    table([{ title: '', w: W - STRIP }], [[{ text: `Lecture du ${dfmt(mods.scannedAt, false)} : ${mods.error}`, color: C.red, align: 'left' }]], { header: false });
  } else {
    const names = Object.fromEntries((report.moduleCatalog || []).map((m) => [m.id, m.name]));
    const stateTxt = { ok: 'Sans défaut', fault: 'En défaut', no_dtc: 'Répond (défauts non lus)', absent: 'Ne répond pas', unread: 'Non lu' };
    const stateDot = { ok: 'green', fault: 'red', no_dtc: 'orange', absent: 'none', unread: 'none' };
    note(`Lecture du ${dfmt(mods.scannedAt, false)} : ${mods.summary.answering}/${mods.summary.total} calculateurs répondent, ${mods.summary.faulty} en défaut.`, C.text, 8);
    table(
      [{ title: 'Calculateur', w: 70 }, { title: 'Désignation', w: 175, align: 'left' }, { title: 'État', w: 110, align: 'left' }, { title: 'Codes défaut', w: 150, align: 'left' }],
      (mods.modules || []).map((m) => [
        { text: m.id, bold: true },
        { text: names[m.id] || m.name || '', align: 'left' },
        { text: stateTxt[m.state] || m.state || '', dot: stateDot[m.state] || 'none', align: 'left' },
        { text: (m.dtcs || []).map((x) => x.full || x.code).join(', '), align: 'left' }
      ]),
      { size: 7.4, minH: 13 }
    );
  }

  const maint = report.maintenancePlan || [];
  if (maint.length) {
    gap(10);
    sectionBar('Plan d\'entretien et préconisations atelier');
    table(
      [{ title: 'Échéance', w: 120 }, { title: 'Opération', w: 300, align: 'left' }, { title: 'Priorité', w: 85 }],
      maint.map((m) => [
        { text: m.interval || '', bold: true },
        { text: m.item || '', align: 'left' },
        { text: m.priority || '', dot: m.priority === 'Critique' ? 'red' : m.priority === 'Haute' ? 'orange' : 'green', align: 'left' }
      ]),
      { size: 7.6 }
    );
  }

  const sessions = (report.sessions || []).slice(0, 12);
  gap(10);
  sectionBar(`Historique des interventions sur ce véhicule (${report.sessionsTotal || 0})`);
  table(
    [{ title: 'Date', w: 95 }, { title: 'Source', w: 75 }, { title: 'Codes défaut', w: 140, align: 'left' }, { title: 'Temp. / Tension', w: 80 }, { title: 'Statut', w: 50 }, { title: 'Notes', w: 65, align: 'left' }],
    sessions.length
      ? sessions.map((x) => [
        dfmt(x.created_at, false) || '',
        sourceLabel(x.source),
        { text: (x.dtc_codes || []).join(', ') || 'Aucun', color: (x.dtc_codes || []).length ? C.red : C.green, align: 'left' },
        `${isNum(x.temp) ? fmt(x.temp, 0) : '—'} °C / ${isNum(x.volt) ? fmt(x.volt, 1) : '—'} V`,
        x.cleared ? 'Effacé' : 'Actif',
        { text: x.notes || '', align: 'left' }
      ])
      : [[{ text: 'Aucune session enregistrée', color: C.muted }, '', '', '', '', '']],
    { size: 7.2, minH: 13 }
  );

  gap(10);
  {
    const notes = String(opts.notes || '').trim();
    doc.font('Helvetica').fontSize(8.5);
    const nh = Math.max(56, notes ? doc.heightOfString(safe(notes), { width: W - 20 }) + 14 : 56);
    section = null;
    ensure(17 + nh + 110);   // bandeau, observations et signatures sur la même page
    sectionBar('Observations et visa');
    doc.font('Helvetica').fontSize(8.5);
    doc.rect(ML, y, W, nh).lineWidth(0.6).strokeColor(C.border).stroke();
    doc.fillColor(notes ? C.text : C.faint).text(safe(notes || 'Observations du technicien :'), ML + 10, y + 7, { width: W - 20 });
    y += nh + 10;
    const bw = (W - 14) / 2;
    [['Technicien — nom et signature', ML], ['Client — « lu et approuvé »', ML + bw + 14]].forEach(([t, x]) => {
      doc.rect(x, y, bw, 74).lineWidth(0.6).strokeColor(C.border).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text(safe(t), x + 8, y + 6, { lineBreak: false });
    });
    y += 84;
    doc.font('Helvetica').fontSize(7).fillColor(C.muted)
      .text(safe(`Rapport généré le ${dfmt(report.generatedAt)} par Inovaria OBD II Studio à partir des données lues par le boîtier OBD-II.`), ML, y, { width: W });
  }
  section = null;

  // ═══ Annexes ═══════════════════════════════════════════════════════════════
  const rpmCols = colLabels(BANDS.rpm, 'rpm');
  const band = s?.band || { lo: 1500, hi: 2500 };
  const zoneCols = rpmCols.map((c) => c.mid >= band.lo && c.mid <= band.hi);
  const colColor = rpmCols.map((c, i) => (c.mid < band.lo ? (i === 0 ? '#4b5563' : '#9ca3af') : c.mid <= band.hi ? '#22c55e' : c.mid <= band.hi + 1000 ? '#3b82f6' : c.mid < 4000 ? '#8b5cf6' : '#e11d48'));
  const loadRows = colLabels(BANDS.load, 'load');
  const speedRows = colLabels(BANDS.speed, 'speed');

  const annexes = [
    { key: 'g1', n: 1, title: 'Temps (Charge, Régime moteur)', data: s?.grids?.tLoad, rows: loadRows, zTitle: 'Temps (%)', rowTitle: 'Charge moteur (%)' },
    { key: 'g2', n: 2, title: 'Temps moteur tournant (Vitesse, Régime moteur)', data: s?.grids?.tSpeed, rows: speedRows, zTitle: 'Temps (%)', rowTitle: 'Vitesse (km/h)' },
    { key: 'g3', n: 3, title: 'Carburant consommé (Charge, Régime moteur)', data: s?.grids?.fLoad, rows: loadRows, zTitle: 'Consommation (%)', rowTitle: 'Charge moteur (%)' },
    { key: 'g4', n: 4, title: 'Carburant consommé (Vitesse, Régime moteur)', data: s?.grids?.fSpeed, rows: speedRows, zTitle: 'Consommation (%)', rowTitle: 'Vitesse (km/h)' }
  ];
  for (const a of annexes) {
    if (!annex[a.key] || !a.data) continue;
    newPage();
    doc.addNamedDestination(a.key);
    annexTitle(a.title, a.key);
    chart3d(doc, ML, y, W, 350, a.data, { rows: a.rows, cols: rpmCols, colColor, zTitle: a.zTitle, rowTitle: a.rowTitle, colTitle: 'Régime moteur (tr/min)' });
    y += 358;
    gridTable(doc, ML, y, a.data, a.rows, rpmCols, zoneCols, a.zTitle, a.rowTitle);
  }

  if (annex.g5) {
    newPage();
    doc.addNamedDestination('g5');
    annexTitle('Rapport engagé au démarrage', 'g5');
    const maxGear = Math.max(1, ...Object.keys(s.gearStarts || {}).map(Number), ...Object.keys(s.gearTimePct || {}).map(Number));
    const gears = Array.from({ length: Math.min(9, maxGear) }, (_, i) => i + 1);
    const gl = (g) => (g === 1 ? '1re' : `${g}e`);
    barChart(doc, ML, y, W, 270, gears.map((g) => ({ label: gl(g), value: s.gearStarts?.[g] || 0 })),
      { yTitle: 'Nombre de démarrages (nb)', xTitle: 'Rapport engagé', digits: 0, empty: s.gearStarts ? '' : 'Rapport au démarrage non disponible (1)' });
    y += 290;
    annexTitle('Répartition du temps par rapport engagé (véhicule roulant)', 'g5', false);
    barChart(doc, ML, y, W, 270, gears.map((g) => ({ label: gl(g), value: s.gearTimePct?.[g] || 0 })),
      { yTitle: 'Temps (%)', xTitle: 'Rapport engagé', digits: 1, suffix: ' %', empty: s.gearTimePct ? '' : 'Rapports non disponibles (1)' });
  }

  function annexTitle(title, key, withVehicle = true) {
    doc.font('Helvetica').fontSize(14).fillColor(C.text).text(safe(title), ML, y, { width: W, align: 'center', lineBreak: false });
    const back = backTo[key] || 'p1';
    doc.font('Helvetica').fontSize(8.5).fillColor(C.text)
      .text('Retour', PAGE_W - ML - 40, y + 4, { width: 40, align: 'right', underline: true, goTo: back, lineBreak: false });
    y += 22;
    if (withVehicle) {
      doc.font('Helvetica').fontSize(8).fillColor(C.muted);
      doc.text(fitText(`Véhicule : ${vehLine}`, W / 2, 8), ML + 12, y, { lineBreak: false });
      doc.text(safe(periodLine), ML + W / 2, y, { width: W / 2 - 12, align: 'right', lineBreak: false });
      y += 16;
    }
  }

  // ─── Pieds de page ──────────────────────────────────────────────────────────
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    footer(i + 1, range.count);
  }
}

// Libellés des bandes : rpm « 1 000 <x< 1 250 », lignes « 10<x<20 »
function colLabels(edges, kind) {
  const out = [];
  const n = (x) => fmt(x, 0);
  for (let i = 0; i <= edges.length; i += 1) {
    const lo = i === 0 ? null : edges[i - 1];
    const hi = i === edges.length ? null : edges[i];
    let label, top, bottom;
    if (lo === null) { label = `< ${n(hi)}`; top = `< ${n(hi)}`; bottom = ''; }
    else if (hi === null) { label = `> ${n(lo)}`; top = `> ${n(lo)}`; bottom = ''; }
    else { label = `${n(lo)}<x<${n(hi)}`; top = n(lo); bottom = n(hi); }
    if (kind === 'speed' && i === 0) { label = '0 (arrêt)'; top = 'arrêt'; }
    const mid = lo === null ? (kind === 'rpm' ? 600 : 0) : hi === null ? lo + (kind === 'rpm' ? 500 : 10) : (lo + hi) / 2;
    out.push({ label, top, bottom, mid, short: lo === null ? `< ${n(hi)}` : hi === null ? `> ${n(lo)}` : `${n(lo)}-${n(hi)}` });
  }
  return out;
}

function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// ─── Graphique 3D (barres isométriques) ───────────────────────────────────────
function chart3d(doc, x, y, w, h, data, o) {
  const ny = data.length;
  const nx = data[0].length;
  doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(C.border).stroke();
  const ux = 1, uy = 0.30, vx = 0.80, vy = 0.38;
  const k = (w - 150) / (nx * ux + ny * vx);
  const depth = k * (nx * uy + ny * vy);
  const top = 22;
  const Hz = h - top - depth - 52;
  const ox = x + 75 + ny * vx * k;
  const oy = y + top + Hz;
  const maxV = Math.max(...data.flat());
  const zMax = niceMax(maxV);
  const P = (i, j, z = 0) => [ox + (i * ux - j * vx) * k, oy + (i * uy + j * vy) * k - (z / zMax) * Hz];
  const poly = (pts, fill, stroke) => {
    doc.polygon(...pts);
    if (stroke) doc.lineWidth(0.4).fillAndStroke(fill, stroke); else doc.fill(fill);
  };

  // Parois et sol
  poly([P(0, 0), P(nx, 0), P(nx, 0, zMax), P(0, 0, zMax)], '#e9edf2');
  poly([P(0, 0), P(0, ny), P(0, ny, zMax), P(0, 0, zMax)], '#e2e7ed');
  poly([P(0, 0), P(nx, 0), P(nx, ny), P(0, ny)], '#dbe2ea');
  doc.lineWidth(0.5).strokeColor('#ffffff');
  const ticks = 5;
  for (let t = 0; t <= ticks; t += 1) {
    const z = (zMax * t) / ticks;
    doc.moveTo(...P(0, ny, z)).lineTo(...P(0, 0, z)).lineTo(...P(nx, 0, z)).stroke();
    const [lx, ly] = P(0, ny, z);
    doc.font('Helvetica').fontSize(6.5).fillColor(C.text)
      .text(fmt(z, zMax < 5 ? 1 : 0), lx - 34, ly - 3, { width: 30, align: 'right', lineBreak: false });
  }
  for (let i = 0; i <= nx; i += 1) {
    doc.moveTo(...P(i, 0)).lineTo(...P(i, ny)).strokeColor('#ffffff').stroke();
    doc.moveTo(...P(i, 0)).lineTo(...P(i, 0, zMax)).stroke();
  }
  for (let j = 0; j <= ny; j += 1) {
    doc.moveTo(...P(0, j)).lineTo(...P(nx, j)).stroke();
    doc.moveTo(...P(0, j)).lineTo(...P(0, j, zMax)).stroke();
  }

  // Barres, de l'arrière vers l'avant
  const cells = [];
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) if (data[j][i] > 0) cells.push([i, j, data[j][i]]);
  cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  const inset = 0.12;
  for (const [i, j, val] of cells) {
    const z = Math.max(val, zMax * 0.006);
    const base = o.colColor[i] || '#3b82f6';
    const i0 = i + inset, i1 = i + 1 - inset, j0 = j + inset, j1 = j + 1 - inset;
    const edge = darken(base, 0.35);
    poly([P(i1, j0), P(i1, j1), P(i1, j1, z), P(i1, j0, z)], darken(base, 0.08), edge);     // face côté régime
    poly([P(i0, j1), P(i1, j1), P(i1, j1, z), P(i0, j1, z)], darken(base, 0.28), edge);     // face avant
    poly([P(i0, j0, z), P(i1, j0, z), P(i1, j1, z), P(i0, j1, z)], lighten(base, 0.3), edge);   // dessus
  }

  // Libellés des axes
  doc.font('Helvetica').fontSize(6.3).fillColor(C.text);
  o.cols.forEach((c, i) => {
    const [ax, ay] = P(i + 0.5, ny);
    const t = safe(c.short);
    const tw = doc.widthOfString(t);
    doc.save();
    doc.rotate(-38, { origin: [ax - 2, ay + 5] });
    doc.text(t, ax - 2 - tw, ay + 2, { lineBreak: false });
    doc.restore();
  });
  // Lignes (charge, vitesse) le long du bord avant droit : texte vers le bas à droite,
  // presque perpendiculaire au bord pour que les libellés voisins ne se chevauchent pas
  o.rows.forEach((r, j) => {
    const [ax, ay] = P(nx, j + 0.5);
    doc.save();
    doc.rotate(58, { origin: [ax + 4, ay + 2] });
    doc.text(safe(r.short || r.label), ax + 4, ay - 1, { lineBreak: false });
    doc.restore();
  });
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.text);
  doc.text(safe(o.zTitle), x + 10, y + 8, { lineBreak: false });
  doc.text(safe(o.colTitle), x + 10, y + h - 14, { lineBreak: false });
  doc.text(safe(o.rowTitle), x + w - 160, y + h - 14, { width: 150, align: 'right', lineBreak: false });
}

// ─── Tableau croisé (lignes × colonnes de régime, en %) ───────────────────────
function gridTable(doc, x, y, data, rows, cols, zoneCols, zTitle, rowTitle) {
  const first = 70, last = 42;
  const cw = (W - first - last) / cols.length;
  const hh = 22, rh = 12;
  doc.font('Helvetica-Bold').fontSize(7).fillColor(C.text);
  doc.text(safe(zTitle), x, y, { lineBreak: false });
  doc.text('Régime moteur (tr/min)', x, y, { width: W, align: 'right', lineBreak: false });
  y += 10;
  const cell = (cx, cy, w, h, fill) => {
    if (fill) doc.rect(cx, cy, w, h).fill(fill);
    doc.rect(cx, cy, w, h).lineWidth(0.4).strokeColor('#9aa5b1').stroke();
  };
  // En-tête
  cell(x, y, first, hh, null);
  cols.forEach((c, i) => {
    const cx = x + first + i * cw;
    cell(cx, y, cw, hh, zoneCols[i] ? C.zone : C.sub);
    doc.font('Helvetica-Bold').fontSize(6.3).fillColor(C.brand);
    if (c.bottom) {
      doc.text(safe(c.top), cx, y + 3, { width: cw, align: 'center', lineBreak: false });
      doc.text('<x<', cx, y + 9, { width: cw, align: 'center', lineBreak: false });
      doc.text(safe(c.bottom), cx, y + 15, { width: cw, align: 'center', lineBreak: false });
    } else {
      doc.text(safe(c.top), cx, y + 8, { width: cw, align: 'center', lineBreak: false });
    }
  });
  cell(x + first + cols.length * cw, y, last, hh, C.sub);
  doc.font('Helvetica-Bold').fontSize(7).fillColor(C.brand).text('Total', x + first + cols.length * cw, y + 8, { width: last, align: 'center', lineBreak: false });
  y += hh;

  const colTot = new Array(cols.length).fill(0);
  const val = (v, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.6).fillColor(C.text);
    return v > 0 ? fmt(v, 2) : '';
  };
  rows.forEach((r, j) => {
    cell(x, y, first, rh, C.sub);
    doc.font('Helvetica-Bold').fontSize(6.6).fillColor(C.text).text(safe(r.label), x, y + 3, { width: first, align: 'center', lineBreak: false });
    let rt = 0;
    cols.forEach((c, i) => {
      const v = data[j][i] || 0;
      rt += v; colTot[i] += v;
      const cx = x + first + i * cw;
      cell(cx, y, cw, rh, zoneCols[i] ? C.zone : j % 2 ? '#f7f9fb' : null);
      doc.text(val(v), cx, y + 3, { width: cw, align: 'center', lineBreak: false });
    });
    const tx = x + first + cols.length * cw;
    cell(tx, y, last, rh, null);
    doc.font('Helvetica-Bold').fontSize(6.6).fillColor(C.text).text(fmt(rt, 2), tx, y + 3, { width: last, align: 'center', lineBreak: false });
    y += rh;
  });
  cell(x, y, first, rh, C.sub);
  doc.font('Helvetica-Bold').fontSize(6.6).fillColor(C.text).text('Total', x, y + 3, { width: first, align: 'center', lineBreak: false });
  let all = 0;
  cols.forEach((c, i) => {
    const cx = x + first + i * cw;
    all += colTot[i];
    cell(cx, y, cw, rh, zoneCols[i] ? C.zone : null);
    doc.font('Helvetica-Bold').fontSize(6.6).fillColor(C.text).text(fmt(colTot[i], 2), cx, y + 3, { width: cw, align: 'center', lineBreak: false });
  });
  const tx = x + first + cols.length * cw;
  cell(tx, y, last, rh, null);
  doc.font('Helvetica-Bold').fontSize(6.6).fillColor(C.text).text(fmt(all, 0), tx, y + 3, { width: last, align: 'center', lineBreak: false });
  y += rh + 2;
  doc.font('Helvetica-Bold').fontSize(7).fillColor(C.text).text(safe(rowTitle), x, y, { lineBreak: false });
  doc.font('Helvetica').fontSize(6.8).fillColor(C.muted)
    .text('Colonnes en vert : zone verte (plage de régime économique). Valeurs en % du total de la période.', x, y, { width: W, align: 'right', lineBreak: false });
}

// ─── Histogramme (barres dégradées) ───────────────────────────────────────────
function barChart(doc, x, y, w, h, items, o) {
  doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(C.border).stroke();
  const left = x + 58, right = x + w - 16, topY = y + 16, bottom = y + h - 40;
  const maxV = niceMax(Math.max(0, ...items.map((i) => i.value)));
  const ticks = 5;
  doc.font('Helvetica').fontSize(6.8).fillColor(C.text);
  for (let t = 0; t <= ticks; t += 1) {
    const v = (maxV * t) / ticks;
    const yy = bottom - ((bottom - topY) * t) / ticks;
    doc.moveTo(left, yy).lineTo(right, yy).lineWidth(0.4).strokeColor('#e3e8ee').stroke();
    doc.fillColor(C.text).text(`${fmt(v, o.digits && maxV < 10 ? 1 : 0)}${o.suffix || ''}`, x + 6, yy - 3, { width: left - x - 12, align: 'right', lineBreak: false });
  }
  doc.moveTo(left, topY).lineTo(left, bottom).lineTo(right, bottom).lineWidth(1).strokeColor(C.text).stroke();
  const slot = (right - left) / Math.max(1, items.length);
  const bw = Math.min(56, slot * 0.6);
  items.forEach((it, i) => {
    const cx = left + slot * (i + 0.5);
    const bh = maxV > 0 ? ((bottom - topY) * it.value) / maxV : 0;
    if (bh > 0) {
      const g = doc.linearGradient(cx - bw / 2, 0, cx + bw / 2, 0);
      g.stop(0, '#b8cfe6').stop(0.5, '#2f6fae').stop(1, '#b8cfe6');
      doc.rect(cx - bw / 2, bottom - bh, bw, bh).fill(g);
      doc.rect(cx - bw / 2, bottom - bh, bw, bh).lineWidth(0.6).strokeColor('#1f2933').stroke();
      doc.font('Helvetica-Bold').fontSize(7).fillColor(C.text)
        .text(`${fmt(it.value, o.digits)}${o.suffix || ''}`, cx - 30, bottom - bh - 10, { width: 60, align: 'center', lineBreak: false });
    }
    doc.font('Helvetica').fontSize(7.5).fillColor(C.text).text(safe(it.label), cx - 30, bottom + 5, { width: 60, align: 'center', lineBreak: false });
  });
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.text);
  doc.text(safe(o.xTitle), x, y + h - 18, { width: w, align: 'center', lineBreak: false });
  doc.save();
  doc.rotate(-90, { origin: [x + 12, y + h / 2] });
  doc.text(safe(o.yTitle), x + 12 - 80, y + h / 2 - 4, { width: 160, align: 'center', lineBreak: false });
  doc.restore();
  if (o.empty) {
    doc.font('Helvetica').fontSize(9).fillColor(C.muted).text(safe(o.empty), x, y + h / 2 - 20, { width: w, align: 'center', lineBreak: false });
  }
}

// ─── Graduations ──────────────────────────────────────────────────────────────
function ticks(lo, hi, step) {
  const out = [];
  if (!(step > 0)) return out;
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}
// Pas « rond » pour environ n graduations sur [0, range]
function niceStep(range, n) {
  return niceStepUp(range / Math.max(1, n));
}
// Plus petit pas rond (1, 2, 2,5, 5 × 10^p) supérieur ou égal à v
function niceStepUp(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v - 1e-9) return m * p;
  return 10 * p;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ─── Courbes x / y (un ou deux axes verticaux) ────────────────────────────────
// o : xDomain, yDomain, y2Domain?, xTicks, yTicks, y2Ticks?, xLabel, yLabel, y2Label?,
//     xBands / yBands [{ from, to, color, label? }], legend [{ label, color, width?, dot?, box?, noLine? }],
//     series [{ points [{x,y}], color, width?, dash? [on, off], axis? 'y2', dots?, dotR?, line? false, endLabel? { text, at } }],
//     markers [{ x, y, axis?, color, label }]
function xyChart(doc, x, y, w, h, o) {
  doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(C.border).stroke();
  // Légende (en haut, sur une ou plusieurs lignes)
  let lx = x + 10, ly = y + 7;
  doc.font('Helvetica').fontSize(6.8);
  for (const l of o.legend || []) {
    const label = safe(l.label);
    const tw = doc.widthOfString(label);
    if (lx + 22 + tw > x + w - 10) { lx = x + 10; ly += 11; }
    if (l.box) {
      doc.rect(lx, ly - 0.5, 16, 7).fill(l.color);
    } else {
      if (!l.noLine) {
        if (l.dash) doc.dash(l.dash[0], { space: l.dash[1] });
        doc.moveTo(lx, ly + 3).lineTo(lx + 16, ly + 3).lineWidth(l.width || 1.6).strokeColor(l.color).stroke();
        doc.undash();
      }
      if (l.dot) doc.circle(lx + 8, ly + 3, 2.2).fill(l.color);
    }
    doc.font('Helvetica').fontSize(6.8).fillColor(C.text).text(label, lx + 20, ly, { lineBreak: false });
    lx += 20 + tw + 14;
  }
  const left = x + 48;
  const right = x + w - (o.y2Domain ? 48 : 18);
  const top = ly + 18;
  const bottom = y + h - 30;
  const [x0, x1] = o.xDomain;
  const scaleY = (dom) => (v) => bottom - ((v - dom[0]) / (dom[1] - dom[0])) * (bottom - top);
  const X = (v) => left + ((v - x0) / (x1 - x0)) * (right - left);
  const Y = scaleY(o.yDomain);
  const Y2 = o.y2Domain ? scaleY(o.y2Domain) : Y;
  const yOf = (axis) => (axis === 'y2' ? Y2 : Y);

  // Bandes
  for (const b of o.xBands || []) {
    const a = X(Math.max(x0, b.from)), c = X(Math.min(x1, b.to));
    if (c > a) doc.rect(a, top, c - a, bottom - top).fill(b.color);
  }
  for (const b of o.yBands || []) {
    const a = Y(Math.min(o.yDomain[1], b.to)), c = Y(Math.max(o.yDomain[0], b.from));
    if (c > a) {
      doc.rect(left, a, right - left, c - a).fill(b.color);
      doc.moveTo(left, c).lineTo(right, c).lineWidth(0.6).strokeColor('#f87171').stroke();
      if (b.label) doc.font('Helvetica').fontSize(6.3).fillColor(C.red).text(safe(b.label), left + 4, a + 3, { lineBreak: false });
    }
  }
  // Grille et graduations
  doc.font('Helvetica').fontSize(6.6);
  for (const t of o.xTicks || []) {
    const px = X(t);
    doc.moveTo(px, top).lineTo(px, bottom).lineWidth(0.3).strokeColor('#dde3ea').stroke();
    doc.fillColor(C.text).text(fmt(t, 0), px - 20, bottom + 4, { width: 40, align: 'center', lineBreak: false });
  }
  for (const t of o.yTicks || []) {
    const py = Y(t);
    doc.moveTo(left, py).lineTo(right, py).lineWidth(0.3).strokeColor('#dde3ea').stroke();
    doc.fillColor(C.text).text(fmt(t, Number.isInteger(t) ? 0 : 1), x + 4, py - 3, { width: left - x - 8, align: 'right', lineBreak: false });
  }
  for (const t of o.y2Ticks || []) {
    doc.fillColor(C.text).text(fmt(t, Number.isInteger(t) ? 0 : 1), right + 4, Y2(t) - 3, { width: x + w - right - 8, align: 'left', lineBreak: false });
  }
  doc.moveTo(left, top).lineTo(left, bottom).lineTo(right, bottom).lineWidth(0.9).strokeColor(C.text).stroke();
  if (o.y2Domain) doc.moveTo(right, top).lineTo(right, bottom).lineWidth(0.9).strokeColor(C.text).stroke();

  // Courbes, limitées à la zone du graphique
  doc.save();
  doc.rect(left, top, right - left, bottom - top).clip();
  for (const sr of o.series || []) {
    const P = yOf(sr.axis);
    const pts = (sr.points || []).filter((p) => isNum(p.x) && isNum(p.y));
    if (sr.line !== false && pts.length >= 2) {
      if (sr.dash) doc.dash(sr.dash[0], { space: sr.dash[1] });
      doc.moveTo(X(pts[0].x), P(pts[0].y));
      for (const p of pts.slice(1)) doc.lineTo(X(p.x), P(p.y));
      doc.lineWidth(sr.width || 1.4).lineJoin('round').strokeColor(sr.color).stroke();
      doc.undash();
    }
    if (sr.dots) for (const p of pts) doc.circle(X(p.x), P(p.y), sr.dotR || 2.2).fill(sr.color);
  }
  doc.restore();

  // Libellés de fin de courbe et points annotés
  for (const sr of o.series || []) {
    if (!sr.endLabel) continue;
    const P = yOf(sr.axis);
    const { at, text } = sr.endLabel;
    doc.font('Helvetica-Bold').fontSize(6.8).fillColor(C.text)
      .text(safe(text), clamp(X(at.x) + 3, left + 2, right - 16), clamp(P(at.y) - 9, top - 4, bottom - 9), { lineBreak: false });
  }
  for (const m of o.markers || []) {
    const P = yOf(m.axis);
    const px = X(m.x), py = P(m.y);
    doc.circle(px, py, 3).lineWidth(1).fillAndStroke(C.white, m.color);
    const label = safe(m.label);
    doc.font('Helvetica-Bold').fontSize(6.6);
    const tw = doc.widthOfString(label);
    const tx = clamp(px - tw / 2, left + 2, right - tw - 2);
    doc.fillColor(m.color).text(label, tx, clamp(py - 12, top - 6, bottom - 10), { lineBreak: false });
  }

  // Titres des axes
  doc.font('Helvetica-Bold').fontSize(7).fillColor(C.text)
    .text(safe(o.xLabel || ''), left, y + h - 13, { width: right - left, align: 'center', lineBreak: false });
  const vTitle = (text, cx) => {
    doc.save();
    doc.rotate(-90, { origin: [cx, (top + bottom) / 2] });
    doc.text(safe(text), cx - 80, (top + bottom) / 2 - 4, { width: 160, align: 'center', lineBreak: false });
    doc.restore();
  };
  if (o.yLabel) vTitle(o.yLabel, x + 9);
  if (o.y2Label) vTitle(o.y2Label, x + w - 9);
}

// ─── Dessin de la roue, à l'échelle (vue de côté, coupe, lecture du flanc) ─────
function arrowHead(doc, x, y, dir, color, s = 4.5) {
  const pts = {
    up: [[x, y], [x - s / 2, y + s], [x + s / 2, y + s]],
    down: [[x, y], [x - s / 2, y - s], [x + s / 2, y - s]],
    left: [[x, y], [x + s, y - s / 2], [x + s, y + s / 2]],
    right: [[x, y], [x - s, y - s / 2], [x - s, y + s / 2]]
  }[dir];
  doc.polygon(...pts).fill(color);
}

function badge(doc, text, x, y, color, align = 'left') {
  const t = safe(text);
  doc.font('Helvetica-Bold').fontSize(6.8);
  const tw = doc.widthOfString(t);
  const bx = align === 'right' ? x - tw - 6 : x;
  doc.roundedRect(bx, y, tw + 6, 10, 2).lineWidth(0.6).fillAndStroke(C.white, color);
  doc.fillColor(color).text(t, bx + 3, y + 2, { lineBreak: false });
}

function drawWheel(doc, x, y, w, h, t) {
  const ink = '#1f2933', blue = '#2563eb', green = C.green;
  const tread = '#374151', side = '#4b5563', rimFill = '#e5e9ee', rimEdge = '#6b7280';
  const R0 = 84;
  const cx = x + 48 + R0, cy = y + 22 + R0;
  const s = R0 / t.radiusMm;
  const rRim = (t.rimMm / 2) * s;
  const rRoll = t.rollingRadiusMm * s;
  const ground = cy + rRoll;
  const n = (v) => fmt(v, 0);

  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.brand).text('VUE DE CÔTÉ (À L\'ÉCHELLE)', x + 10, y + 7, { lineBreak: false });

  // Sol hachuré
  doc.moveTo(x + 22, ground).lineTo(cx + R0 + 18, ground).lineWidth(1.2).strokeColor(ink).stroke();
  for (let gx = x + 28; gx < cx + R0 + 18; gx += 7) {
    doc.moveTo(gx, ground + 0.8).lineTo(gx - 5, ground + 6).lineWidth(0.5).strokeColor(C.muted).stroke();
  }

  // Pneu écrasé au contact du sol : disque coupé à la ligne de sol
  doc.save();
  doc.rect(x, y, w, ground - y).clip();
  doc.circle(cx, cy, R0).fill(tread);
  for (let a = 0; a < 360; a += 6) {
    const r = (Math.PI * a) / 180;
    doc.moveTo(cx + Math.cos(r) * (R0 - 6), cy + Math.sin(r) * (R0 - 6))
      .lineTo(cx + Math.cos(r) * R0, cy + Math.sin(r) * R0).lineWidth(1.1).strokeColor('#111827').stroke();
  }
  doc.circle(cx, cy, R0).lineWidth(1).strokeColor('#111827').stroke();
  doc.restore();
  doc.circle(cx, cy, R0 - 7).fill(side);
  doc.circle(cx, cy, (R0 - 7 + rRim) / 2).lineWidth(0.4).strokeColor('#6b7280').stroke();

  // Jante, 5 branches, moyeu et écrous
  doc.circle(cx, cy, rRim).lineWidth(1).fillAndStroke(rimFill, rimEdge);
  doc.circle(cx, cy, rRim * 0.88).lineWidth(0.6).fillAndStroke('#f3f5f7', '#9ca3af');
  for (let i = 0; i < 5; i += 1) {
    const a = -Math.PI / 2 + Math.PI / 10 + (i * 2 * Math.PI) / 5;
    const r1 = rRim * 0.3, r2 = rRim * 0.86;
    const P = (ang, r) => [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
    doc.polygon(P(a - 0.2, r1), P(a - 0.1, r2), P(a + 0.1, r2), P(a + 0.2, r1)).lineWidth(0.5).fillAndStroke('#c3cad3', '#9ca3af');
  }
  doc.circle(cx, cy, rRim * 0.3).lineWidth(0.6).fillAndStroke('#d1d5db', rimEdge);
  for (let i = 0; i < 5; i += 1) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    doc.circle(cx + Math.cos(a) * rRim * 0.19, cy + Math.sin(a) * rRim * 0.19, 1.5).fill(rimEdge);
  }
  doc.circle(cx, cy, 2.4).fill(ink);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(ink).text('O', cx - 11, cy - 11, { lineBreak: false });

  // Rayon libre (haut, bleu) et rayon de roulement (bas, vert)
  doc.moveTo(cx, cy).lineTo(cx, cy - R0 + 4).lineWidth(1.4).strokeColor(blue).stroke();
  arrowHead(doc, cx, cy - R0, 'up', blue);
  doc.moveTo(cx, cy).lineTo(cx, ground - 4).lineWidth(1.4).strokeColor(green).stroke();
  arrowHead(doc, cx, ground, 'down', green);
  doc.circle(cx, ground, 2.4).fill(green);
  badge(doc, `r libre ${n(t.radiusMm)}`, cx + 4, cy - R0 * 0.62, blue);
  badge(doc, `r roulement ${n(t.rollingRadiusMm)}`, cx + 4, cy + rRoll * 0.42, green);
  // Diamètre de jante (pointillé)
  doc.dash(3, { space: 2 });
  doc.moveTo(cx - rRim, cy).lineTo(cx + rRim, cy).lineWidth(0.8).strokeColor(ink).stroke();
  doc.undash();
  badge(doc, `Ø jante ${n(t.rimMm)}`, cx - 6, cy + 4, ink, 'right');

  // Cote du diamètre extérieur, à gauche
  const xd = cx - R0 - 16;
  doc.moveTo(xd - 4, cy - R0).lineTo(cx - 6, cy - R0).lineWidth(0.4).strokeColor(C.muted).stroke();
  doc.moveTo(xd - 4, cy + R0).lineTo(cx - 20, cy + R0).lineWidth(0.4).strokeColor(C.muted).stroke();
  doc.moveTo(xd, cy - R0 + 4).lineTo(xd, cy + R0 - 4).lineWidth(0.8).strokeColor(ink).stroke();
  arrowHead(doc, xd, cy - R0, 'up', ink, 4);
  arrowHead(doc, xd, cy + R0, 'down', ink, 4);
  doc.save();
  doc.rotate(-90, { origin: [xd - 4, cy] });
  doc.font('Helvetica-Bold').fontSize(7).fillColor(ink).text(safe(`Ø extérieur ${n(t.diameterMm)} mm`), xd - 4 - 60, cy - 8, { width: 120, align: 'center', lineBreak: false });
  doc.restore();
  doc.font('Helvetica').fontSize(6.6).fillColor(C.text)
    .text(safe(`Contact au sol (0 ; -${n(t.rollingRadiusMm)} mm) : pneu écrasé sous la charge`), x + 22, ground + 9, { lineBreak: false });

  // Coupe : largeur et hauteur du flanc, même échelle
  const sx = x + 268;
  const secW = t.widthMm * s, sw = t.sidewallMm * s;
  const top = y + 50, rimTop = top + sw;
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.brand).text('COUPE', sx - 40, y + 7, { width: 80, align: 'center', lineBreak: false });
  doc.roundedRect(sx - secW / 2, top, secW, sw, Math.min(9, sw / 3)).fill(tread);
  doc.roundedRect(sx - secW / 2 + 5, top + 6, secW - 10, sw - 6, Math.min(6, sw / 4)).fill(side);
  for (let i = 1; i < 6; i += 1) {
    const gx = sx - secW / 2 + (secW * i) / 6;
    doc.moveTo(gx, top).lineTo(gx, top + 4).lineWidth(1).strokeColor('#111827').stroke();
  }
  doc.rect(sx - secW / 2 - 4, rimTop, secW + 8, 9).lineWidth(0.8).fillAndStroke(rimFill, rimEdge);
  // Cote de largeur (au-dessus)
  doc.moveTo(sx - secW / 2, top - 4).lineTo(sx - secW / 2, top - 14).moveTo(sx + secW / 2, top - 4).lineTo(sx + secW / 2, top - 14)
    .lineWidth(0.4).strokeColor(C.muted).stroke();
  doc.moveTo(sx - secW / 2 + 4, top - 10).lineTo(sx + secW / 2 - 4, top - 10).lineWidth(0.8).strokeColor(ink).stroke();
  arrowHead(doc, sx - secW / 2, top - 10, 'left', ink, 4);
  arrowHead(doc, sx + secW / 2, top - 10, 'right', ink, 4);
  doc.font('Helvetica-Bold').fontSize(7).fillColor(ink).text(`${n(t.widthMm)} mm`, sx - 30, top - 21, { width: 60, align: 'center', lineBreak: false });
  // Cote du flanc (à droite)
  const xr = sx + secW / 2 + 9;
  doc.moveTo(xr, top + 4).lineTo(xr, rimTop - 4).lineWidth(0.8).strokeColor(ink).stroke();
  arrowHead(doc, xr, top, 'up', ink, 4);
  arrowHead(doc, xr, rimTop, 'down', ink, 4);
  doc.font('Helvetica').fontSize(6.4).fillColor(C.muted).text('flanc', xr + 3, (top + rimTop) / 2 - 8, { lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(7).fillColor(ink).text(`${n(t.sidewallMm)} mm`, xr + 3, (top + rimTop) / 2, { lineBreak: false });
  doc.font('Helvetica').fontSize(6.3).fillColor(C.text)
    .text(safe(`Ø extérieur = jante + 2 × flanc\n= ${fmt(t.rimMm, 1)} + 2 × ${fmt(t.sidewallMm, 1)}\n= ${fmt(t.diameterMm, 1)} mm`), sx - 46, rimTop + 18, { width: 92, align: 'center' });
  doc.font('Helvetica').fontSize(6.3).fillColor(C.text)
    .text(safe(`Circonférence de roulement\n= 3,05 × ${fmt(t.diameterMm, 1)}\n= ${fmt(t.circumferenceMm, 0)} mm`), sx - 46, rimTop + 54, { width: 92, align: 'center' });

  // Lecture du flanc
  const fx = x + 346, fw = w - 346 - 10;
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.brand).text('LECTURE DU FLANC', fx, y + 7, { lineBreak: false });
  const ref = safe(t.ref);
  const size = Math.min(12, (fw - 14) / (ref.length * 0.6));
  doc.roundedRect(fx, y + 20, fw, 22, 4).fill(tread);
  doc.font('Courier-Bold').fontSize(size).fillColor(C.white).text(ref, fx, y + 31 - size * 0.36, { width: fw, align: 'center', lineBreak: false });
  let py = y + 50;
  for (const p of t.parts || []) {
    const code = safe(p.code);
    doc.font('Courier-Bold').fontSize(7.5);
    const cw = Math.max(26, doc.widthOfString(code) + 8);
    doc.font('Helvetica').fontSize(6.9);
    const lh = doc.heightOfString(safe(p.label), { width: fw - cw - 6 });
    const rh = Math.max(12, lh + 2);
    if (py + rh > y + h - 22) break;
    doc.roundedRect(fx, py + (rh - 11) / 2, cw, 11, 2).fill(C.brand);
    doc.font('Courier-Bold').fontSize(7.5).fillColor(C.white).text(code, fx, py + (rh - 11) / 2 + 2.2, { width: cw, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(6.9).fillColor(C.text).text(safe(p.label), fx + cw + 6, py + (rh - lh) / 2 + 0.5, { width: fw - cw - 6 });
    py += rh + 3;
  }

  // Légende du dessin
  const ly = y + h - 13;
  doc.moveTo(x + 10, ly + 3).lineTo(x + 24, ly + 3).lineWidth(1.6).strokeColor(blue).stroke();
  doc.font('Helvetica').fontSize(6.6).fillColor(C.text).text('Rayon libre : pneu gonflé, sans charge', x + 28, ly, { lineBreak: false });
  doc.moveTo(x + 190, ly + 3).lineTo(x + 204, ly + 3).lineWidth(1.6).strokeColor(green).stroke();
  doc.text(safe('Rayon de roulement : pneu chargé, en roulant (circonférence ÷ 2 pi), sert aux vitesses'), x + 208, ly, { lineBreak: false });
}

module.exports = { renderReportPdf, safe };
