import { useEffect, useState } from 'react';
import { API_BASE } from '../api';

// Météo à la position de la voiture (GPS du téléphone) : pluie, neige, orage, brouillard, vent,
// risque de verglas. Source : Open-Meteo (gratuit, sans clé). Position envoyée arrondie à 0,01°
// (≈ 1 km). La voiture ne donne ni son capteur de pluie ni ses essuie-glaces par l'OBD standard ;
// sa température extérieure (PID 46, amb_temp), quand elle est lue, sert au risque de verglas.
//
// Pluie en Tunisie : aucun radar public ne couvre le pays (le réseau radar européen s'arrête au
// large de Bizerte). La pluie vient donc de 4 modèles météo comparés tous les quarts d'heure :
// ICON-2I (Italie, maille 2 km, couvre la Tunisie jusqu'à Tozeur), ICON-EU (Allemagne), ARPEGE
// Europe (Météo-France) et ECMWF IFS. Pluie annoncée quand les modèles s'accordent (au moins la
// moitié du poids, ICON-2I compte double) ; « pluie possible » quand un seul la voit. Le conducteur
// peut dire « Il pleut » / « Il ne pleut pas » : sa réponse prime 45 min.
// Premières pluies après 7 jours secs : chaussée très glissante (recommandation de l'ONSR).
// Pas de limitation « temps de pluie » en Tunisie (le Code de la route tunisien n'en fixe pas) :
// conseils seulement ; la règle française (130 → 110…) s'applique en France.
//
// Deux sources pour le même état : le téléphone qui envoie sa position lit la météo lui-même ; les
// autres écrans (PC de l'atelier) reçoivent celle que le serveur lit à la position du téléphone
// (weather_now.js : GET /api/weather et message WebSocket « weather », sans coordonnées), avec la
// réponse du conducteur.

const API = 'https://api.open-meteo.com/v1/forecast';
const REFRESH_MS = 10 * 60 * 1000;     // nouvelle lecture toutes les 10 min…
const MOVE_M = 5000;                   // …ou après 5 km
const RETRY_MS = 2 * 60 * 1000;
export const REPORT_MS = 45 * 60 * 1000;

// [nom Open-Meteo, clé courte, libellé, poids]
export const MODELS = [
  ['italia_meteo_arpae_icon_2i', 'i2', 'ICON-2I', 2],
  ['icon_eu', 'ie', 'ICON-EU', 1.5],
  ['meteofrance_arpege_europe', 'ar', 'ARPEGE', 1],
  ['ecmwf_ifs', 'ec', 'ECMWF', 1]
];
const CUR_FIELDS = 'precipitation,rain,showers,snowfall,weather_code,temperature_2m,wind_gusts_10m,visibility,is_day';
// Les mêmes requêtes dans obd-backend/weather_now.js
export function weatherQueries(lat, lon) {
  const base = { latitude: lat.toFixed(2), longitude: lon.toFixed(2), timezone: 'auto' };
  return {
    cur: new URLSearchParams({ ...base, current: CUR_FIELDS, daily: 'precipitation_sum', past_days: '7', forecast_days: '1' }),
    models: new URLSearchParams({
      ...base, minutely_15: 'precipitation,weather_code', past_minutely_15: '1', forecast_minutely_15: '4',
      models: MODELS.map((m) => m[0]).join(',')
    })
  };
}

// Réponse « minutely_15 » multi-modèles → { time: [...], models: { i2: { p: [...], c: [...] }, … } }
export function compactModels(m) {
  if (!m || !Array.isArray(m.time)) return null;
  const models = {};
  for (const [name, key] of MODELS) {
    const p = m[`precipitation_${name}`];
    if (Array.isArray(p) && p.some((x) => x !== null)) models[key] = { p, c: m[`weather_code_${name}`] || [] };
  }
  return Object.keys(models).length ? { time: m.time, models } : null;
}

// Pluie des 7 jours précédents (mm) ; null si inconnue
export function pastWeekRain(daily) {
  const a = daily?.precipitation_sum;
  if (!Array.isArray(a) || a.length < 2) return null;
  const past = a.slice(0, -1).filter((x) => Number.isFinite(Number(x)) && x !== null);
  return past.length ? Math.round(past.reduce((s, x) => s + Number(x), 0) * 10) / 10 : null;
}

// ─── Lecture des conditions (pure, testée) ──────────────────────────────────────
// Bruine modérée et plus, pluie, averses, orage (la bruine faible des modèles globaux ne compte pas)
const rainCode = (c) => (c >= 53 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
const wetStep = (p, c) => (Number(p) || 0) >= 0.1 || rainCode(Number(c));

// Accord des modèles sur la pluie. Chaque pas de 15 min donne la pluie du quart d'heure écoulé :
// « maintenant » = le dernier quart d'heure (heure du bloc current) ou celui en cours ; « bientôt »
// = les deux suivants. { share (0–1, pondéré), n, nWet, mmh, soonMin, names } ou null
export function rainConsensus(m15, curTime = '') {
  if (!m15 || !Array.isArray(m15.time) || !m15.models) return null;
  let s = curTime ? m15.time.indexOf(curTime) : -1;
  if (s < 0) s = Math.min(1, m15.time.length - 1);
  const evalSteps = (steps) => {
    let tot = 0; let wet = 0; let rate = 0; let n = 0; let nWet = 0;
    const names = [];
    for (const [, key, label, weight] of MODELS) {
      const m = m15.models[key];
      if (!m) continue;
      const vals = steps.filter((k) => k >= 0 && k < m15.time.length && m.p?.[k] !== null && m.p?.[k] !== undefined && Number.isFinite(Number(m.p[k])));
      if (!vals.length) continue;
      n += 1;
      tot += weight;
      if (vals.some((k) => wetStep(m.p[k], m.c?.[k]))) {
        wet += weight;
        nWet += 1;
        names.push(label);
        rate += weight * Math.max(...vals.map((k) => Number(m.p[k]))) * 4;
      }
    }
    return n ? { share: Math.round((wet / tot) * 100) / 100, n, nWet, mmh: wet ? Math.round((rate / wet) * 10) / 10 : 0, names } : null;
  };
  const now = evalSteps([s, s + 1]);
  if (!now) return null;
  let soonMin = null;
  if (now.share < 0.5) {
    for (let k = s + 2; k <= s + 3; k++) {
      const e = evalSteps([k]);
      if (e && e.share >= 0.5) { soonMin = (k - s) * 15; break; }
    }
  }
  return { ...now, soonMin };
}

const intensity = (mmh, code) => {
  if (code === 65 || code === 82 || code === 67 || mmh >= 7.6) return 'heavy';
  if (code === 63 || code === 81 || mmh >= 2.5) return 'moderate';
  return 'light';
};

// cur : bloc « current » d'Open-Meteo ; ambient : température extérieure lue par la voiture (°C) ;
// extra : { m15 (compactModels), dry7 (pastWeekRain), report ({ v: 'rain' | 'dry', at }), now }
export function classifyWeather(cur, ambient = null, extra = {}) {
  if (!cur) return null;
  const now = extra.now || Date.now();
  const code = Number(cur.weather_code);
  const perHour = (Number(cur.precipitation) || 0) * (3600 / (Number(cur.interval) || 900));
  const snowCm = Number(cur.snowfall) || 0;
  const temp = Number.isFinite(Number(ambient)) && ambient !== null ? Number(ambient) : Number(cur.temperature_2m);
  const gust = Number(cur.wind_gusts_10m) || 0;
  const vis = Number.isFinite(Number(cur.visibility)) ? Number(cur.visibility) : null;
  const cons = rainConsensus(extra.m15, cur.time);
  const useModels = Boolean(cons && cons.n >= 2);

  let storm = code >= 95 && (!useModels || cons.share >= 0.2);
  let snow = (code >= 71 && code <= 77) || code === 85 || code === 86 || snowCm > 0;
  const freezingRain = [56, 57, 66, 67].includes(code);
  const curRainCode = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
  let rain = 'none';
  let mmh = perHour;
  let possible = false;
  let rainSrc = 'meteo';
  if (useModels) {
    rainSrc = 'models';
    if (cons.share >= 0.5) {
      mmh = Math.max(cons.mmh, 0.2);
      rain = intensity(mmh, code);
    } else {
      mmh = 0;
      possible = cons.share >= 0.2 || (curRainCode && perHour >= 0.2);
    }
  } else if (curRainCode || perHour >= 0.2) {
    rain = intensity(perHour, code);
  }
  if (snow && rain !== 'none' && !curRainCode) rain = 'none';   // précipitation de neige seulement

  // Réponse du conducteur (« Il pleut » / « Il ne pleut pas ») : prime 45 min
  const rep = extra.report && extra.report.v && now - (Number(extra.report.at) || 0) < REPORT_MS ? extra.report.v : '';
  if (rep === 'rain') {
    rainSrc = 'driver';
    possible = false;
    if (rain === 'none') { rain = 'light'; mmh = 0; }
  } else if (rep === 'dry') {
    rainSrc = 'driver';
    rain = 'none';
    possible = false;
    snow = false;
    storm = false;
    mmh = 0;
  }

  const fog = code === 45 || code === 48 || (vis !== null && vis < 1000);
  const wet = rain !== 'none' || snow || (freezingRain && rep !== 'dry');
  const ice = (freezingRain && rep !== 'dry') || code === 48 || (Number.isFinite(temp) && temp <= 3 && wet);
  const windy = gust >= 60;
  const firstRain = rain !== 'none' && extra.dry7 !== null && extra.dry7 !== undefined && Number(extra.dry7) < 2;
  const soonMin = rain === 'none' && !snow && cons?.soonMin ? cons.soonMin : null;

  const label = ice ? 'Risque de verglas' : storm ? 'Orage' : snow ? 'Neige'
    : rain === 'heavy' ? 'Forte pluie' : rain === 'moderate' ? 'Pluie' : rain === 'light' ? (rep === 'rain' ? 'Pluie' : 'Pluie faible')
    : fog ? 'Brouillard' : windy ? 'Vent fort' : possible ? 'Pluie possible'
    : code <= 1 ? 'Temps sec, dégagé' : code <= 3 ? 'Temps sec, nuageux' : 'Temps sec';
  const icon = ice ? '🧊' : storm ? '⛈️' : snow ? '🌨️' : rain !== 'none' ? '🌧️' : fog ? '🌫️' : windy ? '💨' : possible ? '🌦️'
    : code <= 1 ? (cur.is_day === 0 ? '🌙' : '☀️') : '☁️';
  return {
    code, rain, snow, storm, fog, ice, windy, wet, possible, firstRain, soonMin,
    rainSrc, report: rep, share: cons ? cons.share : null, nModels: cons ? cons.n : 0, nWet: cons ? cons.nWet : 0,
    wetModels: cons ? cons.names : [],
    mmh: Math.round(mmh * 10) / 10,
    temp: Number.isFinite(temp) ? Math.round(temp) : null,
    tempSrc: Number.isFinite(Number(ambient)) && ambient !== null ? 'car' : 'meteo',
    gust: Math.round(gust),
    visibility: vis,
    isDay: cur.is_day !== 0,
    label, icon,
    level: ice || storm || snow || rain === 'heavy' ? 'danger' : wet || fog || windy || possible ? 'warn' : 'ok'
  };
}

// Conseils pour ces conditions, du plus grave au moins grave ; [] si temps sec et calme
export function weatherAdviceKinds(w) {
  if (!w) return [];
  const out = [];
  if (w.ice) out.push('ice');
  if (w.storm) out.push('storm');
  if (w.snow) out.push('snow');
  if (w.rain === 'heavy') out.push('rain_heavy');
  if (w.firstRain) out.push('first_rain');
  if (w.fog) out.push('fog');
  if ((w.rain === 'light' || w.rain === 'moderate') && !w.firstRain) out.push('rain');
  if (w.windy) out.push('wind');
  if (w.soonMin) out.push('rain_soon');
  return out;
}

// Limitation par temps de pluie : en France, 130 → 110, 110 → 100, 90 → 80 (Code de la route).
// Tunisie et ailleurs : pas de règle chiffrée, la limitation reste celle de la route.
export function wetLimit(limit, country, wet) {
  if (!wet || !limit || country !== 'fr') return limit;
  if (limit >= 130) return 110;
  if (limit >= 110) return 100;
  if (limit >= 90) return 80;
  return limit;
}

// ─── Réponse du conducteur ─────────────────────────────────────────────────────
const REPORT_KEY = 'rainReport';
let report = null;   // { v: 'rain' | 'dry', at }
try {
  const r = JSON.parse(localStorage.getItem(REPORT_KEY) || 'null');
  if (r && (r.v === 'rain' || r.v === 'dry') && Date.now() - r.at < REPORT_MS) report = r;
} catch { /* stockage indisponible */ }
const reportListeners = new Set();

export const getRainReport = () => (report && Date.now() - report.at < REPORT_MS ? report : null);
export function setRainReport(v) {
  report = v === 'rain' || v === 'dry' ? { v, at: Date.now() } : null;
  try {
    if (report) localStorage.setItem(REPORT_KEY, JSON.stringify(report));
    else localStorage.removeItem(REPORT_KEY);
  } catch { /* navigation privée */ }
  reportListeners.forEach((f) => f(report));
  setWx({});   // nouvelle lecture des conditions partout
}
export function useRainReport() {
  const [r, setR] = useState(getRainReport);
  useEffect(() => {
    reportListeners.add(setR);
    setR(getRainReport());
    const t = setInterval(() => setR(getRainReport()), 60000);   // fin des 45 min
    return () => { reportListeners.delete(setR); clearInterval(t); };
  }, []);
  return r;
}
// Joint à chaque position envoyée (phoneGps.js) : les autres écrans voient la réponse du conducteur
export function reportForServer() {
  const r = getRainReport();
  return r ? { v: r.v, age: Math.round((Date.now() - r.at) / 1000) } : null;
}

// ─── Lecture Open-Meteo, partagée (guidage vocal, carte, jumeau) ─────────────────
let wx = { cur: null, m15: null, dry7: null, report: null, at: 0, pos: null, local: false, loading: false, error: '', failAt: 0, version: 0 };
const listeners = new Set();
function setWx(patch) { wx = { ...wx, ...patch, version: wx.version + 1 }; listeners.forEach((f) => f(wx)); }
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

// Conditions à partir d'une lecture (locale ou du serveur). Téléphone qui lit sa météo lui-même :
// sa propre réponse seulement (l'écho du serveur ne doit pas annuler une annulation) ; autres
// écrans : la réponse du conducteur reçue du serveur
export function weatherFrom(raw, ambient = null) {
  if (!raw?.cur) return null;
  const rep = raw.local ? getRainReport() : (getRainReport() || raw.report || null);
  return { ...classifyWeather(raw.cur, ambient, { m15: raw.m15, dry7: raw.dry7, report: rep }), at: raw.at };
}

const distM = (a, b) => {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  const y = (b[0] - a[0]) * k;
  return Math.hypot(x, y) * 6371000;
};

async function getJson(q) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(`${API}?${q}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`météo indisponible (HTTP ${res.status})`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export async function ensureWeather(lat, lon) {
  const now = Date.now();
  if (wx.loading || now - wx.failAt < RETRY_MS) return;
  if (wx.cur && wx.pos && now - wx.at < REFRESH_MS && distM(wx.pos, [lat, lon]) < MOVE_M) return;
  setWx({ loading: true });
  try {
    const q = weatherQueries(lat, lon);
    const [a, b] = await Promise.allSettled([getJson(q.cur), getJson(q.models)]);
    if (a.status !== 'fulfilled' || !a.value.current) throw (a.reason || new Error('météo incomplète'));
    setWx({
      cur: a.value.current,
      dry7: pastWeekRain(a.value.daily),
      m15: b.status === 'fulfilled' ? compactModels(b.value.minutely_15) : null,
      report: null, at: Date.now(), pos: [lat, lon], local: true, loading: false, error: ''
    });
  } catch (e) {
    setWx({ loading: false, error: e.name === 'AbortError' ? 'météo trop lente' : (e.message || 'météo injoignable'), failAt: Date.now() });
  }
}

// Météo lue par le serveur (position du téléphone dans la voiture) : prise si ce téléphone-ci ne
// lit pas la météo lui-même ; null (plus de position depuis 30 min) efface une météo venue du serveur
export function setServerWeather(w) {
  if (wx.local && Date.now() - wx.at < REFRESH_MS * 1.5) return;
  if (!w || !w.cur) {
    if (wx.cur && !wx.local) setWx({ cur: null, m15: null, dry7: null, report: null, at: 0 });
    return;
  }
  const rep = w.report && (w.report.v === 'rain' || w.report.v === 'dry') ? w.report : null;
  if (wx.cur && !wx.local && w.at === wx.at && (rep?.v || '') === (wx.report?.v || '')) return;
  setWx({ cur: w.cur, m15: w.m15 || null, dry7: w.dry7 ?? null, report: rep, at: w.at, pos: null, local: false, error: '' });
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
  useRainReport();
  const fresh = liveData && liveData.source !== 'simulator' && Math.abs(Date.now() - (Number(liveData.ts) || 0)) < 60000;
  const amb = fresh && Number.isFinite(Number(liveData.amb_temp)) && liveData.amb_temp !== null ? Number(liveData.amb_temp) : null;
  return weatherFrom(raw, amb);
}
