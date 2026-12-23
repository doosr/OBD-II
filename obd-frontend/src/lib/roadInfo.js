import { useEffect, useState } from 'react';
import { API_BASE } from '../api';

// Panneaux, dangers et limitations de vitesse autour de la voiture, d'après OpenStreetMap
// (API Overpass, gratuite, sans clé). Le téléphone lit les routes et panneaux par carrés d'environ
// 1 km (celui de la voiture d'abord, puis ceux devant elle), un serveur Overpass à la fois (le
// dernier qui a répondu en premier), et garde les carrés lus : un trajet habituel s'affiche tout de
// suite. Le calcul (route suivie, limitation, panneaux devant) se fait dans le navigateur.
// Données collaboratives : parfois incomplètes, les panneaux réels priment.

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];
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

// Panneau ou danger d'un nœud OpenStreetMap ; null si rien d'utile au conducteur
export function nodeKind(tags = {}) {
  if (tags.highway === 'speed_camera') return { kind: 'camera' };
  if (tags.railway === 'level_crossing') return { kind: 'rail' };
  if (tags.hazard) return { kind: 'hazard', sub: HAZARD_SUB[tags.hazard] || '' };
  if (tags.highway === 'stop') return { kind: 'stop' };
  if (tags.traffic_calming && tags.traffic_calming !== 'no' && tags.traffic_calming !== 'island') return { kind: 'bump' };
  if (tags.highway === 'give_way') return { kind: 'give_way' };
  if (tags.highway === 'traffic_signals') return { kind: 'signals' };
  if (tags.highway === 'crossing') return { kind: 'crossing' };
  const sign = String(tags.traffic_sign || '').toLowerCase();
  if (sign.includes('city_limit')) return { kind: 'city' };
  if (sign.includes('maxspeed') || /\[\d+\]/.test(sign)) return { kind: 'limit_sign' };
  return null;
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
      if (t.oneway === '-1') pts = pts.reverse();
      ways.push({
        id: el.id,
        highway: t.highway || '',
        name: t.name || t.ref || '',
        ref: t.ref || '',
        oneway: isOneway(t),
        tags: {
          maxspeed: t.maxspeed, fwd: t.oneway === '-1' ? t['maxspeed:backward'] : t['maxspeed:forward'],
          bwd: t.oneway === '-1' ? t['maxspeed:forward'] : t['maxspeed:backward'],
          zone: t['maxspeed:type'] || t['source:maxspeed'] || t['zone:maxspeed'] || '',
          minspeed: t.minspeed
        },
        pts
      });
    } else if (el.type === 'node' && Number.isFinite(el.lat)) {
      const k = nodeKind(t);
      if (!k) continue;
      const dir = Number(t.direction ?? t['camera:direction']);
      nodes.push({
        id: el.id, lat: r5(el.lat), lon: r5(el.lon), ...k,
        limit: parseMaxspeed(t.maxspeed),
        dir: Number.isFinite(dir) ? dir : null
      });
    }
  }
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
      if (!best || score < best.score) best = { way: w, d, score, forward };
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

// État de la route à cette position : route suivie, limitation, minimum, panneaux devant
export function roadState(data, { lat, lon, acc = null }, heading = null) {
  if (!data) return null;
  const match = matchWay(data.ways, lat, lon, heading, acc);
  const urban = urbanGuess(data.ways, lat, lon);
  const lim = wayLimit(match, data, urban);
  const minspeed = match ? parseMaxspeed(match.way.tags.minspeed, data.country) : null;
  return {
    road: match ? { id: match.way.id, name: match.way.name, highway: match.way.highway, pts: match.way.pts } : null,
    limit: lim?.limit ?? null,
    limitSrc: lim?.src ?? '',
    minspeed,
    urban,
    country: data.country,
    hazards: hazardsAhead(data.nodes, lat, lon, heading)
  };
}

// ─── Lecture Overpass par carrés (0,01° : ≈ 1,1 × 0,9 km), gardés sur le téléphone ─────
export const TILE = 0.01;
const CACHE_PREFIX = 'roadTile:';
const CACHE_MAX_TILES = 16;
const CACHE_MAX_CHARS = 500000;     // carré plus lourd (centre de grande ville) : en mémoire seulement
const CACHE_DAYS = 30;
const MEM_MAX_TILES = 40;
const RETRY_MS = 30000;
const FETCH_TIMEOUT_MS = 30000;
const SERVER_REST_MS = 5 * 60 * 1000;   // serveur saturé / trop lent : écarté 5 min (s'il en reste un autre)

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
node${bb}[highway~"^(traffic_signals|stop|give_way|speed_camera|crossing)$"];
node${bb}[railway=level_crossing];
node${bb}[traffic_calming];
node${bb}[hazard];
node${bb}[traffic_sign];
);
out qt;${withCountry ? `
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

const tiles = new Map();      // carré -> { data: { ways, nodes }, country, at }
const failed = new Map();     // carré -> heure du dernier échec
let country = '';
let loadingKey = '';
// Serveur Overpass qui a répondu en dernier (gardé sur le téléphone), serveurs écartés un moment
let preferred = 0;
try { preferred = Math.min(OVERPASS.length - 1, Math.max(0, Number(localStorage.getItem('roadServer')) || 0)); } catch { /* défaut */ }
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

async function fetchTile(key) {
  loadingKey = key;
  setRoad({ loading: true });
  const q = tileQuery(key, !country);
  let err = '';
  for (const idx of serverOrder(preferred, restUntil, Date.now())) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(OVERPASS[idx], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(q)}`,
        signal: ctl.signal
      });
      if (!res.ok) throw new Error(`serveur occupé (HTTP ${res.status})`);
      const json = await res.json();
      // Réponse coupée par le serveur (« runtime error : timed out ») : incomplète, pas gardée
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('serveur occupé (réponse incomplète)');
      const parsed = parseOverpass(json);
      clearTimeout(timer);
      if (parsed.country) country = parsed.country;
      const entry = { data: { ways: parsed.ways, nodes: parsed.nodes }, country, at: Date.now() };
      tiles.set(key, entry);
      cachePut(key, entry);
      preferred = idx;
      restUntil[idx] = 0;
      try { localStorage.setItem('roadServer', String(idx)); } catch { /* navigation privée */ }
      failed.delete(key);
      loadingKey = '';
      setRoad({ loading: false, error: '' });
      return;
    } catch (e) {
      clearTimeout(timer);
      restUntil[idx] = Date.now() + SERVER_REST_MS;
      err = e.name === 'AbortError' ? 'serveurs OpenStreetMap trop lents' : (e.message || 'serveurs OpenStreetMap injoignables');
    }
  }
  failed.set(key, Date.now());
  loadingKey = '';
  setRoad({ loading: false, error: err });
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
  if (loadingKey) return;
  const now = Date.now();
  const next = keys.find((k) => !tiles.has(k) && now - (failed.get(k) || 0) > RETRY_MS);
  if (!next) return;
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
const SHARED_KINDS = new Set(['camera', 'stop', 'give_way', 'signals', 'crossing', 'rail', 'bump', 'city', 'limit_sign', 'hazard']);
export function roadSummary(v) {
  if (!v) return null;
  const hz = (v.rs?.hazards || [])
    .filter((h) => SHARED_KINDS.has(h.kind) && (!['signals', 'crossing', 'give_way'].includes(h.kind) || h.dist < 150))
    .slice(0, 6)
    .map((h) => ({ kind: h.kind, sub: h.sub || '', dist: h.dist, limit: h.limit || null }));
  return {
    limit: v.limit || null,
    limitBase: v.limitBase || null,
    limitSrc: v.limitSrc || '',
    wetLowered: Boolean(v.wetLowered),
    level: v.level || '',
    speed: v.speed === null || v.speed === undefined ? null : Math.round(v.speed),   // boîtier seulement
    speedSrc: v.speedSrc || '',
    highway: v.rs?.road?.highway || '',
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
  bump: '〰️', city: '🏘️', limit_sign: '⭕', hazard: '⚠️'
};
