import { useEffect, useState } from 'react';
import { API_BASE } from '../api';

// Météo à la position de la voiture (GPS du téléphone) : pluie, neige, orage, brouillard, vent,
// risque de verglas. Source : Open-Meteo (gratuit, sans clé), mesures et modèles mis à jour tous
// les quarts d'heure. Position envoyée arrondie à 0,01° (≈ 1 km). La voiture ne donne pas son capteur
// de pluie ni ses essuie-glaces par l'OBD standard ; sa température extérieure (PID 46, amb_temp),
// quand elle est lue, sert au risque de verglas.
// Deux sources pour le même état : le téléphone qui envoie sa position lit la météo lui-même ; les
// autres écrans (PC de l'atelier) reçoivent celle que le serveur lit à la position du téléphone
// (weather_now.js : GET /api/weather et message WebSocket « weather », sans coordonnées).

const API = 'https://api.open-meteo.com/v1/forecast';
const REFRESH_MS = 10 * 60 * 1000;     // nouvelle lecture toutes les 10 min…
const MOVE_M = 5000;                   // …ou après 5 km
const RETRY_MS = 2 * 60 * 1000;

// ─── Lecture des conditions (pure, testée) ──────────────────────────────────────
// cur : bloc « current » d'Open-Meteo ; ambient : température extérieure lue par la voiture (°C)
export function classifyWeather(cur, ambient = null) {
  if (!cur) return null;
  const code = Number(cur.weather_code);
  const perHour = (Number(cur.precipitation) || 0) * (3600 / (Number(cur.interval) || 900));
  const snowCm = Number(cur.snowfall) || 0;
  const temp = Number.isFinite(Number(ambient)) && ambient !== null ? Number(ambient) : Number(cur.temperature_2m);
  const gust = Number(cur.wind_gusts_10m) || 0;
  const vis = Number.isFinite(Number(cur.visibility)) ? Number(cur.visibility) : null;

  const storm = code >= 95;
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86 || snowCm > 0;
  const freezingRain = [56, 57, 66, 67].includes(code);
  const rainCode = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || storm;
  let rain = 'none';
  if (rainCode || perHour >= 0.2) {
    if (code === 65 || code === 82 || code === 67 || perHour >= 7.6) rain = 'heavy';
    else if (code === 63 || code === 81 || perHour >= 2.5) rain = 'moderate';
    else rain = 'light';
  }
  if (snow && rain !== 'none' && !rainCode) rain = 'none';   // précipitation de neige seulement
  const fog = code === 45 || code === 48 || (vis !== null && vis < 1000);
  const wet = rain !== 'none' || snow || freezingRain;
  const ice = freezingRain || code === 48 || (Number.isFinite(temp) && temp <= 3 && wet);
  const windy = gust >= 60;

  const label = ice ? 'Risque de verglas' : storm ? 'Orage' : snow ? 'Neige'
    : rain === 'heavy' ? 'Forte pluie' : rain === 'moderate' ? 'Pluie' : rain === 'light' ? 'Pluie faible'
    : fog ? 'Brouillard' : windy ? 'Vent fort' : code <= 1 ? 'Temps sec, dégagé' : code <= 3 ? 'Temps sec, nuageux' : 'Temps sec';
  const icon = ice ? '🧊' : storm ? '⛈️' : snow ? '🌨️' : rain !== 'none' ? '🌧️' : fog ? '🌫️' : windy ? '💨' : code <= 1 ? (cur.is_day === 0 ? '🌙' : '☀️') : '☁️';
  return {
    code, rain, snow, storm, fog, ice, windy, wet,
    mmh: Math.round(perHour * 10) / 10,
    temp: Number.isFinite(temp) ? Math.round(temp) : null,
    tempSrc: Number.isFinite(Number(ambient)) && ambient !== null ? 'car' : 'meteo',
    gust: Math.round(gust),
    visibility: vis,
    label, icon,
    level: ice || storm || snow || rain === 'heavy' ? 'danger' : wet || fog || windy ? 'warn' : 'ok'
  };
}

// Conseil le plus important pour ces conditions (ordre de gravité) ; null si temps sec et calme
export function weatherAdviceKinds(w) {
  if (!w) return [];
  const out = [];
  if (w.ice) out.push('ice');
  if (w.storm) out.push('storm');
  if (w.snow) out.push('snow');
  if (w.rain === 'heavy') out.push('rain_heavy');
  if (w.fog) out.push('fog');
  if (w.rain === 'light' || w.rain === 'moderate') out.push('rain');
  if (w.windy) out.push('wind');
  return out;
}

// Limitation par temps de pluie : en France, 130 → 110, 110 → 100, 90 → 80 (Code de la route).
// Ailleurs : pas de règle connue ici, la limitation reste celle de la route.
export function wetLimit(limit, country, wet) {
  if (!wet || !limit || country !== 'fr') return limit;
  if (limit >= 130) return 110;
  if (limit >= 110) return 100;
  if (limit >= 90) return 80;
  return limit;
}

// ─── Lecture Open-Meteo, partagée (guidage vocal, carte, jumeau) ─────────────────
let wx = { cur: null, at: 0, pos: null, local: false, loading: false, error: '', failAt: 0, version: 0 };
const listeners = new Set();
const setWx = (patch) => { wx = { ...wx, ...patch, version: wx.version + 1 }; listeners.forEach((f) => f(wx)); };
export const getWeatherRaw = () => wx;

export function useWeatherRaw() {
  const [v, setV] = useState(getWeatherRaw);
  useEffect(() => {
    listeners.add(setV);
    setV(getWeatherRaw());
    return () => { listeners.delete(setV); };
  }, []);
  return v;
}

const distM = (a, b) => {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  const y = (b[0] - a[0]) * k;
  return Math.hypot(x, y) * 6371000;
};

export async function ensureWeather(lat, lon) {
  const now = Date.now();
  if (wx.loading || now - wx.failAt < RETRY_MS) return;
  if (wx.cur && wx.pos && now - wx.at < REFRESH_MS && distM(wx.pos, [lat, lon]) < MOVE_M) return;
  setWx({ loading: true });
  try {
    const q = new URLSearchParams({
      latitude: lat.toFixed(2),
      longitude: lon.toFixed(2),
      current: 'precipitation,rain,showers,snowfall,weather_code,temperature_2m,wind_gusts_10m,visibility,is_day',
      timezone: 'auto'
    });
    const res = await fetch(`${API}?${q}`);
    if (!res.ok) throw new Error(`météo indisponible (HTTP ${res.status})`);
    const json = await res.json();
    if (!json.current) throw new Error('météo incomplète');
    setWx({ cur: json.current, at: Date.now(), pos: [lat, lon], local: true, loading: false, error: '' });
  } catch (e) {
    setWx({ loading: false, error: e.message || 'météo injoignable', failAt: Date.now() });
  }
}

// Météo lue par le serveur (position du téléphone dans la voiture) : prise si ce téléphone-ci ne
// lit pas la météo lui-même ; null (plus de position depuis 30 min) efface une météo venue du serveur
export function setServerWeather(w) {
  if (wx.local && Date.now() - wx.at < REFRESH_MS * 1.5) return;
  if (!w || !w.cur) {
    if (wx.cur && !wx.local) setWx({ cur: null, at: 0 });
    return;
  }
  if (wx.cur && !wx.local && w.at === wx.at) return;
  setWx({ cur: w.cur, at: w.at, pos: null, local: false, error: '' });
}

// Monté une fois dans App : météo du serveur à l'ouverture puis toutes les 2 min (en plus du WebSocket)
export function useServerWeather() {
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/weather`);
        const json = await res.json();
        if (alive && json.success) setServerWeather(json.weather);
      } catch { /* serveur injoignable : prochain essai */ }
    };
    load();
    const t = setInterval(load, 2 * 60 * 1000);
    return () => { alive = false; clearInterval(t); };
  }, []);
}

// Conditions à afficher : météo du lieu + température extérieure lue par la voiture si récente
export function useWeather(liveData) {
  const raw = useWeatherRaw();
  const fresh = liveData && liveData.source !== 'simulator' && Math.abs(Date.now() - (Number(liveData.ts) || 0)) < 60000;
  const amb = fresh && Number.isFinite(Number(liveData.amb_temp)) && liveData.amb_temp !== null ? Number(liveData.amb_temp) : null;
  return raw.cur ? { ...classifyWeather(raw.cur, amb), at: raw.at } : null;
}
