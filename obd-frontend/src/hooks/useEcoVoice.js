import { useEffect, useRef } from 'react';
import { engagedGear, leverPos } from '../lib/gearShifts';
import { hasNum } from '../lib/pids';
import { isSpeaking, phraseFor, setLastSpoken, speakMessage, stopSpeaking, useVoiceSettings } from '../lib/voice';

// Guidage vocal professionnel (cartes Mode économique et Rapport engagé & performances), actif
// sur toutes les pages tant que le site est ouvert, boîte manuelle et automatique. Il ne dit que
// l'essentiel, en phrases courtes :
//  - changement de rapport : « Passez de troisième en quatrième », « Rétrogradez de troisième en
//    deuxième » (conseil du boîtier Diaginov eco_shift, visant la vitesse optimale du serveur
//    drive.optimal_gear, obd-backend/drive_profile.js ; sinon eco_gear du boîtier) ;
//  - saut de rapport : « Saut de rapport : de deuxième en quatrième » ;
//  - régime : « Régime trop bas », « Régime trop élevé » ;
//  - conduite brusque : « Accélération brusque », « Freinage brusque » (vraies données du boîtier) ;
//  - sécurité : « Attention : température moteur élevée » ;
//  - boîte automatique : « Accélération trop forte. Levez le pied », « Levez le pied : passage en
//    quatrième » ;
//  - rapport engagé (« Troisième. »), seulement si l'annonce est demandée.
//  - levier de boîte automatique : « Véhicule à l'arrêt : passez en P », « Position D »,
//    « Point mort en roulant : passez en D ».
// Réactivité : un changement est dit dès la trame qui l'apporte (le boîtier attend déjà 2 lectures
// avant de changer son conseil). Un nouveau message coupe celui en cours : le plus récent compte.
const STABLE_FRAMES = 1;      // dit dès la 1re trame
const STABLE_OPTIMAL = 1;     // idem pour la vitesse optimale (pas de radotage : un même conseil pas avant 30 s)
const MIN_GAP_MS = 1200;      // écart minimum entre deux messages
const SETTLE_MS = 3000;       // juste après un changement de rapport, le conseil du boîtier dans le même sens est périmé
const REPEAT_MS = 30000;      // un même conseil est redit au plus toutes les 30 s
const BOX_ADVICE = ['up', 'down', 'softer', 'rpm_high'];   // redits toutes les 30 s s'ils ne sont pas suivis
const STRONG_LOAD = 80;       // forte accélération : pas de saut de rapport ni de montée « optimale »
const PULL_LOAD = 60;         // le moteur tire fort (rétrograder) / boîte auto : pied lourd
const RPM_HIGH = { petrol: 3500, diesel: 2800 };   // régime trop élevé (seuils forts du boîtier)
// Conduite brusque, entre deux trames du boîtier (1 à 3 s d'écart)
const HARSH_ACCEL_KMH_S = 11;   // ≈ 3,0 m/s²
const HARSH_BRAKE_KMH_S = 13;   // ≈ 3,6 m/s²
const HOT_COOLANT_C = 110;      // liquide de refroidissement
// Boîte automatique, levier lu (P R N D S M, obd-backend/drive_profile.js leverState) :
//  - à l'arrêt, moteur tournant, levier en D / S / M / N depuis parkAfter s (réglage de la voix) :
//    « Véhicule à l'arrêt : passez en P », redit toutes les 2 min ;
//  - changement de position annoncé (« Position D ») si leverCalls ;
//  - alerte : point mort en roulant (≥ 15 km/h).
const LEVER_HOLD = ['D', 'S', 'M', 'N'];
export const PARK_AFTER_CHOICES = [0, 30, 60, 120];   // secondes, 0 = pas de rappel
const NEUTRAL_MOVING_KMH = 15;
const EVENT_REPEAT_MS = { harsh_accel: 20000, harsh_brake: 20000, hot: 300000, park: 120000, neutral_moving: 30000, lever: 0 };
const EVENT_KEEP_MS = 4000;     // une alerte pas encore dite (voix occupée) reste valable 4 s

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

// Conseil de conduite pour une trame, ou null (arrêt, moteur coupé, rien à dire)
export function voiceAdvice(d) {
  if (!d || d.engine_running === false || !(Number(d.speed) >= 5)) return null;
  const cvt = d.gearbox === 'cvt' || d.drive?.gear_state === 'cvt' || d.drive?.gear_source === 'cvt_step';
  const automatic = (d.gearbox === 'auto' || d.gearbox === 'cvt') && leverPos(d) !== 'M';
  const cur = cvt ? null : engagedGear(d);
  const top = topGearOf(d);
  const opt = cvt ? null : optimalOf(d, top, automatic);
  const load = hasNum(d.load) ? Number(d.load) : null;
  const strong = load !== null && load >= STRONG_LOAD;
  const diesel = Boolean(d.diesel) || d.fuel === 'diesel';
  const rpmHigh = hasNum(d.rpm) && Number(d.rpm) >= (diesel ? RPM_HIGH.diesel : RPM_HIGH.petrol);
  const box = d.eco_shift;
  // Embrayage enfoncé / changement en cours : le conducteur change déjà de rapport, rien à conseiller
  const shifting = !automatic && ['slipping', 'neutral'].includes(d.drive?.gear_state);

  let a = null;
  if (shifting) {
    a = null;
  } else if (box === 'softer') {
    a = { kind: 'softer' };
  } else if (automatic) {
    // La boîte choisit le rapport : lever le pied quand elle garde un rapport plus court que l'optimal
    if (cur && opt && opt > cur && !(load !== null && load >= PULL_LOAD)) {
      a = { kind: 'auto_lift', cur, target: opt, stable: STABLE_OPTIMAL, fromOptimal: true };
    } else if (cur) a = { kind: 'gear', cur };
  } else if (box === 'up' && !(cur && cur >= top)) {
    // Régime haut : rapport suivant, ou directement la vitesse optimale (saut de rapport)
    let target = cur ? cur + 1 : null;
    if (cur && opt && opt > target && !strong) target = opt;
    a = { kind: 'up', cur, target, reason: rpmHigh ? 'high' : '' };
  } else if (box === 'down' && !(cur && cur <= 1)) {
    let target = cur ? cur - 1 : null;
    if (cur && opt && opt < target) target = opt;
    a = { kind: 'down', cur, target, reason: 'low' };
  } else if (cur && opt && opt > cur && !strong) {
    // Régime correct, mais un rapport plus long suffit à cette vitesse
    a = { kind: 'up', cur, target: opt, reason: '', stable: STABLE_OPTIMAL, fromOptimal: true };
  } else if (cur && opt && opt < cur && load !== null && load >= PULL_LOAD) {
    // Le moteur tire fort sous sa plage éco (à faible charge, un régime bas est économique)
    a = { kind: 'down', cur, target: opt, reason: 'low', stable: STABLE_OPTIMAL, fromOptimal: true };
  } else if (rpmHigh) {
    // Dernier rapport, ou rapport inconnu : seulement l'alerte
    a = { kind: 'rpm_high' };
  } else if (cur) {
    a = { kind: 'gear', cur };
  }
  if (a) a.key = [a.kind, a.cur || '', a.target || '', a.reason || ''].join(':');
  return a;
}

export function newVoiceState() {
  return {
    lastTs: 0, cand: '', candN: 0, handledKey: '', spokenAt: 0, lastGear: null, recent: {},
    prevV: null, prevTs: 0, pendingEvent: null,
    leverCand: null, leverCandN: 0, leverStable: null, stopSince: null,
    lastCur: null, shiftAt: 0, shiftDir: 0
  };
}

// Alerte ponctuelle d'une trame (conduite brusque, température), ou null. Met à jour r.prevV / r.prevTs.
function eventOf(r, d, now) {
  const ts = Number(d?.ts) || now;
  const v = hasNum(d?.speed) ? Number(d.speed) : null;
  const real = d?.source !== 'simulator';   // le simulateur du site n'est pas une vraie conduite
  let ev = null;
  if (real && v !== null && r.prevV !== null && ts > r.prevTs) {
    const dt = (ts - r.prevTs) / 1000;
    if (dt >= 0.5 && dt <= 3 && Math.max(v, r.prevV) >= 10) {
      const acc = (v - r.prevV) / dt;   // km/h par seconde
      if (acc >= HARSH_ACCEL_KMH_S) ev = { kind: 'harsh_accel' };
      else if (acc <= -HARSH_BRAKE_KMH_S) ev = { kind: 'harsh_brake' };
    }
  }
  r.prevV = v;
  r.prevTs = ts;
  if (!ev && real && d?.engine_running !== false && hasNum(d?.temp) && Number(d.temp) >= HOT_COOLANT_C) ev = { kind: 'hot' };
  if (ev) ev.key = ev.kind;
  return ev;
}

// Levier de boîte automatique : changement de position, rappel P à l'arrêt, point mort en roulant.
function leverEventOf(r, d, settings, now) {
  const pos = leverPos(d);
  if (!pos || d?.source === 'simulator') return null;
  const ts = Number(d.ts) || now;
  // Position retenue quand elle est lue 2 fois de suite (pas d'annonce sur une lecture isolée)
  if (pos === r.leverCand) r.leverCandN += 1;
  else { r.leverCand = pos; r.leverCandN = 1; }
  let ev = null;
  if (r.leverCandN >= 1 && pos !== r.leverStable) {   // levier lu dans la boîte : annoncé tout de suite
    const first = r.leverStable === null;   // 1re lecture (page ouverte) : rien à annoncer
    r.leverStable = pos;
    r.stopSince = null;
    if (!first && settings.leverCalls !== false) ev = { kind: 'lever', pos, key: `lever:${pos}` };
  }
  const lever = r.leverStable;
  const speed = hasNum(d.speed) ? Number(d.speed) : null;
  const running = d.engine_running === true || (d.engine_running !== false && hasNum(d.rpm) && Number(d.rpm) > 300);
  if (running && speed !== null && speed < 1 && LEVER_HOLD.includes(lever)) {
    if (!r.stopSince) r.stopSince = ts;
    const after = Number(settings.parkAfter) || 0;
    if (!ev && after > 0 && ts - r.stopSince >= after * 1000) ev = { kind: 'park', pos: lever, key: 'park' };
  } else {
    r.stopSince = null;
  }
  if (!ev && settings.alerts !== false && lever === 'N' && speed !== null && speed >= NEUTRAL_MOVING_KMH) {
    ev = { kind: 'neutral_moving', key: 'neutral_moving' };
  }
  return ev;
}

// Pour une nouvelle trame : message à dire maintenant, ou null. r garde la mémoire du guidage ;
// l'appelant appelle markSpoken() quand la phrase est lancée.
export function nextVoiceAdvice(r, d, settings, now, speaking = false) {
  // Changement de rapport engagé : retenu pour écarter le conseil périmé du boîtier (2 s de retard)
  const ts = Number(d?.ts) || now;
  const curNow = engagedGear(d);
  if (curNow && r.lastCur && curNow !== r.lastCur) { r.shiftAt = ts; r.shiftDir = Math.sign(curNow - r.lastCur); }
  if (curNow) r.lastCur = curNow;

  // 1. Alertes et levier : tout de suite
  const ev = eventOf(r, d, now);
  const lv = leverEventOf(r, d, settings, now);
  const due = (e) => e && now - (r.recent[e.key] ?? -Infinity) > EVENT_REPEAT_MS[e.kind];
  if (settings.alerts !== false && due(ev)) r.pendingEvent = { ev, at: now };
  else if (due(lv)) r.pendingEvent = { ev: lv, at: now };
  // 2. Conseil de conduite (compté à chaque trame, même quand une alerte passe avant)
  const a = voiceAdvice(d);
  const key = a ? a.key : '';
  if (key === r.cand) r.candN += 1;
  else { r.cand = key; r.candN = 1; }

  // Un message nouveau coupe celui en cours (après MIN_GAP_MS) ; une simple répétition attend la fin
  const canSpeak = now - r.spokenAt >= MIN_GAP_MS;
  if (r.pendingEvent) {
    if (now - r.pendingEvent.at > EVENT_KEEP_MS) r.pendingEvent = null;
    else if (canSpeak) {
      const e = r.pendingEvent.ev;
      r.pendingEvent = null;
      return e;
    }
  }

  // 3. Le conseil n'est dit que s'il est stable
  if (!a) {
    // À l'arrêt : le rapport sera redit au départ
    r.handledKey = '';
    r.lastGear = null;
    return null;
  }
  if (r.candN < (a.stable || STABLE_FRAMES) || !canSpeak) return null;
  // Rapport juste changé : « monter » après une montée (ou « descendre » après une descente) est périmé
  const stale = ts - r.shiftAt < SETTLE_MS
    && ((a.kind === 'up' && r.shiftDir > 0) || (a.kind === 'down' && r.shiftDir < 0));
  if (stale) return null;
  const boxAdvice = BOX_ADVICE.includes(a.kind);
  const lastSaid = r.recent[key] || 0;
  const repeat = key === r.handledKey;
  if (repeat && !(boxAdvice && lastSaid && now - lastSaid > REPEAT_MS && !speaking)) return null;

  r.handledKey = key;
  const say = a.kind === 'gear'
    ? settings.gearCalls && a.cur !== r.lastGear     // seulement quand le rapport change, si demandé
    : !a.fromOptimal || !lastSaid || now - lastSaid > REPEAT_MS;   // vitesse optimale : pas de radotage à une vitesse limite
  return say ? a : null;
}

export function markSpoken(r, a, now) {
  r.spokenAt = now;
  r.recent[a.key] = now;
  if (a.cur) r.lastGear = a.target || a.cur;   // après un changement conseillé, inutile d'annoncer le rapport pris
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
