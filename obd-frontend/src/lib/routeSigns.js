import { useEffect, useMemo, useState } from 'react';
import { bearing, distM, hazardsAlong, loadRouteTile, matchWay, roadCountry, tileKey, wayLimit } from './roadInfo';
import { hazardLabel } from './voice';

// Panneaux et dangers sur tout le trajet affiché (trajet enregistré, ou trace en cours), pas
// seulement autour de la voiture. La trace est coupée en morceaux d'environ 2 km ; pour chacun, les
// carrés OpenStreetMap qu'il traverse sont lus (mêmes requêtes que pour la voiture, lib/roadInfo.js :
// rien de plus précis sur le trajet n'est envoyé aux serveurs Overpass), puis on garde :
//  - les panneaux et dangers à moins de 20 m de la trace (radar 40 m, école 70 m), un par endroit ;
//  - les changements de limitation des routes suivies (limitation écrite dans OpenStreetMap,
//    jamais estimée) : panneau de limitation placé au début de chaque tronçon limité.
// Le résultat d'un morceau (petit) est gardé sur l'appareil : un trajet rouvert s'affiche tout de
// suite, sans relire les carrés. Données collaboratives : parfois incomplètes.

// Affichage commun (carte, jumeau numérique) : ordre des types (dangers d'abord), texte, kilomètre
export const ROUTE_KINDS = ['camera', 'limit_sign', 'rail', 'school', 'hazard', 'curve', 'stop', 'bump', 'toll', 'no_overtaking', 'city',
  'roundabout', 'give_way', 'signals', 'crossing'];
export const ROUTE_FREQUENT = new Set(['signals', 'crossing', 'give_way']);
export const fmtKm = (m) => `km ${(m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
export function routeSignText(n) {
  if (n.derived) return `Limitation ${n.limit} km/h (début de la route limitée, d’après OpenStreetMap)`;
  return `${hazardLabel(n.kind, n.sub).fr}${n.kind === 'school' && n.sub === 'area' ? ' (école à proximité)' : ''}${n.limit ? ` · ${n.limit} km/h` : ''}`;
}

export const CHUNK_M = 2000;          // longueur d'un morceau de trace
const LIVE_STEP_M = 300;              // trace en cours : dernier morceau relu tous les 300 m
const GAP_M = 300;                    // saut entre deux positions (GPS perdu) : la trace est coupée
const SIMPLIFY_M = 6;                 // simplification de la trace (m)
const BUF_M = 80;                     // carrés lus : jusqu'à 80 m de la trace (écoles)
const LIMIT_STEP_M = 25;              // limitation lue tous les 25 m le long de la trace
const RETRY_MS = 30000;
const STORE_PREFIX = 'routeSigns1:';
const STORE_MAX = 150;
const STORE_DAYS = 30;
const RAD = Math.PI / 180;
const proj = (lat0, lon0) => (lat, lon) => [(lon - lon0) * Math.cos(lat0 * RAD) * 111320, (lat - lat0) * 110540];

// Douglas-Peucker (pure, testée) : garde la forme de la trace à SIMPLIFY_M près
export function simplify(pts, tol = SIMPLIFY_M) {
  if (pts.length < 3) return pts.slice();
  const P = proj(pts[0][0], pts[0][1]);
  const xy = pts.map((p) => P(p[0], p[1]));
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a];
    const dx = xy[b][0] - ax;
    const dy = xy[b][1] - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let farD = tol;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i];
      const d = len ? Math.abs((x - ax) * dy - (y - ay) * dx) / len : Math.hypot(x - ax, y - ay);
      if (d > farD) { far = i; farD = d; }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

// Empreinte d'un morceau (FNV-1a) : même trace = même résultat gardé
function hashPts(pts) {
  let h = 0x811c9dc5;
  const s = pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${h.toString(36)}${pts.length.toString(36)}`;
}

function cumul(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  return cum;
}

// Morceaux de la trace (pure, testée). Points de trace : [t, lat, lon, …]. Coupée sur les positions
// brutes (un morceau fini ne change plus quand la trace s'allonge), puis chaque morceau simplifié.
// live : trace qui s'allonge ; son dernier morceau, pas fini, est arrêté au multiple de 300 m.
export function traceChunks(track, live = false) {
  const runs = [];
  let run = [];
  let prev = null;
  for (const p of track || []) {
    const lat = Number(p[1]);
    const lon = Number(p[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (prev) {
      const d = distM(prev[0], prev[1], lat, lon);
      if (d < 3) continue;
      if (d > GAP_M) { if (run.length > 1) runs.push(run); run = []; }
    }
    prev = [lat, lon];
    run.push(prev);
  }
  if (run.length > 1) runs.push(run);

  const out = [];
  let start = 0;
  runs.forEach((r, ri) => {
    const cum = cumul(r);
    let a = 0;
    while (a < r.length - 1) {
      let b = a + 1;
      while (b < r.length - 1 && cum[b] - cum[a] < CHUNK_M) b++;
      const complete = cum[b] - cum[a] >= CHUNK_M || !live || ri < runs.length - 1 || b < r.length - 1;
      let raw = r.slice(a, b + 1);
      let len = cum[b] - cum[a];
      if (!complete) {
        const keep = Math.floor(len / LIVE_STEP_M) * LIVE_STEP_M;
        if (keep <= 0) break;
        let e = a + 1;
        while (e < b && cum[e + 1] - cum[a] <= keep) e++;
        raw = r.slice(a, e + 1);
        len = cum[e] - cum[a];
      }
      const pts = simplify(raw);
      out.push({ key: hashPts(pts), pts, start: Math.round(start), len: Math.round(len), complete });
      start += cum[b] - cum[a];
      a = b;
    }
  });
  return out;
}

// Carrés OpenStreetMap touchés par un morceau, à BUF_M près (pure, testée)
export function chunkTiles(pts) {
  const keys = new Set();
  const dLat = BUF_M / 110540;
  const add = (lat, lon) => {
    const dLon = BUF_M / (111320 * Math.cos(lat * RAD));
    keys.add(tileKey(lat, lon));
    keys.add(tileKey(lat + dLat, lon)); keys.add(tileKey(lat - dLat, lon));
    keys.add(tileKey(lat, lon + dLon)); keys.add(tileKey(lat, lon - dLon));
  };
  for (let i = 0; i < pts.length; i++) {
    add(pts[i][0], pts[i][1]);
    if (i === 0) continue;
    const d = distM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    const n = Math.floor(d / 30);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      add(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t);
    }
  }
  return [...keys];
}

const keepFields = (n) => {
  const o = { id: n.id, lat: n.lat, lon: n.lon, kind: n.kind, sub: n.sub || '', dist: n.dist };
  if (n.limit) o.limit = n.limit;
  if (n.r) o.r = n.r;
  return o;
};

// Panneaux, dangers et changements de limitation le long d'un morceau (pure, testée)
// data : { ways, nodes, country } des carrés du morceau
export function chunkSigns(pts, data) {
  const cum = cumul(pts);
  const total = cum[cum.length - 1] || 0;
  const path = { pts, cum, total, end: '' };
  const signs = pts.length > 1 ? hazardsAlong(data.nodes || [], path, pts[0][0], pts[0][1]).map(keepFields) : [];

  // Routes proches de la trace seulement (le calcul de la route suivie les parcourt toutes)
  let s = Infinity; let w = Infinity; let n = -Infinity; let e = -Infinity;
  for (const p of pts) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
  const m = 0.0008;
  const ways = (data.ways || []).filter((wy) => wy.pts.some((p) => p[0] >= s - m && p[0] <= n + m && p[1] >= w - m && p[1] <= e + m));

  // Limitation écrite de la route suivie tous les 25 m ; un changement compte s'il dure 50 m
  // (un carrefour croise une autre route sur quelques mètres)
  const samples = [];
  let k = 1;
  for (let d = 0; d <= total && pts.length > 1; d += LIMIT_STEP_M) {
    while (k < pts.length - 1 && cum[k] < d) k++;
    const seg = cum[k] - cum[k - 1] || 1;
    const t = Math.max(0, Math.min(1, (d - cum[k - 1]) / seg));
    const lat = pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * t;
    const lon = pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t;
    const hd = bearing(pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]);
    const lim = wayLimit(matchWay(ways, lat, lon, hd, 15), { country: data.country || '' }, false);
    samples.push({ d: Math.round(d), v: lim && lim.src !== 'est' ? lim.limit : null, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 });
  }
  const limits = [];
  let cur = null;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    if (x.v === null || x.v === cur) continue;
    const nx = samples[i + 1];
    if (nx && nx.v !== x.v) continue;
    limits.push({ dist: x.d, limit: x.v, lat: x.lat, lon: x.lon });
    cur = x.v;
  }
  return { signs, limits };
}

// Trajet entier (pure, testée) : morceaux mis bout à bout, un panneau par endroit, limitations
// répétées retirées (même valeur que la précédente), limitation calculée retirée si un vrai panneau
// de même valeur est à moins de 150 m. { signs (triés, dist depuis le départ), done, km }
export function mergeRoute(chunks, results) {
  const all = [];
  const seen = new Set();
  const limits = [];
  let done = 0;
  let km = 0;
  for (const c of chunks) {
    const r = results.get(c.key);
    if (!r) continue;
    done += 1;
    km += c.len;
    for (const n of r.signs) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      all.push({ ...n, dist: c.start + n.dist });
    }
    for (const l of r.limits) limits.push({ ...l, dist: c.start + l.dist });
  }
  all.sort((a, b) => a.dist - b.dist);
  const kept = [];
  for (const h of all) {
    if (!kept.some((x) => x.kind === h.kind && x.sub === h.sub && Math.abs(h.dist - x.dist) < 40 && distM(h.lat, h.lon, x.lat, x.lon) < 60)) kept.push(h);
  }
  limits.sort((a, b) => a.dist - b.dist);
  let last = null;
  for (const l of limits) {
    if (l.limit === last) continue;
    last = l.limit;
    if (kept.some((x) => x.kind === 'limit_sign' && x.limit === l.limit && Math.abs(x.dist - l.dist) < 150)) continue;
    kept.push({ id: `lim:${l.lat},${l.lon}`, lat: l.lat, lon: l.lon, kind: 'limit_sign', sub: '', limit: l.limit, dist: l.dist, derived: true });
  }
  kept.sort((a, b) => a.dist - b.dist);
  return { signs: kept, done, km: Math.round(km / 100) / 10 };
}

// ─── Lecture : un morceau à la fois, du départ à l'arrivée ─────────────────────────
const results = new Map();     // empreinte -> { signs, limits }
const failedAt = new Map();    // empreinte -> heure de l'échec
let chunks = [];
let busy = false;
let error = '';
let fails = 0;                 // échecs de suite (serveurs saturés)
const MAX_PAUSE_MS = 5 * 60000;
let version = 0;
const listeners = new Set();
const notify = () => { version += 1; listeners.forEach((f) => f(version)); };

function stored(key) {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_PREFIX + key) || 'null');
    if (v && Array.isArray(v.signs) && Date.now() - v.at < STORE_DAYS * 864e5) return { signs: v.signs, limits: v.limits || [] };
  } catch { /* stockage indisponible */ }
  return null;
}
function store(key, r) {
  try {
    let idx = JSON.parse(localStorage.getItem(`${STORE_PREFIX}idx`) || '[]').filter((k) => k !== key);
    while (idx.length >= STORE_MAX) localStorage.removeItem(STORE_PREFIX + idx.shift());
    localStorage.setItem(STORE_PREFIX + key, JSON.stringify({ at: Date.now(), ...r }));
    idx = [...idx, key];
    localStorage.setItem(`${STORE_PREFIX}idx`, JSON.stringify(idx));
  } catch { /* plein, ou navigation privée : en mémoire seulement */ }
}

// Derniers carrés lus pour le trajet (un carré sert souvent à deux morceaux qui se suivent)
const recent = new Map();
async function routeTile(k) {
  if (recent.has(k)) return recent.get(k);
  const t = await loadRouteTile(k);
  recent.set(k, t);
  while (recent.size > 8) recent.delete(recent.keys().next().value);
  return t;
}

async function readChunk(c) {
  const data = { ways: new Map(), nodes: new Map(), country: '' };
  for (const k of chunkTiles(c.pts)) {
    const t = await routeTile(k);
    for (const wy of t.data.ways) data.ways.set(wy.id, wy);
    for (const nd of t.data.nodes) data.nodes.set(nd.id, nd);
    if (t.country) data.country = t.country;
  }
  return chunkSigns(c.pts, { ways: [...data.ways.values()], nodes: [...data.nodes.values()], country: data.country || roadCountry() });
}

// Prochain passage de la lecture (un seul minuteur)
let timer = null;
let pauseUntil = 0;            // serveurs saturés : rien demandé avant
function schedule(ms) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; pump(); }, ms);
}

async function pump() {
  if (busy) return;
  const now = Date.now();
  if (now < pauseUntil) { schedule(pauseUntil - now); notify(); return; }
  const next = chunks.find((c) => !results.has(c.key) && now - (failedAt.get(c.key) || 0) > RETRY_MS);
  if (!next) {
    // Morceaux en échec : nouvel essai quand leur attente est finie
    const left = chunks.filter((c) => !results.has(c.key));
    if (left.length) schedule(Math.max(1000, Math.min(...left.map((c) => (failedAt.get(c.key) || 0) + RETRY_MS)) - now));
    notify();
    return;
  }
  busy = true;
  notify();
  let wait = 200;
  try {
    const r = await readChunk(next);
    results.set(next.key, r);
    store(next.key, r);   // morceau pas fini aussi : même trace = même empreinte (page rouverte)
    failedAt.delete(next.key);
    error = '';
    fails = 0;
  } catch (e) {
    if (e.name === 'AbortError') wait = 3000;   // la voiture avait besoin d'un carré : on reprend après
    else {
      // Serveurs saturés : pause avant toute autre demande (30 s, puis 1, 2, 4 min…), pas de rafale
      failedAt.set(next.key, Date.now());
      error = e.message || 'serveurs OpenStreetMap injoignables';
      fails += 1;
      wait = Math.min(MAX_PAUSE_MS, RETRY_MS * 2 ** (fails - 1));
      pauseUntil = Date.now() + wait;
    }
  }
  busy = false;
  notify();
  schedule(wait);
}

// Trace affichée sur la carte (vide : rien à lire)
export function setRouteTrack(track, live = false) {
  chunks = traceChunks(track, live);
  for (const c of chunks) {
    if (results.has(c.key)) continue;
    const s = stored(c.key);
    if (s) results.set(c.key, s);
  }
  // Morceaux en cours d'une trace qui s'allonge : seuls ceux affichés restent en mémoire
  if (results.size > 300) {
    const want = new Set(chunks.map((c) => c.key));
    for (const k of results.keys()) if (!want.has(k)) results.delete(k);
  }
  notify();
  pump();
}

export function routeView() {
  const m = mergeRoute(chunks, results);
  const lenM = Math.round(chunks.reduce((t, c) => t + c.len, 0));   // trace entière (morceaux lus ou non)
  return { ...m, lenM, total: chunks.length, loading: busy || m.done < chunks.length, error: m.done < chunks.length ? error : '' };
}

// Panneaux du trajet affiché, mis à jour pendant la lecture (une seule trace à la fois : page Carte,
// ou jumeau numérique)
export function useRouteSigns(track, live = false) {
  const [v, setV] = useState(version);
  useEffect(() => {
    listeners.add(setV);
    return () => { listeners.delete(setV); };
  }, []);
  const n = track?.length || 0;
  const key = n ? `${n}:${track[0][0]}:${track[n - 1][0]}:${track[n - 1][1]}` : '';
  useEffect(() => { setRouteTrack(track || [], live); }, [key, live]);
  return useMemo(() => routeView(), [v, key]);
}
