import { useEffect, useRef, useState } from 'react';
import { API_BASE, apiFetch, getAdminToken } from '../api';
import { usePhoneGps } from './phoneGps';

// Trace du trajet en cours (ou du dernier trajet) pour les écrans autres que la carte, comme le
// jumeau numérique : celle de ce téléphone s'il envoie sa position, sinon celle gardée par le serveur
// (GET /api/gps/live, mot de passe atelier : la position d'une voiture est une donnée personnelle).
// Serveur relu toutes les 5 s, seulement les nouveaux points.
const POLL_MS = 5000;
const LIVE_MAX_AGE_S = 600;    // dernière position de moins de 10 min : trajet en cours

export function useTripTrack() {
  const gps = usePhoneGps();
  const sending = Boolean(gps.on && gps.status === 'active' && gps.fix);
  const [auth, setAuth] = useState(getAdminToken() ? 'checking' : 'need');
  const [srv, setSrv] = useState({ id: '', points: [], ageS: null, km: 0 });
  const ref = useRef(srv);
  ref.current = srv;
  const [unlocked, setUnlocked] = useState(0);

  useEffect(() => {
    if (sending) return undefined;
    if (!getAdminToken()) { setAuth('need'); return undefined; }
    let alive = true;
    const tick = async () => {
      const cur = ref.current;
      const since = cur.points.length ? cur.points[cur.points.length - 1][0] : 0;
      try {
        const res = await fetch(`${API_BASE}/api/gps/live?since=${since}`, { headers: { 'x-admin-token': getAdminToken() } });
        if (!alive) return;
        if (res.status === 401 || res.status === 503) { setAuth('need'); return; }
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        setAuth('ok');
        const id = data.trip?.id || '';
        const pts = data.newPoints || [];
        const km = data.trip?.distanceKm ?? 0;
        if (id !== cur.id) setSrv({ id, points: pts, ageS: data.ageS, km });
        else if (pts.length || data.ageS !== cur.ageS) setSrv({ id, points: pts.length ? [...cur.points, ...pts] : cur.points, ageS: data.ageS, km });
      } catch { /* serveur injoignable : prochain essai */ }
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, [sending, unlocked]);

  // Bouton « Mot de passe atelier » : demandé par apiFetch, puis lecture de la trace
  async function unlock() {
    try {
      await apiFetch('/api/gps/live?since=0');
      setUnlocked((n) => n + 1);
    } catch { /* annulé ou refusé */ }
  }

  if (sending) return { track: gps.track, live: true, source: 'phone', auth: 'ok', ageS: 0, km: null, unlock };
  return {
    track: srv.points,
    live: srv.ageS !== null && srv.ageS <= LIVE_MAX_AGE_S,
    source: 'server',
    auth,
    ageS: srv.ageS,
    km: srv.km,
    unlock
  };
}
