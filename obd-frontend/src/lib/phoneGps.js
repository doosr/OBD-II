import { useEffect, useState } from 'react';
import { API_BASE } from '../api';
import { getRoadLive, roadSummary } from './roadInfo';
import { reportForServer } from './weather';

// Position GPS du téléphone du conducteur (navigator.geolocation), envoyée au serveur toutes les
// 2 s (POST /api/gps, gps_track.js) pour la page « Carte & trajets ». Le téléphone est déjà dans la
// voiture (partage de connexion, guidage vocal) : pas de module GPS à ajouter au boîtier.
// Le navigateur ne donne la position que si le site est ouvert à l'écran (HTTPS, autorisation
// « Autoriser la position » acceptée). Le choix (envoi actif ou non) reste sur cet appareil.

const KEY = 'phoneGps';
const SEND_EVERY_MS = 2000;
const TRACK_MAX = 3000;   // trace gardée sur ce téléphone (carte sans mot de passe atelier)

// Trace locale : un point tous les 10 m (ou 20 s), précision ≤ 100 m. Point : [t (s), lat, lon, km/h]
function addToTrack(track, fix) {
  if (fix.acc !== null && fix.acc > 100) return track;
  const last = track[track.length - 1];
  const t = Math.round(fix.ts / 1000);
  let speed = fix.speed;
  if (last) {
    const dLat = (fix.lat - last[1]) * 110540;
    const dLon = (fix.lon - last[2]) * 111320 * Math.cos(fix.lat * Math.PI / 180);
    const d = Math.hypot(dLat, dLon);
    if (d < 10 && t - last[0] < 20) return track;
    // Téléphone qui ne donne pas la vitesse : calculée entre les deux points
    if ((speed === null || speed === undefined) && t > last[0]) speed = Math.round((d / (t - last[0])) * 3.6);
  }
  const next = [...track, [t, fix.lat, fix.lon, speed ?? null]];
  return next.length > TRACK_MAX ? next.slice(next.length - TRACK_MAX) : next;
}

// status : off | asking (autorisation demandée) | active | denied | unavailable (pas de GPS / pas
// de signal) | insecure (page sans HTTPS) | unsupported (navigateur sans géolocalisation)
const initial = () => {
  let on = false;
  try { on = JSON.parse(localStorage.getItem(KEY) || '{}').on === true; } catch { /* illisible */ }
  return { on, status: on ? 'asking' : 'off', fix: null, sent: 0, lastSentAt: 0, sendError: '', trip: '', track: [] };
};

let state = null;
const listeners = new Set();
const get = () => { if (!state) state = initial(); return state; };
function set(patch) {
  state = { ...get(), ...patch };
  listeners.forEach((f) => f(state));
}

export const gpsSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;
export const gpsSecure = () => typeof window === 'undefined' || window.isSecureContext !== false;

export function setPhoneGpsOn(on) {
  try { localStorage.setItem(KEY, JSON.stringify({ on })); } catch { /* navigation privée */ }
  set({ on, status: on ? 'asking' : 'off', sendError: '', ...(on ? {} : { fix: null }) });
}

export function usePhoneGps() {
  const [s, setS] = useState(get);
  useEffect(() => {
    listeners.add(setS);
    setS(get());
    return () => { listeners.delete(setS); };
  }, []);
  return s;
}

async function send(fix) {
  try {
    const res = await fetch(`${API_BASE}/api/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Limitation et panneaux devant (calculés ici) : le jumeau du PC les affiche aussi
      body: JSON.stringify({ ...fix, road: roadSummary(getRoadLive()), wxReport: reportForServer() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error(data.error || `Erreur HTTP ${res.status}`);
    set({ sent: get().sent + 1, lastSentAt: Date.now(), sendError: '', trip: data.trip || '' });
  } catch (e) {
    set({ sendError: e.message || 'Envoi impossible' });
  }
}

// Monté une fois dans App : suit la position tant que l'envoi est actif, sur toutes les pages
export function usePhoneGpsSender() {
  const { on } = usePhoneGps();

  useEffect(() => {
    if (!on) return undefined;
    if (!gpsSupported()) { set({ status: 'unsupported' }); return undefined; }
    if (!gpsSecure()) { set({ status: 'insecure' }); return undefined; }

    let lastSend = 0;
    let pending = null;
    let timer = null;
    const flush = () => {
      timer = null;
      if (!pending) return;
      lastSend = Date.now();
      const f = pending;
      pending = null;
      send(f);
    };
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        const fix = {
          lat: c.latitude,
          lon: c.longitude,
          acc: Number.isFinite(c.accuracy) ? Math.round(c.accuracy) : null,
          speed: Number.isFinite(c.speed) && c.speed !== null ? Math.round(c.speed * 3.6 * 10) / 10 : null,
          heading: Number.isFinite(c.heading) && c.heading !== null ? Math.round(c.heading) : null,
          ts: pos.timestamp || Date.now()
        };
        set({ status: 'active', fix, track: addToTrack(get().track, fix) });
        // Au plus une position toutes les 2 s : la plus récente part à l'échéance
        pending = fix;
        const wait = SEND_EVERY_MS - (Date.now() - lastSend);
        if (wait <= 0) flush();
        else if (!timer) timer = setTimeout(flush, wait);
      },
      (err) => {
        if (err.code === 1) set({ status: 'denied' });
        else if (get().status !== 'active') set({ status: 'unavailable' });   // pas encore de signal : on continue d'attendre
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 }
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      if (timer) clearTimeout(timer);
    };
  }, [on]);

  // Écran gardé allumé pendant l'envoi : écran éteint, le navigateur ne donne plus la position
  useEffect(() => {
    if (!on || typeof navigator === 'undefined' || !navigator.wakeLock) return undefined;
    let lock = null;
    let alive = true;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (alive) lock = l; else l.release().catch(() => {});
      } catch { /* refusé (économie de batterie…) */ }
    };
    take();
    const onVisible = () => { if (document.visibilityState === 'visible') take(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, [on]);
}

export const GPS_STATUS_TEXT = {
  off: 'Envoi de la position coupé',
  asking: 'En attente de l’autorisation « Position » du navigateur…',
  active: 'Position envoyée',
  denied: 'Position refusée : autorisez « Position » pour ce site dans les réglages du navigateur',
  unavailable: 'Pas encore de signal GPS (à l’intérieur ?) : le téléphone continue de chercher',
  insecure: 'Le navigateur ne donne la position que sur une page HTTPS',
  unsupported: 'Ce navigateur ne donne pas la position'
};
