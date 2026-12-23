import { useEffect, useRef } from 'react';
import { usePhoneGps } from '../lib/phoneGps';
import { bearing, distM, ensureRoadData, roadState, setRoadLive, useRoadData } from '../lib/roadInfo';
import { currentPriority, phraseFor, setLastSpoken, speakMessage, useVoiceSettings } from '../lib/voice';

// Guidage route (GPS du téléphone + OpenStreetMap, lib/roadInfo.js), sur toutes les pages :
//   - limitation de vitesse de la route suivie (affichée ; annoncée quand elle change, si elle est
//     connue d'OpenStreetMap et non estimée) ;
//   - dépassement : « Vitesse excessive : limitée à 50. Ralentissez. », répété toutes les 15 s tant
//     que la voiture reste au-dessus ; vitesse minimale de la route (minspeed) : « accélérez » ;
//   - dangers devant : radar, stop, passage à niveau, ralentisseur, virage dangereux, école…
// Vitesse : celle du boîtier (compteur de la voiture) si sa trame est récente, sinon celle du GPS.
// Messages de priorité 2 : jamais coupés par un conseil éco (voice.js).

const LIMIT_FRAMES = 2;            // même limitation sur 2 positions de suite (croisements)
export const OVER_TOL = { tag: 5, zone: 5, est: 10 };   // marge avant « vitesse excessive » (km/h)
const OVER_FRAMES = 2;
const OVER_REPEAT_MS = 15000;
const SLOW_FRAMES = 3;
const SLOW_REPEAT_MS = 30000;
const VOICED = new Set(['camera', 'stop', 'rail', 'bump', 'hazard']);
const HAZARD_FORGET_MS = 10 * 60 * 1000;

export function newRoadState() {
  return {
    lastFixTs: 0, prevFix: null, heading: null, gpsSpeed: null,
    candKey: '', candN: 0, stableKey: '', stable: null, stableSrc: '', limitPending: false,
    overN: 0, overSaidAt: 0, overLimit: 0, slowN: 0, slowSaidAt: 0, said: {}
  };
}

// Cap et vitesse GPS : ceux du téléphone, sinon calculés entre deux positions assez éloignées
export function trackFix(r, fix) {
  if (fix.ts === r.lastFixTs) return false;
  r.lastFixTs = fix.ts;
  const p = r.prevFix;
  if (p) {
    const d = distM(p.lat, p.lon, fix.lat, fix.lon);
    const dt = (fix.ts - p.ts) / 1000;
    if (d >= 12 && dt > 0) {
      r.heading = bearing(p.lat, p.lon, fix.lat, fix.lon);
      if (fix.speed === null || fix.speed === undefined) r.gpsSpeed = Math.round((d / dt) * 3.6);
      r.prevFix = fix;
    } else if (dt > 10) {
      if (fix.speed === null || fix.speed === undefined) r.gpsSpeed = 0;
      r.prevFix = fix;
    }
  } else {
    r.prevFix = fix;
  }
  if (fix.speed !== null && fix.speed !== undefined) r.gpsSpeed = fix.speed;
  if (fix.heading !== null && fix.heading !== undefined && (r.gpsSpeed ?? 0) >= 5) r.heading = fix.heading;
  return true;
}

export function speedNow(live, r, now) {
  const ts = Number(live?.ts) || 0;
  const v = Number(live?.speed);
  if (live && live.source !== 'simulator' && ts && Math.abs(now - ts) < 6000 && Number.isFinite(v)) {
    return { speed: v, src: 'box' };
  }
  return { speed: r.gpsSpeed ?? 0, src: r.gpsSpeed === null ? '' : 'gps' };
}

// Limitation retenue : la même sur 2 positions ; à l'arrêt on garde la précédente
export function limitStep(r, rs, speed) {
  if (!rs || (speed < 5 && r.stableKey)) return;
  const key = rs.limit ? `${rs.limit}:${rs.limitSrc}` : '';
  if (key === r.candKey) r.candN += 1;
  else { r.candKey = key; r.candN = 1; }
  if (r.candN >= LIMIT_FRAMES && key !== r.stableKey) {
    r.stableKey = key;
    r.stable = rs.limit || null;
    r.stableSrc = rs.limit ? rs.limitSrc : '';
    r.limitPending = Boolean(rs.limit) && rs.limitSrc !== 'est';
    r.overN = 0;
  }
}

const round50 = (d) => (d < 50 ? 0 : Math.round(d / 50) * 50);
const announceAt = (kind, speed) => (kind === 'camera' ? (speed > 70 ? 500 : 300) : (speed > 60 ? 250 : 150));

// Message à dire maintenant (ou null). Ordre : dépassement, radar, nouvelle limitation, autres
// dangers, vitesse trop basse. Marque le message comme dit.
export function roadAdvice(r, rs, speed, settings, now) {
  if (!rs) return null;
  const limit = r.stable;

  // Dépassement de la limitation
  if (settings.roadLimit && limit && speed > limit + (OVER_TOL[r.stableSrc] ?? 5)) {
    r.overN += 1;
    if (r.overN >= OVER_FRAMES && (now - r.overSaidAt > OVER_REPEAT_MS || r.overLimit !== limit)) {
      r.overSaidAt = now;
      r.overLimit = limit;
      r.limitPending = false;
      return { kind: 'over', limit };
    }
  } else {
    r.overN = 0;
  }

  // Dangers devant (radar d'abord), une fois chacun
  for (const k of Object.keys(r.said)) if (now - r.said[k] > HAZARD_FORGET_MS) delete r.said[k];
  let hazard = null;
  if (settings.roadHazards && speed >= 15) {
    const near = rs.hazards.filter((h) => VOICED.has(h.kind) && !r.said[h.id] && h.dist <= announceAt(h.kind, speed));
    hazard = near.find((h) => h.kind === 'camera') || near[0] || null;
  }
  if (hazard && hazard.kind === 'camera') {
    r.said[hazard.id] = now;
    return { kind: 'hazard', hazard: 'camera', dist: round50(hazard.dist), limit: hazard.limit };
  }

  // Nouvelle limitation (connue d'OpenStreetMap), voiture en mouvement
  if (settings.roadLimit && r.limitPending && limit && speed >= 10) {
    r.limitPending = false;
    return { kind: 'limit', limit };
  }

  if (hazard) {
    r.said[hazard.id] = now;
    return { kind: 'hazard', hazard: hazard.kind, sub: hazard.sub, dist: round50(hazard.dist) };
  }

  // Vitesse minimale de la route (autoroute…)
  if (settings.roadLimit && rs.minspeed && speed > 20 && speed < rs.minspeed - 5) {
    r.slowN += 1;
    if (r.slowN >= SLOW_FRAMES && now - r.slowSaidAt > SLOW_REPEAT_MS) {
      r.slowSaidAt = now;
      return { kind: 'slow', minspeed: rs.minspeed };
    }
  } else {
    r.slowN = 0;
  }
  return null;
}

export function useRoadGuide(liveData) {
  const gps = usePhoneGps();
  const [settings] = useVoiceSettings();
  const road = useRoadData();
  const st = useRef(newRoadState());
  const liveRef = useRef(liveData);
  liveRef.current = liveData;

  useEffect(() => {
    const fix = gps.fix;
    if (!gps.on || !fix) {
      setRoadLive(null);
      return;
    }
    const r = st.current;
    const now = Date.now();
    const isNew = trackFix(r, fix);
    const { speed, src } = speedNow(liveRef.current, r, now);
    ensureRoadData(fix.lat, fix.lon, speed, r.heading);
    const rs = roadState(road.data, fix, r.heading);
    if (isNew) limitStep(r, rs, speed);
    const tol = OVER_TOL[r.stableSrc] ?? 5;
    setRoadLive({
      fix, speed, speedSrc: src, heading: r.heading, rs,
      limit: r.stable, limitSrc: r.stableSrc,
      level: r.stable ? (speed > r.stable + tol ? 'over' : speed > r.stable ? 'near' : 'ok') : '',
      loading: road.loading, error: road.error, hasData: Boolean(road.data)
    });
    if (!isNew || !settings.on || currentPriority() >= 2) return;
    const a = roadAdvice(r, rs, speed, settings, now);
    if (!a) return;
    const msg = phraseFor(a);
    if (speakMessage(msg, settings, 2)) setLastSpoken(msg);
  }, [gps.fix, gps.on, road.version, settings]);
}
