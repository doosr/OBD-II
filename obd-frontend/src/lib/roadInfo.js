import { useEffect, useState } from 'react';
import { API_BASE } from '../api';

// Panneaux, dangers et limitations de vitesse autour de la voiture, d'après OpenStreetMap
// (API Overpass, gratuite, sans clé). Le téléphone lit les routes et panneaux par carrés d'environ
// 1 km (celui de la voiture d'abord, puis ceux devant elle), un serveur Overpass à la fois (le
// dernier qui a répondu en premier), et garde les carrés lus : un trajet habituel s'affiche tout de
// suite. Le calcul (route suivie, limitation, panneaux devant) se fait dans le navigateur.
// Données collaboratives : parfois incomplètes, les panneaux réels priment.

// Serveurs Overpass publics (souvent saturés : « overloaded », 502, 504). OSM France d'abord : il couvre
// le monde entier et répondait quand les autres étaient saturés (24/12/2026), mais limite vite (429 :
// écarté 20 s seulement). Le dernier qui a répondu est essayé en premier (gardé sur l'appareil).
const OVERPASS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const MIN_GAP_MS = 1200;   // entre deux demandes à Overpass (évite les « trop de demandes »)
let lastAsk = 0;
const ALL_ROADS = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|road';

// Limites par défaut (route sans limitation dans OpenStreetMap) : estimation, affichée « ≈ »
const LIMITS = {
  fr: { urban: 50, rural: 80, trunk: 110, motorway: 130 },
  tn: { urban: 50, rural: 90, trunk: 90, motorway: 110 },
  ma: { urban: 60, rural: 100, trunk: 100, motorway: 120 },
  de: { urban: 50, rural: 100, trunk: 100, motorway: null },
  es: { urban: 50, rural: 90, trunk: 100, motorway: 120 },
  it: { urban: 50, rural: 90, trunk: 110, motorway: 130 },
  ch: { urban: 50, rural: 80, trunk: 100, motorway: 120 },
  default: { urban: 50, rural: 90, trunk: 100, motorway: 120 }
};

// ─── Géométrie (mètres, plan local autour de la voiture) ─────────────────────────
const RAD = Math.PI / 180;
export function distM(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2 - lon1) * RAD) * Math.cos(lat2 * RAD);
  const x = Math.cos(lat1 * RAD) * Math.sin(lat2 * RAD) - Math.sin(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.cos((lon2 - lon1) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
export const angleDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const proj = (lat0, lon0) => (lat, lon) => [(lon - lon0) * Math.cos(lat0 * RAD) * 111320, (lat - lat0) * 110540];

// ─── Lecture des réponses Overpass ─────────────────────────────────────────────────
export function parseMaxspeed(v, country = '') {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().toLowerCase().split(';')[0].trim();
  if (!s || s === 'none' || s === 'signals' || s === 'variable' || s === 'no') return null;
  let m = s.match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh|kph)?$/);
  if (m) {
    const n = Number(m[1]);
    const kmh = Math.round(m[2] === 'mph' ? n * 1.609 : n);
    return kmh > 0 && kmh < 200 ? kmh : null;
  }
  if (s === 'walk') return 7;
  // Limitation par type de zone : « FR:urban », « TN:rural », « DE:zone30 », « FR:motorway »
  m = s.match(/^([a-z]{2})(?:-[a-z]+)?:(.+)$/);
  if (!m) return null;
  const L = LIMITS[m[1]] || LIMITS[country] || LIMITS.default;
  const type = m[2].replace(/\s+/g, '');
  const zone = type.match(/^zone:?(\d+)$/);
  if (zone) return Number(zone[1]);
  if (type === 'urban') return L.urban;
  if (type === 'rural') return L.rural;
  if (type === 'trunk' || type === 'expressway') return L.trunk;
  if (type === 'motorway') return L.motorway;
  if (type === 'living_street') return 20;
  return null;
}

const HAZARD_SUB = {
  curve: 'curve', curves: 'curve', turn: 'curve', turns: 'curve', dangerous_curve: 'curve',
  school_zone: 'school', children: 'school', school: 'school',
  animal_crossing: 'animals', cattle: 'animals', cows: 'animals', deer: 'animals', frogs: 'animals', horse_riders: 'animals',
  slippery: 'slippery', ice: 'slippery',
  falling_rocks: 'rocks', landslide: 'rocks',
  pedestrians: 'pedestrians', pedestrian: 'pedestrians',
  intersection: 'intersection', junction: 'intersection', side_road: 'intersection'
};

// Ralentisseurs : dos d'âne / coussin (bump), plateau (table), chicane, bandes rugueuses
const CALMING_SUB = { table: 'table', chicane: 'chicane', choker: 'chicane', rumble_strip: 'rumble' };

// Panneau ou danger d'un élément OpenStreetMap (nœud, ou centre d'une école / d'un péage) ;
// null si rien d'utile au conducteur
export function nodeKind(tags = {}) {
  if (tags.highway === 'speed_camera') return { kind: 'camera' };
  if (tags.railway === 'level_crossing') {
    // Sans barrière : plus dangereux (panneau à locomotive) ; barrières, demi-barrières : clôture
    const b = String(tags['crossing:barrier'] || '').toLowerCase();
    return { kind: 'rail', sub: b === 'no' || tags.crossing === 'uncontrolled' ? 'nobarrier' : b ? 'barrier' : '' };
  }
  if (tags.hazard) {
    const sub = HAZARD_SUB[tags.hazard] || '';
    return sub === 'school' ? { kind: 'school', sub: 'sign' } : { kind: 'hazard', sub };
  }
  if (tags.highway === 'stop') return { kind: 'stop' };
  if (tags.traffic_calming && tags.traffic_calming !== 'no' && tags.traffic_calming !== 'island') {
    return { kind: 'bump', sub: CALMING_SUB[tags.traffic_calming] || '' };
  }
  if (tags.highway === 'mini_roundabout') return { kind: 'roundabout', r: 8 };
  if (tags.barrier === 'toll_booth') return { kind: 'toll' };
  if (tags.highway === 'give_way') return { kind: 'give_way' };
  if (tags.highway === 'traffic_signals') return { kind: 'signals' };
  if (tags.highway === 'crossing') return { kind: 'crossing' };
  // École, jardin d'enfants : zone de prudence (le panneau « enfants » est rarement cartographié)
  if (tags.amenity === 'school' || tags.amenity === 'kindergarten') return { kind: 'school', sub: 'area' };
  const sign = String(tags.traffic_sign || '').toLowerCase();
  if (sign.includes('city_limit')) return { kind: 'city' };
  if (sign.includes('overtaking')) return { kind: 'no_overtaking' };
  if (sign.includes('maxspeed') || /\[\d+\]/.test(sign)) return { kind: 'limit_sign' };
  return null;
}

const isRoundabout = (t) => t.junction === 'roundabout' || t.junction === 'circular';

// Giratoires : morceaux de l'anneau (souvent coupé à chaque entrée) réunis par leurs points communs ;
// un point par giratoire, au centre, avec son rayon (m)
function roundaboutNodes(rbWays) {
  const parent = new Map();
  const find = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  const byVertex = new Map();
  for (const w of rbWays) {
    parent.set(w.id, w.id);
    for (const p of w.pts) {
      const k = `${p[0]},${p[1]}`;
      const o = byVertex.get(k);
      if (o === undefined) byVertex.set(k, w.id);
      else parent.set(find(w.id), find(o));
    }
  }
  const groups = new Map();
  for (const w of rbWays) {
    const g = find(w.id);
    if (!groups.has(g)) groups.set(g, { id: w.id, pts: new Map() });
    const grp = groups.get(g);
    grp.id = Math.min(grp.id, w.id);
    for (const p of w.pts) grp.pts.set(`${p[0]},${p[1]}`, p);
  }
  const out = [];
  for (const g of groups.values()) {
    const pts = [...g.pts.values()];
    const lat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lon = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const r = Math.max(...pts.map((p) => distM(lat, lon, p[0], p[1])));
    if (r > 150) continue;   // pas un giratoire (anneau de rocade, boucle)
    out.push({ id: `rb${g.id}`, lat: r5(lat), lon: r5(lon), kind: 'roundabout', sub: '', r: Math.round(r), limit: null, dir: null });
  }
  return out;
}

const isOneway = (t) => t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.oneway === '-1'
  || (t.oneway !== 'no' && (t.highway === 'motorway' || t.junction === 'roundabout' || t.junction === 'circular'));

const r5 = (x) => Math.round(x * 1e5) / 1e5;

export function parseOverpass(json) {
  const ways = [];
  const nodes = [];
  let country = '';
  for (const el of json?.elements || []) {
    const t = el.tags || {};
    if (el.type === 'area') {
      const iso = t['ISO3166-1:alpha2'] || t['ISO3166-1'] || '';
      if (/^[A-Za-z]{2}$/.test(iso)) country = iso.toLowerCase();
    } else if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length > 1) {
      let pts = el.geometry.filter((g) => g && Number.isFinite(g.lat)).map((g) => [r5(g.lat), r5(g.lon)]);
      const rev = t.oneway === '-1';
      if (rev) pts = pts.reverse();
      // Dépassement interdit dans le sens de la marche (overtaking=no, ou par sens)
      const ovF = t['overtaking:forward'] ?? t.overtaking;
      const ovB = t['overtaking:backward'] ?? t.overtaking;
      ways.push({
        id: el.id,
        highway: t.highway || '',
        name: t.name || t.ref || '',
        ref: t.ref || '',
        oneway: isOneway(t),
        rb: isRoundabout(t),
        tags: {
          maxspeed: t.maxspeed, fwd: rev ? t['maxspeed:backward'] : t['maxspeed:forward'],
          bwd: rev ? t['maxspeed:forward'] : t['maxspeed:backward'],
          zone: t['maxspeed:type'] || t['source:maxspeed'] || t['zone:maxspeed'] || '',
          minspeed: t.minspeed,
          nof: (rev ? ovB : ovF) === 'no',
          nob: (rev ? ovF : ovB) === 'no'
        },
        pts
      });
    } else {
      // Nœud, ou école / péage dessiné en surface (centre donné par Overpass)
      const at = el.type === 'node' ? el : el.center;
      if (!at || !Number.isFinite(at.lat)) continue;
      const k = nodeKind(t);
      if (!k) continue;
      const dir = Number(t.direction ?? t['camera:direction']);
      nodes.push({
        id: el.type === 'node' ? el.id : `${el.type[0]}${el.id}`, lat: r5(at.lat), lon: r5(at.lon), sub: '', ...k,
        limit: parseMaxspeed(t.maxspeed),
        dir: Number.isFinite(dir) ? dir : null
      });
    }
  }
  nodes.push(...roundaboutNodes(ways.filter((w) => w.rb)));
  return { ways, nodes, country };
}

// ─── Route suivie, limitation, panneaux devant ───────────────────────────────────
// Route la plus proche (en tenant compte du cap : deux chaussées d'une autoroute, croisements)
export function matchWay(ways, lat, lon, heading = null, acc = null) {
  const P = proj(lat, lon);
  const maxD = Math.max(25, Math.min(Number(acc) || 25, 50));
  let best = null;
  for (const w of ways) {
    for (let i = 1; i < w.pts.length; i++) {
      const [ax, ay] = P(w.pts[i - 1][0], w.pts[i - 1][1]);
      const [bx, by] = P(w.pts[i][0], w.pts[i][1]);
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const tt = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const d = Math.hypot(ax + tt * dx, ay + tt * dy);
      if (d > maxD) continue;
      const segB = (Math.atan2(dx, dy) / RAD + 360) % 360;
      let forward = true;
      let pen = 0;
      if (heading !== null) {
        const diff = angleDiff(heading, segB);
        forward = diff <= 90;
        if (w.oneway && !forward) pen = 60;                     // sens interdit : autre chaussée
        else { const e = Math.min(diff, 180 - diff); pen = e > 50 ? 30 : e * 0.3; }
      }
      const score = d + pen;
      if (!best || score < best.score) best = { way: w, d, score, forward, i, tt };
    }
  }
  return best;
}

// Ville ou campagne (routes sans limitation) : plusieurs rues résidentielles autour = agglomération
export function urbanGuess(ways, lat, lon) {
  let n = 0;
  for (const w of ways) {
    if (w.highway !== 'residential' && w.highway !== 'living_street') continue;
    if (w.pts.some((p) => distM(lat, lon, p[0], p[1]) < 300)) n += 1;
    if (n >= 3) return true;
  }
  return false;
}

function defaultLimit(highway, country, urban) {
  const L = LIMITS[country] || LIMITS.default;
  switch (highway) {
    case 'motorway': return L.motorway;
    case 'trunk': return urban ? L.urban : L.trunk;
    case 'primary': case 'secondary': case 'tertiary': case 'unclassified': case 'road':
      return urban ? L.urban : L.rural;
    case 'residential': return L.urban;
    case 'living_street': return 20;
    default: return null;   // bretelles : limitation signalée sur place, pas d'estimation
  }
}

// Limitation sur la route suivie : { limit, src: 'tag' | 'zone' | 'est' } ou null
export function wayLimit(match, data, urban) {
  if (!match) return null;
  const w = match.way;
  const t = w.tags;
  const raw = match.forward ? t.fwd ?? t.maxspeed : t.bwd ?? t.maxspeed;
  const tagged = parseMaxspeed(raw, data.country);
  if (tagged) return { limit: tagged, src: /^[a-z]{2}(?:-[a-z]+)?:/i.test(String(raw)) ? 'zone' : 'tag' };
  if (t.maxspeed && String(t.maxspeed).toLowerCase() === 'none') return null;
  const zoned = parseMaxspeed(t.zone, data.country);
  if (zoned) return { limit: zoned, src: 'zone' };
  const est = defaultLimit(w.highway, data.country, urban);
  return est ? { limit: est, src: 'est' } : null;
}

// Panneaux et dangers devant la voiture (dans le sens du cap), du plus proche au plus loin
export function hazardsAhead(nodes, lat, lon, heading, maxDist = 600) {
  if (heading === null) return [];
  const P = proj(lat, lon);
  const out = [];
  const hx = Math.sin(heading * RAD);
  const hy = Math.cos(heading * RAD);
  for (const n of nodes) {
    const [x, y] = P(n.lat, n.lon);
    const along = x * hx + y * hy;
    const cross = Math.abs(x * hy - y * hx);
    const tol = n.kind === 'camera' ? 40 : 15;
    if (along < -10 || along > maxDist || cross > tol) continue;
    if (n.dir !== null && angleDiff(n.dir, heading) > 70) continue;   // radar / panneau tourné vers l'autre sens
    out.push({ ...n, dist: Math.max(0, Math.round(along)) });
  }
  // Un carrefour a souvent plusieurs feux (ou un plateau deux ralentisseurs) : un seul par 40 m
  const kept = [];
  for (const h of out.sort((a, b) => a.dist - b.dist)) {
    if (!kept.some((k) => k.kind === h.kind && k.sub === h.sub && h.dist - k.dist < 40)) kept.push(h);
  }
  return kept;
}

// ─── Route devant la voiture (suit la route réelle, virages et carrefours compris) ──────
// Points communs des routes : une route continue sur la suivante à chaque carrefour
const vidxCache = new WeakMap();
function vertexIndex(data) {
  let idx = vidxCache.get(data);
  if (idx) return idx;
  idx = new Map();
  for (const w of data.ways) {
    w.pts.forEach((p, pi) => {
      const k = `${p[0]},${p[1]}`;
      const a = idx.get(k);
      if (a) a.push([w, pi]); else idx.set(k, [[w, pi]]);
    });
  }
  vidxCache.set(data, idx);
  return idx;
}

// Chemin devant la voiture depuis sa position, sur la route suivie puis, à chaque fin de route,
// sur celle qui continue le plus tout droit (même nom d'abord ; sens interdits exclus). S'arrête
// à un vrai changement de direction (> 45°, direction inconnue), à l'entrée d'un giratoire, ou à
// maxDist. { pts: [[lat, lon]…], cum: distances (m), total, end }
export function pathAhead(data, match, lat, lon, maxDist = 800) {
  if (!match || !match.way || match.i === undefined) return null;
  const idx = vertexIndex(data);
  let w = match.way;
  let step = match.forward ? 1 : -1;
  if (w.oneway && step < 0) return null;
  let next = match.forward ? match.i : match.i - 1;
  // Départ : la position de la voiture ramenée sur la route (le GPS est souvent à quelques mètres)
  const a = w.pts[match.i - 1];
  const b = w.pts[match.i];
  const tt = Number.isFinite(match.tt) ? match.tt : 0;
  const pts = a && b ? [[a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt]] : [[lat, lon]];
  const cum = [0];
  let total = 0;
  let lastB = null;
  let end = 'max';
  const visited = new Set([w.id]);
  const push = (p) => {
    const q = pts[pts.length - 1];
    const d = distM(q[0], q[1], p[0], p[1]);
    if (d < 0.5) return;
    lastB = bearing(q[0], q[1], p[0], p[1]);
    total += d;
    pts.push(p);
    cum.push(total);
  };
  for (let guard = 0; total < maxDist && guard < 600; guard++) {
    if (next >= 0 && next < w.pts.length) { push(w.pts[next]); next += step; continue; }
    const v = w.pts[next - step];
    let best = null;
    let others = 0;
    let rbHere = false;
    for (const [w2, pi] of idx.get(`${v[0]},${v[1]}`) || []) {
      if (w2 === w) continue;
      others += 1;
      if (w2.rb && !w.rb) rbHere = true;
      for (const dir of [1, -1]) {
        if (dir < 0 && w2.oneway) continue;
        const pj = pi + dir;
        if (pj < 0 || pj >= w2.pts.length) continue;
        let turn = lastB === null ? 0 : angleDiff(lastB, bearing(v[0], v[1], w2.pts[pj][0], w2.pts[pj][1]));
        if ((w2.name && w2.name === w.name) || (w2.ref && w2.ref === w.ref)) turn -= 10;
        if (/_link$/.test(w2.highway) && !/_link$/.test(w.highway)) turn += 20;
        if (!best || turn < best.turn) best = { w: w2, pi, dir, turn };
      }
    }
    if (rbHere) { end = 'roundabout'; break; }   // entrée de giratoire (sortie inconnue)
    if (!best || best.turn > 45) { end = others ? 'junction' : 'end'; break; }
    if (visited.has(best.w.id)) { end = 'loop'; break; }
    visited.add(best.w.id);
    w = best.w;
    step = best.dir;
    next = best.pi + best.dir;
  }
  return { pts, cum, total, end };
}

// Panneaux et dangers le long du chemin devant (distance mesurée sur la route, pas à vol d'oiseau)
const ALONG_TOL = { camera: 40, school: 70, toll: 40, city: 30, roundabout: 30 };
export function hazardsAlong(nodes, path, lat, lon) {
  const P = proj(lat, lon);
  const xy = path.pts.map((p) => P(p[0], p[1]));
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (const [x, y] of xy) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out = [];
  for (const n of nodes) {
    const [x, y] = P(n.lat, n.lon);
    if (x < x0 - 160 || x > x1 + 160 || y < y0 - 160 || y > y1 + 160) continue;
    const tol = n.kind === 'roundabout' ? Math.max(25, (n.r || 10) + 15) : (ALONG_TOL[n.kind] ?? 20);
    let best = null;
    for (let k = 1; k < xy.length; k++) {
      const [ax, ay] = xy[k - 1];
      const dx = xy[k][0] - ax;
      const dy = xy[k][1] - ay;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      if (d <= tol && (!best || d < best.d)) best = { d, along: path.cum[k - 1] + t * Math.sqrt(len2), segB: (Math.atan2(dx, dy) / RAD + 360) % 360 };
    }
    // Giratoire où s'arrête le chemin : centre au-delà de l'entrée
    if (!best && n.kind === 'roundabout' && path.end === 'roundabout') {
      const [ex, ey] = xy[xy.length - 1];
      if (Math.hypot(ex - x, ey - y) <= (n.r || 10) + 25) best = { d: 0, along: path.total, segB: null };
    }
    if (!best || best.along < 0) continue;
    if (n.dir !== null && best.segB !== null && angleDiff(n.dir, best.segB) > 70) continue;   // tourné vers l'autre sens
    out.push({ ...n, dist: Math.max(0, Math.round(best.along)) });
  }
  const kept = [];
  for (const h of out.sort((a, b) => a.dist - b.dist)) {
    if (!kept.some((k) => k.kind === h.kind && k.sub === h.sub && h.dist - k.dist < 40)) kept.push(h);
  }
  return kept;
}

// Virages serrés d'après la forme de la route devant (rarement panneautés dans OpenStreetMap) :
// cap tous les 10 m ; virage = au moins 45° de rotation dans le même sens, rayon < 150 m.
// Vitesse conseillée : accélération latérale de 3 m/s² (v = √(3·R)). Repère du virage : un point
// de la route OpenStreetMap (le même d'une position à l'autre : annoncé une fois).
const CURVE_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'road', 'motorway', 'trunk_link', 'primary_link']);
export function curvesAlong(path) {
  if (!path || path.total < 40) return [];
  const STEP = 10;
  const at = (dist) => {
    let k = 1;
    while (k < path.cum.length - 1 && path.cum[k] < dist) k++;
    const a = path.pts[k - 1];
    const b = path.pts[k];
    const seg = path.cum[k] - path.cum[k - 1] || 1;
    const t = Math.max(0, Math.min(1, (dist - path.cum[k - 1]) / seg));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const s = [];
  for (let d = 0; d <= path.total; d += STEP) s.push(at(d));
  const b = [];
  for (let k = 1; k < s.length; k++) b.push(bearing(s[k - 1][0], s[k - 1][1], s[k][0], s[k][1]));
  const dif = [];
  for (let k = 1; k < b.length; k++) dif.push(((b[k] - b[k - 1] + 540) % 360) - 180);
  const out = [];
  let k = 0;
  while (k < dif.length) {
    if (Math.abs(dif[k]) < 4) { k++; continue; }
    const sign = Math.sign(dif[k]);
    let sum = 0;
    let j = k;
    while (j < dif.length && Math.sign(dif[j]) === sign && Math.abs(dif[j]) >= 1.5) { sum += dif[j]; j++; }
    const turn = Math.abs(sum);
    const len = (j - k + 1) * STEP;
    const R = len / (turn * RAD);
    if (turn >= 45 && R < 150) {
      const startD = (k + 1) * STEP - STEP / 2;
      const apexD = ((k + j) / 2 + 1) * STEP;
      // Point OpenStreetMap le plus proche du sommet du virage (hors position de la voiture)
      let vi = 1;
      for (let q = 1; q < path.cum.length; q++) if (Math.abs(path.cum[q] - apexD) < Math.abs(path.cum[vi] - apexD)) vi = q;
      const v = path.pts[vi] || s[Math.min(s.length - 1, Math.round(apexD / STEP))];
      const safe = Math.max(20, Math.round((Math.sqrt(3 * R) * 3.6) / 5) * 5);
      out.push({ id: `cv${v[0]},${v[1]}`, kind: 'curve', sub: sign > 0 ? 'right' : 'left', lat: v[0], lon: v[1], dist: Math.max(0, Math.round(startD)), safe, r: Math.round(R), limit: null, dir: null, derived: true });
    }
    k = Math.max(j, k + 1);
  }
  return out;
}

// État de la route à cette position : route suivie, limitation, minimum, panneaux devant
// (le long de la route suivie quand elle est connue, sinon tout droit dans l'axe du cap)
export function roadState(data, { lat, lon, acc = null }, heading = null, { maxDist = 800 } = {}) {
  if (!data) return null;
  const match = matchWay(data.ways, lat, lon, heading, acc);
  const urban = urbanGuess(data.ways, lat, lon);
  const lim = wayLimit(match, data, urban);
  const minspeed = match ? parseMaxspeed(match.way.tags.minspeed, data.country) : null;
  const path = heading !== null && match ? pathAhead(data, match, lat, lon, maxDist) : null;
  const useful = path && path.total >= 30;
  let hazards = useful ? hazardsAlong(data.nodes, path, lat, lon) : hazardsAhead(data.nodes, lat, lon, heading);
  if (useful && !urban && !match.way.rb && CURVE_ROADS.has(match.way.highway)) {
    hazards = [...hazards, ...curvesAlong(path)].sort((a, b) => a.dist - b.dist);
  }
  return {
    road: match ? { id: match.way.id, name: match.way.name, highway: match.way.highway, pts: match.way.pts, rb: match.way.rb } : null,
    limit: lim?.limit ?? null,
    limitSrc: lim?.src ?? '',
    minspeed,
    urban,
    noOvertaking: Boolean(match && (match.forward ? match.way.tags.nof : match.way.tags.nob)),
    country: data.country,
    path: useful ? { pts: path.pts, total: Math.round(path.total), end: path.end } : null,
    hazards
  };
}

// ─── Lecture Overpass par carrés (0,01° : ≈ 1,1 × 0,9 km), gardés sur le téléphone ─────
export const TILE = 0.01;
const CACHE_PREFIX = 'roadTile2:';   // v2 : giratoires, péages, écoles, dépassement interdit
const CACHE_MAX_TILES = 16;
const CACHE_MAX_CHARS = 500000;     // carré plus lourd (centre de grande ville) : en mémoire seulement
const CACHE_DAYS = 30;
const MEM_MAX_TILES = 40;
const RETRY_MS = 30000;
const FETCH_TIMEOUT_MS = 30000;
const SERVER_REST_MS = 5 * 60 * 1000;   // serveur saturé / trop lent : écarté 5 min (s'il en reste un autre)
const THROTTLE_REST_MS = 20000;          // « trop de demandes » (429) : de nouveau essayé après 20 s

export const tileKey = (lat, lon) => `${Math.floor(lat / TILE)}:${Math.floor(lon / TILE)}`;
function tileBox(key) {
  const [a, b] = key.split(':').map(Number);
  return [a * TILE, b * TILE, (a + 1) * TILE, (b + 1) * TILE];   // sud, ouest, nord, est
}

// Carrés utiles : ceux qui touchent le cercle autour de la voiture (600 m ; 1,2 km au-delà de
// 80 km/h), celui de la voiture d'abord, puis du plus en avant (cap) au plus en arrière (pure, testée)
export function tilesNeeded(lat, lon, speed = 0, heading = null) {
  const R = speed > 80 ? 1200 : 600;
  const kLon = 111320 * Math.cos(lat * RAD);
  const aLat = heading === null ? lat : lat + (R / 2) * Math.cos(heading * RAD) / 110540;
  const aLon = heading === null ? lon : lon + (R / 2) * Math.sin(heading * RAD) / kLon;
  const own = tileKey(lat, lon);
  const out = [];
  for (let a = Math.floor((lat - R / 110540) / TILE); a <= Math.floor((lat + R / 110540) / TILE); a++) {
    for (let b = Math.floor((lon - R / kLon) / TILE); b <= Math.floor((lon + R / kLon) / TILE); b++) {
      const s = a * TILE;
      const w = b * TILE;
      const d = distM(lat, lon, Math.min(Math.max(lat, s), s + TILE), Math.min(Math.max(lon, w), w + TILE));
      if (d > R) continue;
      out.push({ key: `${a}:${b}`, ahead: distM(aLat, aLon, s + TILE / 2, w + TILE / 2) });
    }
  }
  return out.sort((x, y) => (x.key === own ? -1 : y.key === own ? 1 : x.ahead - y.ahead)).map((t) => t.key);
}

export function tileQuery(key, withCountry) {
  const [s, w, n, e] = tileBox(key);
  const bb = `(${[s, w, n, e].map((x) => x.toFixed(4)).join(',')})`;
  const c = [(s + n) / 2, (w + e) / 2].map((x) => x.toFixed(4)).join(',');
  return `[out:json][timeout:25];
way${bb}[highway~"^(${ALL_ROADS})$"];
out tags geom qt;
(
node${bb}[highway~"^(traffic_signals|stop|give_way|speed_camera|crossing|mini_roundabout)$"];
node${bb}[railway=level_crossing];
node${bb}[traffic_calming];
node${bb}[hazard];
node${bb}[traffic_sign];
node${bb}[barrier=toll_booth];
node${bb}[amenity~"^(school|kindergarten)$"];
);
out qt;
(
way${bb}[amenity~"^(school|kindergarten)$"];
relation${bb}[amenity~"^(school|kindergarten)$"];
way${bb}[barrier=toll_booth];
);
out tags center qt;${withCountry ? `
is_in(${c})->.a;
area.a[admin_level="2"];
out tags;` : ''}`;
}

function cacheGet(key) {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_PREFIX + key) || 'null');
    if (v && v.data && Date.now() - v.at < CACHE_DAYS * 864e5) return v;
  } catch { /* stockage indisponible */ }
  return null;
}

function cachePut(key, entry) {
  try {
    const text = JSON.stringify(entry);
    if (text.length > CACHE_MAX_CHARS) return;
    let idx = JSON.parse(localStorage.getItem(CACHE_PREFIX + 'idx') || '[]').filter((k) => k !== key);
    while (idx.length >= CACHE_MAX_TILES) localStorage.removeItem(CACHE_PREFIX + idx.shift());
    for (;;) {
      try { localStorage.setItem(CACHE_PREFIX + key, text); break; } catch {
        if (!idx.length) return;                         // plein même vide : pas gardé
        localStorage.removeItem(CACHE_PREFIX + idx.shift());
      }
    }
    idx = [...idx, key];
    localStorage.setItem(CACHE_PREFIX + 'idx', JSON.stringify(idx));
  } catch { /* navigation privée : en mémoire seulement */ }
}

// Carrés de l'ancienne version (sans giratoires, péages, écoles) : effacés une fois
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith('roadTile:')) localStorage.removeItem(k);
  }
} catch { /* stockage indisponible */ }

const tiles = new Map();      // carré -> { data: { ways, nodes }, country, at }
const failed = new Map();     // carré -> heure du dernier échec
let country = '';
let loadingKey = '';
// Serveur Overpass qui a répondu en dernier (gardé sur le téléphone), serveurs écartés un moment
let preferred = 0;
try { preferred = Math.min(OVERPASS.length - 1, Math.max(0, Number(localStorage.getItem('roadServer2')) || 0)); } catch { /* défaut */ }
const restUntil = OVERPASS.map(() => 0);

// Ordre d'essai : le dernier qui a répondu, puis les autres ; ceux qui viennent d'échouer à la fin
export function serverOrder(pref, rest, now) {
  const all = OVERPASS.map((_, i) => (pref + i) % OVERPASS.length);
  return [...all.filter((i) => rest[i] <= now), ...all.filter((i) => rest[i] > now)];
}
let mergedKey = '';
let lastWant = null;

let road = { data: null, loading: false, error: '', tiles: 0, version: 0 };
const roadListeners = new Set();
const setRoad = (patch) => { road = { ...road, ...patch, version: road.version + 1 }; roadListeners.forEach((f) => f(road)); };
export const getRoad = () => road;

export function useRoadData() {
  const [r, setR] = useState(getRoad);
  useEffect(() => {
    roadListeners.add(setR);
    setR(getRoad());
    return () => { roadListeners.delete(setR); };
  }, []);
  return r;
}

function merge(keys) {
  const ways = new Map();
  const nodes = new Map();
  for (const k of keys) {
    const t = tiles.get(k);
    for (const w of t.data.ways) ways.set(w.id, w);
    for (const n of t.data.nodes) nodes.set(n.id, n);
  }
  return { ways: [...ways.values()], nodes: [...nodes.values()], country };
}

const abortError = () => { const e = new Error('lecture interrompue'); e.name = 'AbortError'; return e; };

// Une requête Overpass : le serveur qui a répondu en dernier d'abord, puis les autres. stop :
// lecture interrompue exprès (carré d'un trajet qui laisse passer la voiture), sans écarter le serveur
async function overpassJson(q, stop = null, timeoutMs = FETCH_TIMEOUT_MS) {
  let err = '';
  for (const idx of serverOrder(preferred, restUntil, Date.now())) {
    if (stop?.aborted) throw abortError();
    const gap = lastAsk + MIN_GAP_MS - Date.now();
    if (gap > 0) await sleep(gap);
    lastAsk = Date.now();
    const ctl = new AbortController();
    const abort = () => ctl.abort();
    stop?.addEventListener('abort', abort);
    const timer = setTimeout(abort, timeoutMs);
    try {
      const res = await fetch(OVERPASS[idx], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(q)}`,
        signal: ctl.signal
      });
      if (res.status === 429) { const e = new Error('serveur occupé (trop de demandes)'); e.rest = THROTTLE_REST_MS; throw e; }
      if (!res.ok) throw new Error(`serveur occupé (HTTP ${res.status})`);
      const json = await res.json();
      // Réponse coupée par le serveur (« runtime error : timed out ») : incomplète, pas gardée
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('serveur occupé (réponse incomplète)');
      preferred = idx;
      restUntil[idx] = 0;
      try { localStorage.setItem('roadServer2', String(idx)); } catch { /* navigation privée */ }
      return json;
    } catch (e) {
      if (stop?.aborted) throw abortError();
      restUntil[idx] = Date.now() + (e.rest || SERVER_REST_MS);
      err = e.name === 'AbortError' ? 'serveurs OpenStreetMap trop lents' : (e.message || 'serveurs OpenStreetMap injoignables');
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener('abort', abort);
    }
  }
  throw new Error(err || 'serveurs OpenStreetMap injoignables');
}

async function fetchTile(key) {
  loadingKey = key;
  setRoad({ loading: true });
  try {
    const parsed = parseOverpass(await overpassJson(tileQuery(key, !country)));
    if (parsed.country) country = parsed.country;
    const entry = { data: { ways: parsed.ways, nodes: parsed.nodes }, country, at: Date.now() };
    tiles.set(key, entry);
    cachePut(key, entry);
    failed.delete(key);
    loadingKey = '';
    setRoad({ loading: false, error: '' });
  } catch (e) {
    failed.set(key, Date.now());
    loadingKey = '';
    setRoad({ loading: false, error: e.message });
  }
}

// Carré lu pour un trajet entier (lib/routeSigns.js) : en mémoire ou gardé sur l'appareil, sinon
// demandé à Overpass (même requête que pour la voiture) quand la voiture n'attend rien : la lecture
// autour de la voiture passe toujours avant et interrompt celle-ci (AbortError, à refaire). Ni gardé
// en mémoire ni stocké ici : un long trajet chasserait les carrés de la voiture.
let routeCtl = null;
const ROUTE_TIMEOUT_MS = 45000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const roadCountry = () => country;
export async function loadRouteTile(key) {
  const have = tiles.get(key) || cacheGet(key);
  if (have) {
    if (!country && have.country) country = have.country;
    return have;
  }
  while (loadingKey) await sleep(700);
  const again = tiles.get(key) || cacheGet(key);   // lu entre-temps pour la voiture
  if (again) return again;
  const mine = `route:${key}`;
  loadingKey = mine;
  routeCtl = new AbortController();
  try {
    const parsed = parseOverpass(await overpassJson(tileQuery(key, !country), routeCtl.signal, ROUTE_TIMEOUT_MS));
    if (parsed.country) country = parsed.country;
    return { data: { ways: parsed.ways, nodes: parsed.nodes }, country, at: Date.now() };
  } finally {
    routeCtl = null;
    if (loadingKey === mine) loadingKey = '';
    if (lastWant) ensureRoadData(...lastWant);   // la voiture attendait peut-être un carré
  }
}

// Appelée à chaque position : met en commun les carrés lus autour de la voiture et lit le suivant
export function ensureRoadData(lat, lon, speed = 0, heading = null) {
  lastWant = [lat, lon, Number(speed) || 0, heading];
  const keys = tilesNeeded(lat, lon, Number(speed) || 0, heading);
  for (const k of keys) {
    if (tiles.has(k)) continue;
    const c = cacheGet(k);
    if (c) {
      tiles.set(k, c);
      if (!country && c.country) country = c.country;
    }
  }
  if (tiles.size > MEM_MAX_TILES) {
    const old = [...tiles.entries()].filter(([k]) => !keys.includes(k)).sort((a, b) => a[1].at - b[1].at);
    for (const [k] of old.slice(0, tiles.size - MEM_MAX_TILES)) tiles.delete(k);
  }
  const have = keys.filter((k) => tiles.has(k));
  const mk = `${[...have].sort().join(',')}|${country}`;
  if (mk !== mergedKey) {
    mergedKey = mk;
    setRoad({ data: have.length ? merge(have) : null, tiles: have.length });
  }
  const now = Date.now();
  const next = keys.find((k) => !tiles.has(k) && now - (failed.get(k) || 0) > RETRY_MS);
  if (!next) return;
  if (loadingKey) {
    // Carré d'un trajet en cours de lecture : interrompu, la voiture d'abord (il relance ceci en finissant)
    if (loadingKey.startsWith('route:')) routeCtl?.abort();
    return;
  }
  fetchTile(next).then(() => { if (lastWant) ensureRoadData(...lastWant); });
}

// ─── État en direct (route, limitation, vitesse) partagé : carte, badge de limitation ───
let live = null;
const liveListeners = new Set();
export function setRoadLive(v) {
  live = v;
  liveListeners.forEach((f) => f(live));
}
export const getRoadLive = () => live;
export function useRoadLive() {
  const [v, setV] = useState(live);
  useEffect(() => {
    liveListeners.add(setV);
    setV(live);
    return () => { liveListeners.delete(setV); };
  }, []);
  return v;
}

// ─── Résumé partagé avec les autres écrans (PC de l'atelier) ───────────────────────
// Le téléphone qui envoie sa position joint ce résumé (limitation, vitesse, type de route, panneaux
// devant avec leur distance) ; le serveur le transmet à tous les écrans (server.js : POST /api/gps,
// GET /api/road, message WebSocket « road »). Ni coordonnées, ni nom de rue, ni identifiant de
// panneau : rien qui situe la voiture.
const SHARED_KINDS = new Set(['camera', 'stop', 'give_way', 'signals', 'crossing', 'rail', 'bump', 'city', 'limit_sign', 'hazard',
  'roundabout', 'toll', 'school', 'curve', 'no_overtaking']);
export function roadSummary(v) {
  if (!v) return null;
  const hz = (v.rs?.hazards || [])
    .filter((h) => SHARED_KINDS.has(h.kind) && (!['signals', 'crossing', 'give_way'].includes(h.kind) || h.dist < 150))
    .slice(0, 6)
    .map((h) => ({ kind: h.kind, sub: h.sub || '', dist: h.dist, limit: h.limit || null, safe: h.safe || null }));
  return {
    limit: v.limit || null,
    limitBase: v.limitBase || null,
    limitSrc: v.limitSrc || '',
    wetLowered: Boolean(v.wetLowered),
    level: v.level || '',
    speed: v.speed === null || v.speed === undefined ? null : Math.round(v.speed),   // boîtier seulement
    speedSrc: v.speedSrc || '',
    highway: v.rs?.road?.highway || '',
    noOvertaking: Boolean(v.rs?.noOvertaking),
    moving: v.heading !== null && v.heading !== undefined,
    hazards: hz
  };
}

const REMOTE_MAX_AGE_MS = 30000;
let remote = null;   // { ...résumé, at } reçu du serveur
const remoteListeners = new Set();
export function setServerRoad(r) {
  remote = r && typeof r === 'object' ? { ...r, at: r.at || Date.now() } : null;
  remoteListeners.forEach((f) => f(remote));
}

// Même forme que l'état local (setRoadLive) : la limitation et les panneaux du jumeau, du badge…
function remoteView(r) {
  if (!r || Date.now() - r.at > REMOTE_MAX_AGE_MS) return null;
  return {
    remote: true,
    at: r.at,
    limit: r.limit,
    limitBase: r.limitBase,
    limitSrc: r.limitSrc,
    wetLowered: r.wetLowered,
    level: r.level,
    speed: r.speed,
    speedSrc: r.speedSrc,
    heading: r.moving ? 0 : null,
    rs: {
      road: r.highway ? { name: '', highway: r.highway } : null,
      noOvertaking: Boolean(r.noOvertaking),
      hazards: (r.hazards || []).map((h, i) => ({ ...h, id: `r${i}-${h.kind}` }))
    }
  };
}

// ─── Vitesse actuelle de la voiture ────────────────────────────────────────────────
// C'est la vitesse du compteur, lue par le boîtier Diaginov (OBD, PID 0D), qu'on compare à la
// limitation : jamais la vitesse GPS du téléphone. Trame « récente » d'après l'heure de réception
// sur cet écran (_rx, posé par useObdSocket) : pas d'écart d'horloge serveur / téléphone. Le
// simulateur ne compte pas (vitesse inventée sur une vraie route).
export const CAR_SPEED_MAX_AGE_MS = 6000;   // le boîtier envoie toutes les 2 s
export const OVER_TOL = { tag: 5, zone: 5, est: 10 };   // marge avant « vitesse excessive » (km/h)

export function carSpeed(live, now = Date.now()) {
  if (!live || live.source === 'simulator' || live.obd_ready === false) return null;
  const rx = Number(live._rx) || 0;
  if (!rx || now - rx > CAR_SPEED_MAX_AGE_MS) return null;
  if (live.speed === null || live.speed === undefined || live.speed === '') return null;
  const v = Number(live.speed);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

// Vitesse actuelle comparée au panneau : 'over' (au-delà de la marge), 'near', 'ok' ; '' sans
// limitation ou sans vitesse du boîtier
export function speedLevel(speed, limit, limitSrc = '') {
  if (!limit || speed === null || speed === undefined) return '';
  const tol = OVER_TOL[limitSrc] ?? 5;
  return speed > limit + tol ? 'over' : speed > limit ? 'near' : 'ok';
}

// Vitesse du boîtier, qui repasse à null quand les trames s'arrêtent
export function useCarSpeed(liveData) {
  const [, tick] = useState(0);
  const v = carSpeed(liveData);
  useEffect(() => {
    if (v === null) return undefined;
    const left = (Number(liveData?._rx) || 0) + CAR_SPEED_MAX_AGE_MS - Date.now();
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, left) + 100);
    return () => clearTimeout(t);
  }, [liveData, v]);
  return v;
}

// Route à afficher : celle de ce téléphone s'il envoie sa position, sinon celle du téléphone dans
// la voiture reçue du serveur (30 s au plus)
export function useRoadView() {
  const local = useRoadLive();
  const [r, setR] = useState(remote);
  const [, tick] = useState(0);
  useEffect(() => {
    remoteListeners.add(setR);
    setR(remote);
    const t = setInterval(() => tick((n) => n + 1), 5000);   // passe à « rien » quand le téléphone se tait
    return () => { remoteListeners.delete(setR); clearInterval(t); };
  }, []);
  return local || remoteView(r);
}

// Même chose, avec la vitesse actuelle de la voiture lue par le boîtier sur cet écran (le PC reçoit
// les mêmes trames que le téléphone) comparée à la limitation : badge, jumeau numérique
export function useRoadSpeedView(liveData) {
  const view = useRoadView();
  const speed = useCarSpeed(liveData);
  if (!view) return null;
  return { ...view, speed, speedSrc: speed === null ? '' : 'box', level: speedLevel(speed, view.limit, view.limitSrc) };
}

// Monté une fois dans App : résumé du serveur à l'ouverture (ensuite par le WebSocket)
export function useServerRoad() {
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/road`);
        const json = await res.json();
        if (alive && json.success && json.road) setServerRoad(json.road);
      } catch { /* serveur injoignable */ }
    };
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
}

export const ROAD_KIND_ICON = {
  camera: '📷', stop: '🛑', give_way: '🔻', signals: '🚦', crossing: '🚸', rail: '🚆',
  bump: '〰️', city: '🏘️', limit_sign: '⭕', hazard: '⚠️', roundabout: '🔄', toll: '🎫', school: '🏫',
  curve: '↪️', no_overtaking: '🚫'
};
