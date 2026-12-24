// ═══════════════════════════════════════════════════════════════════════════════
//  road_now.js — Limitation et panneaux devant la voiture, pour tous les écrans
//
//  Le téléphone dans la voiture calcule la limitation de la route suivie et les panneaux devant lui
//  (OpenStreetMap, lib/roadInfo.js du site) et joint ce résumé à sa position (POST /api/gps).
//  Le serveur le vérifie, le garde en mémoire et le transmet à tous les écrans (message WebSocket
//  « road », GET /api/road) : le jumeau numérique du PC montre les panneaux sans mot de passe.
//  Le résumé ne contient ni coordonnées, ni nom de rue, ni identifiant de panneau.
//  Plus montré 30 s après la dernière position.
// ═══════════════════════════════════════════════════════════════════════════════

const MAX_AGE_MS = 30000;
const KINDS = new Set(['camera', 'stop', 'give_way', 'signals', 'crossing', 'rail', 'bump', 'city', 'limit_sign', 'hazard',
  'roundabout', 'toll', 'school', 'curve', 'no_overtaking']);
const SUBS = new Set(['', 'curve', 'school', 'animals', 'slippery', 'rocks', 'pedestrians', 'intersection',
  'left', 'right', 'nobarrier', 'barrier', 'table', 'chicane', 'rumble', 'sign', 'area']);
const HIGHWAYS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'road']);
const SRC = new Set(['', 'tag', 'zone', 'est']);
const LEVELS = new Set(['', 'ok', 'near', 'over']);

let now = null;

const int = (x, lo, hi) => {
  const n = Math.round(Number(x));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

// Résumé envoyé par le téléphone, vérifié champ par champ ; null si inutilisable
function clean(r) {
  if (!r || typeof r !== 'object') return null;
  const hazards = (Array.isArray(r.hazards) ? r.hazards : []).slice(0, 6)
    .filter((h) => h && KINDS.has(h.kind))
    .map((h) => ({
      kind: h.kind,
      sub: SUBS.has(h.sub || '') ? (h.sub || '') : '',
      dist: int(h.dist, 0, 5000) ?? 0,
      limit: int(h.limit, 5, 200),
      safe: int(h.safe, 5, 200)   // virage : vitesse conseillée
    }));
  return {
    limit: int(r.limit, 5, 200),
    limitBase: int(r.limitBase, 5, 200),
    limitSrc: SRC.has(r.limitSrc) ? r.limitSrc : '',
    wetLowered: r.wetLowered === true,
    level: LEVELS.has(r.level) ? r.level : '',
    // vitesse actuelle de la voiture (compteur, boîtier) ; null sans boîtier
    speed: r.speed === null || r.speed === undefined ? null : int(r.speed, 0, 400),
    speedSrc: r.speedSrc === 'box' ? 'box' : '',
    highway: HIGHWAYS.has(r.highway) ? r.highway : '',
    noOvertaking: r.noOvertaking === true,
    moving: r.moving === true,
    hazards
  };
}

// Position reçue avec son résumé : renvoie le résumé à diffuser (ou null)
function onFix(raw) {
  const r = clean(raw);
  if (!r) return null;
  now = { ...r, at: Date.now() };
  return now;
}

function view() {
  return now && Date.now() - now.at <= MAX_AGE_MS ? now : null;
}

module.exports = { onFix, view, clean };
