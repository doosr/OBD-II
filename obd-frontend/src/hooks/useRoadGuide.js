import { useEffect, useRef } from 'react';
import { usePhoneGps } from '../lib/phoneGps';
import { OVER_TOL, bearing, carSpeed, distM, ensureRoadData, roadState, setRoadLive, speedLevel, useRoadData } from '../lib/roadInfo';
import { currentPriority, phraseFor, setLastSpoken, speakMessage, useVoiceSettings } from '../lib/voice';
import { ensureWeather, getWeatherRaw, useWeatherRaw, weatherAdviceKinds, weatherFrom, wetLimit } from '../lib/weather';

// Guidage route (GPS du téléphone + OpenStreetMap, lib/roadInfo.js), sur toutes les pages :
//   - limitation de vitesse de la route suivie (affichée ; annoncée quand elle change, si elle est
//     connue d'OpenStreetMap et non estimée) ;
//   - dépassement : « Vitesse excessive : limitée à 50. Ralentissez. », répété toutes les 15 s tant
//     que la voiture reste au-dessus ; vitesse minimale de la route (minspeed) : « accélérez » ;
//   - dangers devant, mesurés le long de la route suivie : radar, stop, passage à niveau (sans
//     barrière en priorité), ralentisseur, péage, giratoire (hors agglomération), école (aux heures
//     d'école), virage serré calculé d'après la forme de la route (si la voiture va trop vite pour
//     lui), dangers signalés (virage, animaux, chutes de pierres…) ;
//   - météo à la position (lib/weather.js) : pluie, forte pluie, orage, neige, brouillard, verglas,
//     vent fort, premières pluies, pluie attendue dans la demi-heure, dit quand la condition apparaît
//     (au plus toutes les 30 min chacune) ; sous la pluie
//     la limitation suit la règle française (130 → 110, 110 → 100, 90 → 80) ; ailleurs, forte pluie
//     au-delà de 90 km/h : « Chaussée mouillée : réduisez votre vitesse ».
// Vitesse comparée aux panneaux (dépassement, chaussée mouillée, vitesse minimale) : la vitesse
// actuelle de la voiture, lue par le boîtier (compteur, OBD), jamais la vitesse GPS. Sans boîtier
// connecté : pas d'alerte de vitesse. Le GPS sert seulement à savoir si la voiture roule (annonce
// des panneaux et dangers devant, distance d'annonce).
// Messages de priorité 2 : jamais coupés par un conseil éco (voice.js).

const LIMIT_FRAMES = 2;            // même limitation sur 2 positions de suite (croisements)
export { OVER_TOL };
const OVER_FRAMES = 2;
const OVER_REPEAT_MS = 15000;
const SLOW_FRAMES = 3;
const SLOW_REPEAT_MS = 30000;
const VOICED = new Set(['camera', 'stop', 'rail', 'bump', 'hazard', 'toll', 'roundabout', 'school', 'curve']);
const HAZARD_FORGET_MS = 10 * 60 * 1000;
// Pause entre deux annonces du même type (centre de Tunis : passages du métro léger, ralentisseurs
// en série, écoles voisines) ; radar, stop, péage et virages : toujours annoncés
const KIND_PAUSE_MS = { rail: 60000, bump: 45000, school: 180000, roundabout: 30000, hazard: 45000 };
const WEATHER_REPEAT_MS = 30 * 60 * 1000;
const WEATHER_MAX_AGE_MS = 30 * 60 * 1000;
const WET_SPEED_KMH = 90;
const WET_REPEAT_MS = 3 * 60 * 1000;

export function newRoadState() {
  return {
    lastFixTs: 0, lastRx: 0, prevFix: null, heading: null, gpsSpeed: null,
    candKey: '', candN: 0, stableKey: '', stable: null, stableSrc: '', limitPending: false,
    overN: 0, overSaidAt: 0, overLimit: 0, slowN: 0, slowSaidAt: 0, said: {}, kindSaid: {},
    effKey: '', effLimit: null, wxSaid: {}, wetSaidAt: 0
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

// car : vitesse actuelle de la voiture (boîtier), ou null ; move : car, sinon GPS (voiture qui roule ?)
export function speedNow(live, r, now) {
  const car = carSpeed(live, now);
  return { car, move: car ?? r.gpsSpeed ?? 0 };
}
const speeds = (sp) => (typeof sp === 'object' && sp ? sp : { car: sp, move: sp });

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
const announceAt = (kind, speed) => (kind === 'camera' || kind === 'toll' ? (speed > 70 ? 500 : 300) : (speed > 60 ? 250 : 150));

// Écoles (zone autour d'un établissement, sans panneau) : du lundi au samedi, 7 h – 18 h 30
export function schoolHours(d = new Date()) {
  const m = d.getHours() * 60 + d.getMinutes();
  return d.getDay() !== 0 && m >= 7 * 60 && m <= 18 * 60 + 30;
}

// Ce danger mérite-t-il d'être dit maintenant ? (évite de parler à chaque giratoire en ville,
// devant chaque école un dimanche, ou pour un virage pris à vitesse adaptée)
export function worthSaying(h, rs, car, move, now) {
  const v = car ?? move;
  switch (h.kind) {
    case 'roundabout': return !rs.urban && move >= 40;
    case 'school': return move >= 25 && (h.sub === 'sign' || schoolHours(new Date(now)));
    case 'curve': return v >= (h.safe || 0) + 10;
    default: return true;
  }
}

// Limitation à respecter maintenant : celle de la route, abaissée sous la pluie là où la règle est connue
export function effectiveLimit(r, country, w) {
  return wetLimit(r.stable, country, Boolean(w?.wet));
}

// Message à dire maintenant (ou null). Ordre : dépassement, radar, nouvelle limitation, autres
// dangers, nouvelle condition météo, chaussée mouillée, vitesse trop basse. Marque le message comme dit.
// w : conditions météo (lib/weather.js classifyWeather), ou null.
// sp : { car, move } (speedNow) ou un nombre (vitesse du boîtier).
export function roadAdvice(r, rs, sp, settings, now, w = null) {
  const { car, move } = speeds(sp);
  const country = rs?.country || '';
  const limit = effectiveLimit(r, country, w);
  const wetLowered = Boolean(limit && r.stable && limit < r.stable);
  // La pluie change la limitation de la même route : on l'annonce (limitation connue, pas estimée)
  if (r.stable && r.effKey === r.stableKey && r.effLimit !== null && limit !== r.effLimit && r.stableSrc !== 'est') r.limitPending = true;
  r.effKey = r.stableKey;
  r.effLimit = limit;

  // Dépassement de la limitation : vitesse actuelle (boîtier) au-delà du panneau
  if (settings.roadLimit && limit && car !== null && car > limit + (OVER_TOL[r.stableSrc] ?? 5)) {
    r.overN += 1;
    if (r.overN >= OVER_FRAMES && (now - r.overSaidAt > OVER_REPEAT_MS || r.overLimit !== limit)) {
      r.overSaidAt = now;
      r.overLimit = limit;
      r.limitPending = false;
      return wetLowered ? { kind: 'wet_speed', limit } : { kind: 'over', limit };
    }
  } else {
    r.overN = 0;
  }

  const weatherOk = settings.weather !== false && w && (!w.at || now - w.at < WEATHER_MAX_AGE_MS);
  if (!rs) return weatherOk ? weatherStep(r, w, car, move, now, limit) : null;

  // Dangers devant (radar d'abord), une fois chacun
  for (const k of Object.keys(r.said)) if (now - r.said[k] > HAZARD_FORGET_MS) delete r.said[k];
  let hazard = null;
  if (settings.roadHazards && move >= 15) {
    const paused = (h) => KIND_PAUSE_MS[h.kind] && now - (r.kindSaid?.[h.kind] || 0) < KIND_PAUSE_MS[h.kind];
    const near = rs.hazards.filter((h) => VOICED.has(h.kind) && !r.said[h.id] && h.dist <= announceAt(h.kind, move) && worthSaying(h, rs, car, move, now) && !paused(h));
    hazard = near.find((h) => h.kind === 'camera') || near[0] || null;
  }
  if (hazard && hazard.kind === 'camera') {
    r.said[hazard.id] = now;
    return { kind: 'hazard', hazard: 'camera', dist: round50(hazard.dist), limit: hazard.limit };
  }

  // Nouvelle limitation (connue d'OpenStreetMap), voiture en mouvement
  // (déjà au-dessus : le « Ralentissez » suit, sans annonce de limitation avant)
  if (settings.roadLimit && r.limitPending && limit && move >= 10 && (car === null || car <= limit + (OVER_TOL[r.stableSrc] ?? 5))) {
    r.limitPending = false;
    return { kind: 'limit', limit, wet: wetLowered };
  }

  if (hazard) {
    r.said[hazard.id] = now;
    if (r.kindSaid) r.kindSaid[hazard.kind] = now;
    return { kind: 'hazard', hazard: hazard.kind, sub: hazard.sub, dist: hazard.kind === 'curve' || hazard.kind === 'school' ? Math.round(hazard.dist / 50) * 50 : round50(hazard.dist) };
  }

  if (weatherOk) {
    const a = weatherStep(r, w, car, move, now, limit);
    if (a) return a;
  }

  // Vitesse minimale de la route (autoroute…), vitesse actuelle (boîtier)
  if (settings.roadLimit && rs.minspeed && car !== null && car > 20 && car < rs.minspeed - 5) {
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

// Météo : nouvelle condition (voiture qui roule), puis rappel « chaussée mouillée » en forte pluie
// rapide quand la limitation n'est pas déjà abaissée
function weatherStep(r, w, car, move, now, limit) {
  if (move < 10) return null;
  for (const k of weatherAdviceKinds(w)) {
    if (r.wxSaid[k] && now - r.wxSaid[k] < WEATHER_REPEAT_MS) continue;
    r.wxSaid[k] = now;
    if (k === 'rain_heavy' || k === 'storm' || k === 'first_rain') r.wxSaid.rain = now;   // pas de « pluie » juste après
    if (k !== 'rain_soon') r.wxSaid.rain_soon = now;
    return { kind: 'weather', sub: k, min: w.soonMin };
  }
  const bad = w.rain === 'heavy' || w.storm || w.snow || w.ice;
  const lowered = limit && r.stable && limit < r.stable;
  if (bad && !lowered && car !== null && car > WET_SPEED_KMH && now - r.wetSaidAt > WET_REPEAT_MS) {
    r.wetSaidAt = now;
    return { kind: 'wet_speed' };
  }
  return null;
}

export function useRoadGuide(liveData) {
  const gps = usePhoneGps();
  const [settings] = useVoiceSettings();
  const road = useRoadData();
  const weather = useWeatherRaw();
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
    // Nouvelle trame du boîtier (toutes les 2 s) : la comparaison suit le compteur tout de suite
    const rx = Number(liveRef.current?._rx) || 0;
    const newFrame = rx !== r.lastRx;
    r.lastRx = rx;
    const sp = speedNow(liveRef.current, r, now);
    const speed = sp.car;
    ensureRoadData(fix.lat, fix.lon, sp.move, r.heading);
    ensureWeather(fix.lat, fix.lon);
    const rs = roadState(road.data, fix, r.heading, { maxDist: sp.move > 80 ? 1200 : 800 });
    if (isNew) limitStep(r, rs, sp.move);
    // Météo + température extérieure lue par la voiture (trame récente d'une vraie voiture)
    const live = liveRef.current;
    const freshCar = live && live.source !== 'simulator' && Math.abs(now - (Number(live.ts) || 0)) < 60000;
    const amb = freshCar && live.amb_temp !== null && Number.isFinite(Number(live.amb_temp)) ? Number(live.amb_temp) : null;
    const wr = getWeatherRaw();
    const w = weatherFrom(wr, amb);
    const limit = effectiveLimit(r, rs?.country || '', w);
    setRoadLive({
      fix, speed, speedSrc: speed === null ? '' : 'box', heading: r.heading, rs,
      limit, limitBase: r.stable, wetLowered: Boolean(limit && r.stable && limit < r.stable), limitSrc: r.stableSrc,
      level: speedLevel(speed, limit, r.stableSrc),
      weather: w,
      loading: road.loading, error: road.error, hasData: Boolean(road.data)
    });
    if (!(isNew || (newFrame && speed !== null)) || !settings.on || currentPriority() >= 2) return;
    const a = roadAdvice(r, rs, sp, settings, now, w);
    if (!a) return;
    const msg = phraseFor(a);
    if (speakMessage(msg, settings, 2)) setLastSpoken(msg);
  }, [gps.fix, gps.on, road.version, weather.version, settings, liveData?._rx]);
}
