// ═══════════════════════════════════════════════════════════════════════════════
//  weather_now.js — Météo à la position de la voiture, pour tous les écrans
//
//  Le téléphone dans la voiture envoie sa position (POST /api/gps). Le serveur lit alors la météo
//  du lieu chez Open-Meteo (gratuit, sans clé), au plus toutes les 10 min ou après 5 km, position
//  arrondie à 0,01° (≈ 1 km). Il ne garde que le bloc « current » (pluie, neige, code météo,
//  température, rafales, visibilité), sans coordonnées : GET /api/weather est donc public, et le PC
//  de l'atelier voit la pluie dans le jumeau numérique sans le mot de passe atelier.
//  En mémoire seulement (rien dans le store) ; plus montrée 30 min après la dernière position.
// ═══════════════════════════════════════════════════════════════════════════════

const API = 'https://api.open-meteo.com/v1/forecast';
const REFRESH_MS = 10 * 60 * 1000;
const MOVE_M = 5000;
const RETRY_MS = 2 * 60 * 1000;
const MAX_AGE_MS = 30 * 60 * 1000;
const FIELDS = 'precipitation,rain,showers,snowfall,weather_code,temperature_2m,wind_gusts_10m,visibility,is_day';

let now = null;          // { cur, at }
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

// Appelée à chaque position du téléphone ; onUpdate(view) quand une nouvelle météo est lue
async function onFix(lat, lon, onUpdate) {
  lastFixAt = Date.now();
  const t = Date.now();
  if (loading || t - failAt < RETRY_MS) return;
  if (now && lastPos && t - now.at < REFRESH_MS && distM(lastPos, [lat, lon]) < MOVE_M) return;
  loading = true;
  try {
    const q = new URLSearchParams({ latitude: lat.toFixed(2), longitude: lon.toFixed(2), current: FIELDS, timezone: 'auto' });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    const res = await fetch(`${API}?${q}`, { signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json.current) throw new Error('réponse sans météo');
    const c = json.current;
    now = {
      cur: {
        time: c.time, interval: c.interval, precipitation: c.precipitation, rain: c.rain, showers: c.showers,
        snowfall: c.snowfall, weather_code: c.weather_code, temperature_2m: c.temperature_2m,
        wind_gusts_10m: c.wind_gusts_10m, visibility: c.visibility, is_day: c.is_day
      },
      at: Date.now()
    };
    lastPos = [lat, lon];
    lastError = '';
    if (onUpdate) onUpdate(view());
  } catch (e) {
    failAt = Date.now();
    lastError = e.name === 'AbortError' ? 'délai dépassé' : e.message;
    console.warn('[METEO] Lecture Open-Meteo :', lastError);
  } finally {
    loading = false;
  }
}

// Météo actuelle, ou null si la voiture n'a plus envoyé de position depuis 30 min
function view() {
  if (!now || Date.now() - lastFixAt > MAX_AGE_MS) return null;
  return { cur: now.cur, at: now.at };
}

const status = () => ({ hasWeather: Boolean(now), lastFixAt, lastError });

module.exports = { onFix, view, status };
