// ═══════════════════════════════════════════════════════════════════════════════
//  weather_now.js — Météo à la position de la voiture, pour tous les écrans
//
//  Le téléphone dans la voiture envoie sa position (POST /api/gps). Le serveur lit alors la météo
//  du lieu chez Open-Meteo (gratuit, sans clé), au plus toutes les 10 min ou après 5 km, position
//  arrondie à 0,01° (≈ 1 km) :
//   - bloc « current » (pluie, neige, code météo, température, rafales, visibilité) et pluie des
//     7 derniers jours (premières pluies : chaussée très glissante) ;
//   - pluie par quart d'heure de 4 modèles (ICON-2I 2 km, ICON-EU, ARPEGE Europe, ECMWF IFS) :
//     aucun radar public ne couvre la Tunisie, la pluie vient de l'accord des modèles
//     (le site fait la comparaison, lib/weather.js du site : mêmes requêtes).
//  Plus la réponse du conducteur (« Il pleut » / « Il ne pleut pas »), jointe à sa position.
//  Sans coordonnées : GET /api/weather est donc public, et le PC de l'atelier voit la pluie dans le
//  jumeau numérique sans le mot de passe atelier.
//  En mémoire seulement (rien dans le store) ; plus montrée 30 min après la dernière position.
// ═══════════════════════════════════════════════════════════════════════════════

const API = 'https://api.open-meteo.com/v1/forecast';
const REFRESH_MS = 10 * 60 * 1000;
const MOVE_M = 5000;
const RETRY_MS = 2 * 60 * 1000;
const MAX_AGE_MS = 30 * 60 * 1000;
const REPORT_MS = 45 * 60 * 1000;
const FIELDS = 'precipitation,rain,showers,snowfall,weather_code,temperature_2m,wind_gusts_10m,visibility,is_day';
// [nom Open-Meteo, clé courte] : mêmes modèles que lib/weather.js du site
const MODELS = [
  ['italia_meteo_arpae_icon_2i', 'i2'],
  ['icon_eu', 'ie'],
  ['meteofrance_arpege_europe', 'ar'],
  ['ecmwf_ifs', 'ec']
];

let now = null;          // { cur, m15, dry7, at }
let report = null;       // { v: 'rain' | 'dry', at }
let lastPos = null;      // [lat, lon] de la dernière lecture (jamais renvoyé)
let lastFixAt = 0;
let loading = false;
let failAt = 0;
let lastError = '';

function distM(a, b) {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  const y = (b[0] - a[0]) * k;
  return Math.hypot(x, y) * 6371000;
}

const num = (x) => (x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Number(x));
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

// Pluie par quart d'heure et par modèle → { time, models: { i2: { p, c } … } } (nombres seulement)
function compactModels(m) {
  if (!m || !Array.isArray(m.time) || m.time.length > 12 || !m.time.every((t) => TIME_RE.test(t))) return null;
  const models = {};
  for (const [name, key] of MODELS) {
    const p = m[`precipitation_${name}`];
    if (!Array.isArray(p) || !p.some((x) => x !== null)) continue;
    const c = Array.isArray(m[`weather_code_${name}`]) ? m[`weather_code_${name}`] : [];
    models[key] = { p: m.time.map((_, i) => num(p[i])), c: m.time.map((_, i) => num(c[i])) };
  }
  return Object.keys(models).length ? { time: m.time, models } : null;
}

function pastWeekRain(daily) {
  const a = daily && daily.precipitation_sum;
  if (!Array.isArray(a) || a.length < 2) return null;
  const past = a.slice(0, -1).map(num).filter((x) => x !== null);
  return past.length ? Math.round(past.reduce((s, x) => s + x, 0) * 10) / 10 : null;
}

async function getJson(params) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(`${API}?${new URLSearchParams(params)}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Appelée à chaque position du téléphone ; onUpdate(view) quand une nouvelle météo est lue
async function onFix(lat, lon, onUpdate) {
  lastFixAt = Date.now();
  const t = Date.now();
  if (loading || t - failAt < RETRY_MS) return;
  if (now && lastPos && t - now.at < REFRESH_MS && distM(lastPos, [lat, lon]) < MOVE_M) return;
  loading = true;
  try {
    const base = { latitude: lat.toFixed(2), longitude: lon.toFixed(2), timezone: 'auto' };
    const [a, b] = await Promise.allSettled([
      getJson({ ...base, current: FIELDS, daily: 'precipitation_sum', past_days: '7', forecast_days: '1' }),
      getJson({
        ...base, minutely_15: 'precipitation,weather_code', past_minutely_15: '1', forecast_minutely_15: '4',
        models: MODELS.map((m) => m[0]).join(',')
      })
    ]);
    if (a.status !== 'fulfilled') throw a.reason;
    const c = a.value.current;
    if (!c) throw new Error('réponse sans météo');
    now = {
      cur: {
        time: TIME_RE.test(c.time) ? c.time : '', interval: num(c.interval), precipitation: num(c.precipitation), rain: num(c.rain),
        showers: num(c.showers), snowfall: num(c.snowfall), weather_code: num(c.weather_code), temperature_2m: num(c.temperature_2m),
        wind_gusts_10m: num(c.wind_gusts_10m), visibility: num(c.visibility), is_day: num(c.is_day)
      },
      dry7: pastWeekRain(a.value.daily),
      m15: b.status === 'fulfilled' ? compactModels(b.value.minutely_15) : null,
      at: Date.now()
    };
    lastPos = [lat, lon];
    lastError = b.status === 'fulfilled' ? '' : `modèles : ${b.reason && b.reason.message}`;
    if (onUpdate) onUpdate(view());
  } catch (e) {
    failAt = Date.now();
    lastError = e.name === 'AbortError' ? 'délai dépassé' : e.message;
    console.warn('[METEO] Lecture Open-Meteo :', lastError);
  } finally {
    loading = false;
  }
}

// Réponse du conducteur jointe à sa position ({ v, age en s } ou rien) ; true si elle a changé
function setReport(raw) {
  const v = raw && (raw.v === 'rain' || raw.v === 'dry') ? raw.v : '';
  const age = Math.max(0, Math.min(REPORT_MS / 1000, Number(raw && raw.age) || 0));
  const prev = report && Date.now() - report.at < REPORT_MS ? report.v : '';
  report = v ? { v, at: Date.now() - age * 1000 } : null;
  return v !== prev;
}

// Météo actuelle, ou null si la voiture n'a plus envoyé de position depuis 30 min
function view() {
  if (!now || Date.now() - lastFixAt > MAX_AGE_MS) return null;
  const rep = report && Date.now() - report.at < REPORT_MS ? report : null;
  return { cur: now.cur, m15: now.m15, dry7: now.dry7, report: rep, at: now.at };
}

const status = () => ({ hasWeather: Boolean(now), lastFixAt, lastError });

module.exports = { onFix, setReport, view, status, compactModels, pastWeekRain };
