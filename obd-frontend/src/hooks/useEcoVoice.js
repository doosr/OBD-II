import { useEffect, useRef } from 'react';
import { engagedGear, leverPos } from '../lib/gearShifts';
import { hasNum } from '../lib/pids';
import { isSpeaking, phraseFor, setLastSpoken, speakMessage, stopSpeaking, useVoiceSettings } from '../lib/voice';

// Guidage vocal (cartes Mode économique et Rapport engagé & performances), actif sur toutes les
// pages tant que le site est ouvert, boîte manuelle et automatique. Il a son propre bouton,
// indépendant de l'affichage du mode économique. Il dit :
//  - le rapport engagé (« Vous êtes en troisième »), et si c'est la vitesse optimale ;
//  - le rapport à prendre : conseil du boîtier Diaginov (eco_shift : up / down / softer / ok,
//    d'après le régime et la charge) ;
//  - le saut de rapport : « Passez directement en quatrième, sautez la troisième » ;
//  - la vitesse optimale du serveur (drive.optimal_gear, obd-backend/drive_profile.js : le rapport
//    le plus haut qui garde le moteur dans sa plage éco à cette vitesse), sinon celle du boîtier
//    (eco_gear, tableau par vitesse) ;
//  - boîte automatique : « Accélérez plus doucement », et « Levez le pied : la boîte peut passer
//    en quatrième » quand elle garde un rapport plus court que l'optimal.
const STABLE_FRAMES = 2;      // même conseil sur 2 trames de suite : pas de parole pendant un changement
const STABLE_OPTIMAL = 3;     // conseil tiré de la vitesse optimale (bouge avec la vitesse) : 3 trames
const MIN_GAP_MS = 3000;      // silence minimum entre deux messages
const REPEAT_MS = 30000;      // un même conseil est redit au plus toutes les 30 s
const BOX_ADVICE = ['up', 'down', 'softer'];   // redits toutes les 30 s s'ils ne sont pas suivis
const STRONG_LOAD = 80;       // forte accélération : pas de saut de rapport ni de conseil « optimal »
const PULL_LOAD = 60;         // le moteur tire fort (rétrograder) / boîte auto : pied lourd

function topGearOf(d) {
  const g = Number(d.gears);
  if (g >= 4) return Math.min(g, 8);
  return Number(d.drive?.gears_total) || 8;
}

// Vitesse optimale à cette vitesse : serveur (rapports appris), sinon boîtier en boîte manuelle
function optimalOf(d, top, automatic) {
  const server = Number(d.drive?.optimal_gear);
  if (server > 0) return Math.min(server, top);
  const box = Number(d.eco_gear);
  return !automatic && box > 0 ? Math.min(box, top) : null;
}

// Conseil à dire pour une trame, ou null (arrêt, moteur coupé, rien de connu)
export function voiceAdvice(d) {
  if (!d || d.engine_running === false || !(Number(d.speed) >= 5)) return null;
  const cvt = d.gearbox === 'cvt' || d.drive?.gear_state === 'cvt' || d.drive?.gear_source === 'cvt_step';
  const automatic = (d.gearbox === 'auto' || d.gearbox === 'cvt') && leverPos(d) !== 'M';
  const cur = cvt ? null : engagedGear(d);
  const top = topGearOf(d);
  const opt = cvt ? null : optimalOf(d, top, automatic);
  const load = hasNum(d.load) ? Number(d.load) : null;
  const strong = load !== null && load >= STRONG_LOAD;
  const box = d.eco_shift;

  let a = null;
  if (box === 'softer') {
    a = { kind: 'softer' };
  } else if (automatic) {
    // La boîte choisit le rapport : on dit lequel, et quand elle pourrait monter si le pied se lève
    if (cur && opt && opt > cur && !(load !== null && load >= PULL_LOAD)) {
      a = { kind: 'auto_optimal', cur, target: opt, stable: STABLE_OPTIMAL };
    } else if (cur) a = { kind: 'gear', cur, optimal: cur === opt };
    else if (box === 'ok') a = { kind: 'ok' };
  } else if (box === 'up' && !(cur && cur >= top)) {
    // Régime haut : rapport suivant, ou directement la vitesse optimale (saut de rapport)
    let target = cur ? cur + 1 : null;
    if (cur && opt && opt > target && !strong) target = opt;
    a = { kind: 'up', cur, target };
  } else if (box === 'down' && !(cur && cur <= 1)) {
    let target = cur ? cur - 1 : null;
    if (cur && opt && opt < target) target = opt;
    a = { kind: 'down', cur, target };
  } else if (cur && opt && opt > cur && !strong) {
    // Régime correct, mais un rapport plus long suffit à cette vitesse : vitesse optimale
    a = { kind: 'optimal', cur, target: opt, stable: STABLE_OPTIMAL };
  } else if (cur && opt && opt < cur && load !== null && load >= PULL_LOAD) {
    // Le moteur tire fort sous sa plage éco : la vitesse optimale est plus courte
    // (à faible charge, un régime bas est économique : rien à dire)
    a = { kind: 'optimal', cur, target: opt, stable: STABLE_OPTIMAL };
  } else if (cur) {
    a = { kind: 'gear', cur, optimal: cur === opt };
  } else if (box === 'ok') {
    a = { kind: 'ok' };
  }
  if (a) a.key = [a.kind, a.cur || '', a.target || ''].join(':');
  return a;
}

export function newVoiceState() {
  return { lastTs: 0, cand: '', candN: 0, handledKey: '', spokenAt: 0, lastKind: '', lastGear: null, recent: {} };
}

// Pour une nouvelle trame : conseil à dire maintenant, ou null. r garde la mémoire du guidage ;
// l'appelant appelle markSpoken() quand la phrase est lancée.
export function nextVoiceAdvice(r, d, settings, now, speaking = false) {
  const a = voiceAdvice(d);
  const key = a ? a.key : '';
  if (key === r.cand) r.candN += 1;
  else { r.cand = key; r.candN = 1; }
  if (!a) {
    // À l'arrêt : le rapport sera redit au départ
    r.handledKey = '';
    r.lastGear = null;
    return null;
  }
  if (r.candN < (a.stable || STABLE_FRAMES) || speaking || now - r.spokenAt < MIN_GAP_MS) return null;
  const boxAdvice = BOX_ADVICE.includes(a.kind);
  const lastSaid = r.recent[key] || 0;
  if (key === r.handledKey && !(boxAdvice && lastSaid && now - lastSaid > REPEAT_MS)) return null;

  const prevKind = r.lastKind;
  r.handledKey = key;
  r.lastKind = a.kind;
  let say;
  if (a.kind === 'gear') say = settings.gearCalls && a.cur !== r.lastGear;   // seulement quand le rapport change
  else if (a.kind === 'ok') say = BOX_ADVICE.includes(prevKind);              // juste après un conseil suivi
  else say = !lastSaid || now - lastSaid > REPEAT_MS;                         // pas de radotage à une limite
  return say ? a : null;
}

export function markSpoken(r, a, now) {
  r.spokenAt = now;
  r.recent[a.key] = now;
  if (a.cur) r.lastGear = a.cur;
}

export function useEcoVoice(liveData) {
  const [settings] = useVoiceSettings();
  const st = useRef(newVoiceState());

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

    const ts = Number(liveData.ts) || Date.parse(liveData.isoTime || '') || 0;
    if (ts && ts === r.lastTs) return;   // même trame, nouvel affichage
    r.lastTs = ts;

    const a = nextVoiceAdvice(r, liveData, settings, Date.now(), isSpeaking());
    if (!a) return;
    const msg = phraseFor(a);
    if (speakMessage(msg, settings)) {
      markSpoken(r, a, Date.now());
      setLastSpoken(msg);
    }
  }, [liveData, settings]);
}
