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
  row('Protocole OBD-II', '', v.protocols || NA(1));
  row('Kilométrage relevé dans la voiture', 'km', isNum(report.odometer?.km) ? fmt(report.odometer.km, 0) : NA(1));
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
  const fv = (x, d = 1) => (s && isNum(x) ? fmt(x, d) : NA(fna));
  sub('Résultat du parcours');
  row('Consommation moyenne (3)', 'l/100km', fv(s?.fuelL100));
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
  note('(3) : Estimation à partir du débit d\'air (MAF) et des corrections de mélange, moteurs essence uniquement ; injection coupée en décélération comptée à 0.');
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
        x.source || '',
        { text: (x.dtc_codes || []).join(', ') || 'Aucun', color: (x.dtc_codes || []).length ? C.red : C.green, align: 'left' },
        `${isNum(x.temp) ? fmt(x.temp, 0) : '—'} °C / ${isNum(x.volt) ? fmt(x.volt, 1) : '—'} V`,
        x.cleared ? 'Effacé' : 'Actif',
        { text: x.notes || '', align: 'left' }
      ])
      : [[{ text: 'Aucune session enregistrée', color: C.muted }, '', '', '', '', '']],
    { size: 7.2, minH: 13 }
  );

  gap(10);
  sectionBar('Observations et visa');
  {
    const notes = String(opts.notes || '').trim();
    doc.font('Helvetica').fontSize(8.5);
    const nh = Math.max(56, notes ? doc.heightOfString(safe(notes), { width: W - 20 }) + 14 : 56);
    ensure(nh + 90);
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

module.exports = { renderReportPdf, safe };
