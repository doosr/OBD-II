import { useEffect, useRef } from 'react';
import { engagedGear, leverPos } from '../lib/gearShifts';
import { ECO_MODE_KEY, isSpeaking, phraseFor, speakMessage, stopSpeaking, useVoiceSettings } from '../lib/voice';

// Guidage vocal du mode économique, actif sur toutes les pages tant que le site est ouvert.
// Il dit le rapport engagé (vitesse actuelle) et le rapport à prendre (vitesse future)
// d'après le conseil du boîtier Diaginov (eco_shift : up / down / softer / ok) et le rapport
// engagé calculé par le serveur (drive.gear, obd-backend/drive_profile.js).
const STABLE_FRAMES = 2;      // même conseil sur 2 trames de suite : pas de parole pendant un changement
const MIN_GAP_MS = 3000;      // silence minimum entre deux messages
const REPEAT_MS = 30000;      // un conseil non suivi est redit au plus toutes les 30 s
const ADVICE_KINDS = ['up', 'down', 'softer'];

// Conseil à dire pour une trame, ou null (arrêt, moteur coupé, rien de connu)
export function voiceAdvice(d) {
  if (!d || d.engine_running === false || !(Number(d.speed) >= 5)) return null;
  const automatic = (d.gearbox === 'auto' || d.gearbox === 'cvt') && leverPos(d) !== 'M';
  const cur = engagedGear(d);
  const top = Number(d.gears) >= 4 ? Math.min(Number(d.gears), 8) : (Number(d.drive?.gears_total) || 8);
  const s = d.eco_shift;

  let a = null;
  if (s === 'softer') a = { kind: 'softer' };
  else if (automatic) a = s === 'ok' ? { kind: 'ok' } : null;   // la boîte choisit le rapport
  else if (s === 'up' && !(cur && cur >= top)) a = { kind: 'up', cur, target: cur ? cur + 1 : null };
  else if (s === 'down' && !(cur && cur <= 1)) a = { kind: 'down', cur, target: cur ? cur - 1 : null };
  else if (cur) a = { kind: 'gear', cur };
  else if (s === 'ok') a = { kind: 'ok' };
  if (a) a.key = [a.kind, a.cur || '', a.target || ''].join(':');
  return a;
}

export function useEcoVoice(liveData) {
  const [settings] = useVoiceSettings();
  const st = useRef({ lastTs: 0, cand: '', candN: 0, spokenKey: '', spokenAt: 0, lastKind: '' });

  // Guidage coupé : on se tait tout de suite
  useEffect(() => {
    if (!settings.on) stopSpeaking();
  }, [settings.on]);

  // Écran gardé allumé pendant le guidage (téléphone dans la voiture), si le navigateur le permet
  useEffect(() => {
    if (!settings.on || typeof navigator === 'undefined' || !navigator.wakeLock) return undefined;
    let lock = null;
    let alive = true;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (alive) lock = l; else l.release().catch(() => {});
      } catch { /* refusé (économie de batterie…) : sans gravité */ }
    };
    take();
    const onVisible = () => { if (document.visibilityState === 'visible') take(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, [settings.on]);

  useEffect(() => {
    const r = st.current;
    if (!settings.on || !liveData) return;
    let ecoOn = true;
    try { ecoOn = localStorage.getItem(ECO_MODE_KEY) !== 'off'; } catch { /* rien */ }
    if (!ecoOn) return;

    const ts = Number(liveData.ts) || Date.parse(liveData.isoTime || '') || 0;
    if (ts && ts === r.lastTs) return;   // même trame, nouvel affichage
    r.lastTs = ts;

    const a = nextVoiceAdvice(r, liveData, settings, Date.now(), isSpeaking());
    if (a && speakMessage(phraseFor(a), settings)) r.spokenAt = Date.now();
  }, [liveData, settings]);
}

// Pour une nouvelle trame : conseil à dire maintenant, ou null. r garde la mémoire du guidage
// (conseil en attente, dernier dit) ; l'appelant met r.spokenAt quand la phrase est lancée.
export function nextVoiceAdvice(r, d, settings, now, speaking = false) {
  const a = voiceAdvice(d);
  const key = a ? a.key : '';
  if (key === r.cand) r.candN += 1;
  else { r.cand = key; r.candN = 1; }
  if (!a) {
    r.spokenKey = '';   // à l'arrêt : le rapport sera redit au départ
    return null;
  }
  if (r.candN < STABLE_FRAMES || speaking || now - r.spokenAt < MIN_GAP_MS) return null;
  const advice = ADVICE_KINDS.includes(a.kind);
  if (key === r.spokenKey && !(advice && now - r.spokenAt > REPEAT_MS)) return null;

  // Rapport engagé : seulement si l'annonce est demandée. « Économique » : seulement juste après un conseil.
  const prevKind = r.lastKind;
  r.spokenKey = key;
  r.lastKind = a.kind;
  const say = advice
    || (a.kind === 'gear' && settings.gearCalls)
    || (a.kind === 'ok' && ADVICE_KINDS.includes(prevKind));
  return say ? a : null;
}
