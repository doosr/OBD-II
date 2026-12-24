import { useEffect, useState } from 'react';

// Guidage vocal (cartes Mode économique et Rapport engagé & performances) : voix du navigateur
// (Web Speech API, sans serveur ni abonnement). Voix féminine française et / ou arabe, choisie
// parmi celles installées sur le téléphone ou le PC ; le choix reste sur cet appareil.
// Quoi dire et quand : hooks/useEcoVoice.js.

export const ECO_MODE_KEY = 'ecoMode';   // mode économique affiché (EcoDriveCard) : 'on' | 'off'
const KEY = 'ecoVoice';
// v2 (guidage professionnel) : rapport engagé non annoncé par défaut, alertes de conduite actives
const SETTINGS_VERSION = 2;
// leverCalls / parkAfter (s) : boîte automatique à levier lu (annonce de la position, rappel P à l'arrêt)
// roadLimit / roadHazards : limitation de vitesse et dangers sur la route (GPS du téléphone,
// hooks/useRoadGuide.js) : nouvelle limitation, dépassement, vitesse trop basse, radar, stop…
// weather : pluie, orage, neige, brouillard, verglas, vent à la position de la voiture (lib/weather.js)
const DEFAULTS = {
  v: SETTINGS_VERSION, on: false, lang: 'both', gearCalls: false, alerts: true,
  leverCalls: true, parkAfter: 60, roadLimit: true, roadHazards: true, weather: true, voiceFr: '', voiceAr: ''
};
export const LANG_CHOICES = [
  ['fr', 'Français'],
  ['ar', 'العربية'],
  ['both', 'Français + العربية']
];

export const voiceSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window
  && typeof window.SpeechSynthesisUtterance === 'function';

// ─── Réglages partagés (carte Mode économique ↔ guidage dans toute l'application) ───
let cache = null;
const listeners = new Set();

export function getVoiceSettings() {
  if (!cache) {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch { /* illisible : réglages par défaut */ }
    cache = { ...DEFAULTS, ...saved };
    if (!LANG_CHOICES.some(([k]) => k === cache.lang)) cache.lang = DEFAULTS.lang;
    if (Object.keys(saved).length && saved.v !== SETTINGS_VERSION) {
      // Réglages de la 1re version (annonce du rapport à chaque changement) : passage au guidage court
      cache = { ...cache, v: SETTINGS_VERSION, gearCalls: false, alerts: true };
    }
  }
  return cache;
}

export function setVoiceSettings(patch) {
  cache = { ...getVoiceSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* navigation privée : non gardé */ }
  listeners.forEach((f) => f(cache));
}

export function useVoiceSettings() {
  const [s, setS] = useState(getVoiceSettings);
  useEffect(() => {
    listeners.add(setS);
    return () => { listeners.delete(setS); };
  }, []);
  return [s, setVoiceSettings];
}

// ─── Dernier message dit (montré dans les cartes) ──────────────────────────────
let lastSpoken = null;
const spokenListeners = new Set();

export function setLastSpoken(msg) {
  lastSpoken = { ...msg, at: Date.now() };
  spokenListeners.forEach((f) => f(lastSpoken));
}

export function useLastSpoken() {
  const [m, setM] = useState(lastSpoken);
  useEffect(() => {
    spokenListeners.add(setM);
    return () => { spokenListeners.delete(setM); };
  }, []);
  return m;
}

// Exemples du bouton « Tester » (un par clic)
export const VOICE_EXAMPLES = {
  manual: [
    { kind: 'up', cur: 3, target: 4 },
    { kind: 'down', cur: 3, target: 2, reason: 'low' },
    { kind: 'up', cur: 2, target: 4 },
    { kind: 'up', cur: 2, target: 3, reason: 'high' },
    { kind: 'harsh_brake' },
    { kind: 'hot' }
  ],
  auto: [
    { kind: 'park', pos: 'D' },
    { kind: 'lever', pos: 'D' },
    { kind: 'auto_lift', cur: 3, target: 4 },
    { kind: 'softer' },
    { kind: 'harsh_accel' },
    { kind: 'hot' }
  ],
  road: [
    { kind: 'limit', limit: 50 },
    { kind: 'over', limit: 50 },
    { kind: 'hazard', hazard: 'camera', dist: 300, limit: 90 },
    { kind: 'hazard', hazard: 'stop', dist: 100 },
    { kind: 'hazard', hazard: 'bump', dist: 100 },
    { kind: 'hazard', hazard: 'curve', sub: 'right', dist: 200 },
    { kind: 'hazard', hazard: 'roundabout', dist: 250 },
    { kind: 'hazard', hazard: 'rail', sub: 'nobarrier', dist: 250 },
    { kind: 'weather', sub: 'first_rain' },
    { kind: 'weather', sub: 'rain_soon', min: 30 },
    { kind: 'weather', sub: 'rain' },
    { kind: 'wet_speed', limit: 110 },
    { kind: 'weather', sub: 'fog' },
    { kind: 'slow' }
  ]
};

// ─── Voix installées ───────────────────────────────────────────────────────────
// Le navigateur ne donne pas le genre d'une voix : on le reconnaît à son nom (voix Windows,
// Edge « Natural », Android, iPhone / Mac). Une voix inconnue reste choisissable à la main.
// Edge donne le prénom des voix arabes en lettres arabes (« Microsoft ريم Online (Natural) -
// Arabic (Tunisia) ») : listes à part, sans \b (qui ne marche qu'avec les lettres latines).
const FEMALE = /\b(denise|eloise|vivienne|brigitte|coralie|hortense|julie|am[ée]lie|audrey|aur[ée]lie|marie|virginie|sylvie|ariane|charline|jos[ée]phine|yvette|c[ée]leste|c[ée]line|jacqueline|chantal|l[ée]a|manon|mathilde|juliette|caroline|hoda|huda|salma|zariyah|reem|amina|mouna|mona|iman|layla|laila|fatima|amany|noura|rana|sana|aysha|amal|maryam|mariam|lana|female|femme|f[ée]minine)\b|éloise|google fran|\+f\d/i;
const MALE = /\b(paul|thomas|henri|r[ée]my|claude|jacques|nicolas|alain|antoine|yves|maurice|guillaume|fabrice|jean|louis|mathieu|g[ée]rard|thierry|naayf|hamed|shakir|hedi|ismael|ismail|jamal|omar|ahmed|bassel|taim|fahed|rami|abdullah|moaz|laith|saleh|hamdan|ali|maged|majed|tarik|tariq|male|homme|masculine)\b/i;
const FEMALE_AR = /فاطمة|ليلى|أمينة|سلمى|رنا|سناء|نورا|نورة|إيمان|منى|عائشة|أمل|زارية|أماني|ريم|مريم|هدى/;
const MALE_AR = /حمدان|علي|إسماعيل|شاكر|باسل|تيم|فهد|رامي|أحمد|جمال|عبدالله|معاذ|حامد|ليث|هادي|صالح|نايف|ماجد/;

const langOf = (v) => String(v?.lang || '').toLowerCase().replace('_', '-');
const nameOf = (v) => String(v?.name || '').replace(/female/gi, '');
const isMaleVoice = (v) => MALE.test(nameOf(v)) || MALE_AR.test(nameOf(v));
export const isFemaleVoice = (v) => (FEMALE.test(v?.name || '') || FEMALE_AR.test(v?.name || '')) && !isMaleVoice(v);

// Région de l'appareil (fr-TN, ar-MA…) : à voix égales, l'accent de la région passe devant ;
// sinon arabe d'Arabie saoudite (arabe standard) et français de France.
function deviceRegions() {
  const langs = typeof navigator !== 'undefined' ? (navigator.languages || [navigator.language]) : [];
  return langs.map((l) => String(l || '').toLowerCase().split(/[-_]/)[1]).filter(Boolean);
}

function score(v, lang) {
  let s = 0;
  if (isFemaleVoice(v)) s += 10;
  else if (isMaleVoice(v)) s -= 10;
  if (/natural|online|neural|premium|enhanced|améliorée|amelioree/i.test(v.name)) s += 3;
  const region = langOf(v).split('-')[1] || '';
  if (region && deviceRegions().includes(region)) s += 2;
  else if (langOf(v) === (lang === 'fr' ? 'fr-fr' : 'ar-sa')) s += 1;
  return s;
}

// Voix d'une langue ('fr' | 'ar'), les plus probablement féminines et naturelles d'abord
export function voicesFor(voices, lang) {
  return (voices || [])
    .filter((v) => langOf(v).startsWith(lang))
    .sort((a, b) => score(b, lang) - score(a, lang) || a.name.localeCompare(b.name));
}

export function pickVoice(voices, lang, preferred = '') {
  const list = voicesFor(voices, lang);
  return (preferred && list.find((v) => v.name === preferred)) || list[0] || null;
}

export function useVoices() {
  const [voices, setVoices] = useState(() => (voiceSupported() ? window.speechSynthesis.getVoices() : []));
  useEffect(() => {
    if (!voiceSupported()) return undefined;
    const synth = window.speechSynthesis;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener?.('voiceschanged', load);
    // Certains navigateurs (Android) donnent la liste en retard, sans événement
    const t = setTimeout(load, 1500);
    return () => {
      synth.removeEventListener?.('voiceschanged', load);
      clearTimeout(t);
    };
  }, []);
  return voices;
}

// ─── Phrases ───────────────────────────────────────────────────────────────────
// « Vitesse » = rapport de boîte. Arabe : السرعة (féminin), ordinaux au féminin.
const FR_ORD = ['', 'première', 'deuxième', 'troisième', 'quatrième', 'cinquième', 'sixième', 'septième', 'huitième'];
const AR_ORD = ['', 'الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة'];

// Guidage professionnel : phrases courtes, l'essentiel seulement (constat éventuel + action).
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Positions du levier en arabe : nom de la position + lettre (lue comme un mot par la voix arabe)
const AR_LEVER = { P: 'الوقوف بي', R: 'الرجوع آر', N: 'الحياد إن', D: 'القيادة دي', S: 'الرياضة إس', M: 'التحكم اليدوي إم' };

/**
 * Message à dire pour { kind, cur, target, reason } :
 *  - up          : monter (cur → target) ; saut de rapport si target ≥ cur + 2 ; reason 'high' = régime trop élevé
 *  - down        : descendre (cur → target), directement si plusieurs rapports ; reason 'low' = régime trop bas
 *  - rpm_high    : régime trop élevé (dernier rapport, ou rapport inconnu)
 *  - auto_lift   : boîte automatique sur un rapport plus court que l'optimal : lever le pied
 *  - softer      : boîte automatique, pied trop lourd
 *  - harsh_accel / harsh_brake : accélération / freinage brusque
 *  - hot         : température moteur élevée
 *  - gear        : rapport engagé (si l'annonce est demandée)
 *  - lever       : nouvelle position du levier (pos) ; park : à l'arrêt en D / N, passer en P ;
 *    neutral_moving : point mort en roulant
 *  - on          : guidage activé
 */
// Panneaux et dangers de la route (lib/roadInfo.js : kind, sub pour les dangers « hazard »)
const HAZARD_LABEL = {
  camera: ['Radar', 'رادار'],
  stop: ['Stop', 'علامة قف'],
  give_way: ['Cédez le passage', 'أفضلية المرور'],
  signals: ['Feux tricolores', 'إشارة ضوئية'],
  crossing: ['Passage piéton', 'ممر الراجلين'],
  rail: ['Passage à niveau', 'معبر السكة الحديدية'],
  bump: ['Ralentisseur', 'مخفّض السرعة'],
  city: ['Entrée d’agglomération', 'دخول المدينة'],
  limit_sign: ['Panneau de limitation', 'علامة تحديد السرعة'],
  curve: ['Virage dangereux', 'منعطف خطير'],
  school: ['Zone scolaire', 'منطقة مدرسية'],
  animals: ['Passage d’animaux', 'عبور الحيوانات'],
  slippery: ['Chaussée glissante', 'طريق زلق'],
  rocks: ['Chutes de pierres', 'تساقط الحجارة'],
  pedestrians: ['Piétons', 'عبور الراجلين'],
  intersection: ['Intersection dangereuse', 'تقاطع خطير'],
  roundabout: ['Giratoire', 'مفترق دائري'],
  toll: ['Péage', 'محطة استخلاص'],
  no_overtaking: ['Dépassement interdit', 'ممنوع التجاوز'],
  hazard: ['Danger', 'خطر']
};
// Variantes : passage à niveau avec / sans barrière, virage à gauche / à droite, ralentisseurs
const SUB_LABEL = {
  'rail:nobarrier': ['Passage à niveau sans barrière', 'معبر سكة حديدية بدون حاجز'],
  'rail:barrier': ['Passage à niveau avec barrières', 'معبر سكة حديدية بحاجز'],
  'curve:left': ['Virage serré à gauche', 'منعطف خطير إلى اليسار'],
  'curve:right': ['Virage serré à droite', 'منعطف خطير إلى اليمين'],
  'bump:table': ['Plateau ralentisseur', 'مخفّض السرعة'],
  'bump:chicane': ['Chicane', 'منعرجات لتخفيض السرعة'],
  'bump:rumble': ['Bandes rugueuses', 'شرائط تخفيض السرعة']
};
// Conseils météo (lib/weather.js weatherAdviceKinds), du plus grave au moins grave
const WEATHER_PHRASE = {
  ice: ['Risque de verglas : prudence, freinez en douceur.', 'خطر الجليد على الطريق: احذر وفرمل بلطف.'],
  storm: ['Orage : prudence, réduisez votre vitesse.', 'عاصفة رعدية: احذر وخفّف السرعة.'],
  snow: ['Neige : roulez doucement et freinez en douceur.', 'ثلوج: قُد ببطء وفرمل بلطف.'],
  rain_heavy: ['Forte pluie : réduisez votre vitesse, risque d’aquaplaning.', 'أمطار غزيرة: خفّف السرعة، خطر الانزلاق المائي.'],
  fog: ['Brouillard : allumez les feux de brouillard et ralentissez.', 'ضباب: شغّل أضواء الضباب وخفّف السرعة.'],
  first_rain: ['Premières pluies : chaussée très glissante. Ralentissez et doublez les distances.', 'أولى الأمطار: الطريق زلق جداً. خفّف السرعة وضاعف مسافة الأمان.'],
  rain: ['Pluie : allumez les feux de croisement et doublez les distances de sécurité.', 'أمطار: شغّل الأضواء المنخفضة وضاعف مسافة الأمان.'],
  wind: ['Vent fort : tenez fermement le volant.', 'رياح قوية: أمسك المقود بثبات.']
};

export function hazardLabel(kind, sub) {
  const l = SUB_LABEL[`${kind}:${sub}`] || HAZARD_LABEL[kind === 'hazard' && sub ? sub : kind] || HAZARD_LABEL.hazard;
  return { fr: l[0], ar: l[1] };
}

export function phraseFor(a) {
  const C = { fr: FR_ORD[a.cur] || '', ar: AR_ORD[a.cur] || '' };
  const T = { fr: FR_ORD[a.target] || '', ar: AR_ORD[a.target] || '' };
  const both = a.cur && a.target;
  const pre = a.reason === 'high'
    ? { fr: 'Régime trop élevé. ', ar: 'دوران المحرك مرتفع. ' }
    : a.reason === 'low' ? { fr: 'Régime trop bas. ', ar: 'دوران المحرك منخفض. ' } : { fr: '', ar: '' };
  switch (a.kind) {
    case 'up':
      if (!both) return { fr: `${pre.fr}Passez le rapport supérieur.`, ar: `${pre.ar}انتقل إلى سرعة أعلى.` };
      return a.target - a.cur >= 2
        ? { fr: `${pre.fr}Saut de rapport : de ${C.fr} en ${T.fr}.`, ar: `${pre.ar}تخطّي سرعة: من ${C.ar} إلى ${T.ar}.` }
        : { fr: `${pre.fr}Passez de ${C.fr} en ${T.fr}.`, ar: `${pre.ar}انتقل من السرعة ${C.ar} إلى ${T.ar}.` };
    case 'down':
      if (!both) return { fr: `${pre.fr}Rétrogradez.`, ar: `${pre.ar}انزل إلى سرعة أدنى.` };
      return a.cur - a.target >= 2
        ? { fr: `${pre.fr}Rétrogradez directement de ${C.fr} en ${T.fr}.`, ar: `${pre.ar}انزل مباشرة من السرعة ${C.ar} إلى ${T.ar}.` }
        : { fr: `${pre.fr}Rétrogradez de ${C.fr} en ${T.fr}.`, ar: `${pre.ar}انزل من السرعة ${C.ar} إلى ${T.ar}.` };
    case 'rpm_high':
      return { fr: 'Régime trop élevé.', ar: 'دوران المحرك مرتفع.' };
    case 'auto_lift':
      return { fr: `Levez le pied : passage en ${T.fr}.`, ar: `ارفع قدمك قليلاً: الانتقال إلى السرعة ${T.ar}.` };
    case 'softer':
      return { fr: 'Accélération trop forte. Levez le pied.', ar: 'تسارع قوي. ارفع قدمك قليلاً.' };
    case 'harsh_accel':
      return { fr: 'Accélération brusque.', ar: 'تسارع مفاجئ.' };
    case 'harsh_brake':
      return { fr: 'Freinage brusque.', ar: 'فرملة مفاجئة.' };
    case 'hot':
      return { fr: 'Attention : température moteur élevée.', ar: 'تنبيه: حرارة المحرك مرتفعة.' };
    case 'gear':
      return { fr: `${cap(C.fr)}.`, ar: `السرعة ${C.ar}.` };
    case 'lever':
      return { fr: `Position ${a.pos}.`, ar: `وضع ${AR_LEVER[a.pos] || a.pos}.` };
    case 'park':
      return { fr: 'Véhicule à l’arrêt : passez en P.', ar: 'السيارة متوقفة: ضع ناقل الحركة على وضع الوقوف بي.' };
    case 'neutral_moving':
      return { fr: 'Point mort en roulant : passez en D.', ar: 'لا تسر على الوضع المحايد: ضع ناقل الحركة على وضع القيادة دي.' };
    case 'limit':
      return a.wet
        ? { fr: `Pluie : vitesse limitée à ${a.limit}.`, ar: `أمطار: السرعة المحددة ${a.limit}.` }
        : { fr: `Vitesse limitée à ${a.limit}.`, ar: `السرعة المحددة ${a.limit}.` };
    case 'wet_speed':
      return a.limit
        ? { fr: `Chaussée mouillée : vitesse limitée à ${a.limit}. Ralentissez.`, ar: `الطريق مبلل: السرعة المحددة ${a.limit}. خفّف السرعة.` }
        : { fr: 'Chaussée mouillée : réduisez votre vitesse.', ar: 'الطريق مبلل: خفّف السرعة.' };
    case 'weather': {
      if (a.sub === 'rain_soon') {
        return a.min
          ? { fr: `Pluie attendue dans ${a.min} minutes.`, ar: `أمطار متوقعة خلال ${a.min} دقيقة.` }
          : { fr: 'Pluie attendue bientôt.', ar: 'أمطار متوقعة قريباً.' };
      }
      const w = WEATHER_PHRASE[a.sub] || WEATHER_PHRASE.rain;
      return { fr: w[0], ar: w[1] };
    }
    case 'over':
      return { fr: `Vitesse excessive : limitée à ${a.limit}. Ralentissez.`, ar: `سرعة زائدة. السرعة المحددة ${a.limit}. خفّف السرعة.` };
    case 'slow':
      return { fr: 'Vitesse trop basse : accélérez.', ar: 'السرعة منخفضة جداً. زِد السرعة.' };
    case 'hazard': {
      const L = hazardLabel(a.hazard, a.sub);
      const tail = a.hazard === 'camera' && a.limit
        ? { fr: `, limité à ${a.limit}`, ar: `، السرعة المحددة ${a.limit}` } : { fr: '', ar: '' };
      return a.dist >= 50
        ? { fr: `${L.fr} dans ${a.dist} mètres${tail.fr}.`, ar: `${L.ar} بعد ${a.dist} متر${tail.ar}.` }
        : { fr: `${L.fr}${tail.fr}.`, ar: `${L.ar}${tail.ar}.` };
    }
    case 'on':
      return { fr: 'Guidage vocal activé.', ar: 'تم تفعيل التوجيه الصوتي.' };
    default:
      return { fr: '', ar: '' };
  }
}

// ─── Lecture ───────────────────────────────────────────────────────────────────
let speakingUntil = 0;
let speakingPriority = 0;
let generation = 0;   // les fins de lecture d'un message coupé ne comptent pas pour le suivant
export const isSpeaking = () => Date.now() < speakingUntil;
// Priorité du message en cours : 1 conseil de conduite (éco, levier), 2 sécurité (vitesse, danger)
export const currentPriority = () => (isSpeaking() ? speakingPriority : 0);

// Dit le message dans la ou les langues choisies (français puis arabe). Coupe ce qui était en
// cours : le conseil le plus récent compte. Sans voix arabe installée, l'arabe n'est pas lu
// (une voix française lirait l'arabe de travers). Renvoie le nombre de phrases lancées.
// priority : un message ne coupe jamais un message plus prioritaire en cours (renvoie 0).
export function speakMessage(msg, s = getVoiceSettings(), priority = 1) {
  if (!voiceSupported() || !msg) return 0;
  if (priority < currentPriority()) return 0;
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  const parts = [];
  if (s.lang !== 'ar' && msg.fr) parts.push(['fr', msg.fr, s.voiceFr]);
  if (s.lang !== 'fr' && msg.ar) parts.push(['ar', msg.ar, s.voiceAr]);

  synth.cancel();
  const gen = ++generation;
  let left = 0;
  const done = () => {
    left -= 1;
    if (left <= 0 && gen === generation) speakingUntil = 0;
  };
  parts.forEach(([lang, text, preferred]) => {
    const v = pickVoice(voices, lang, preferred);
    if (!v && voices.length) return;
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = v ? v.lang : (lang === 'fr' ? 'fr-FR' : 'ar-SA');
    if (v) u.voice = v;
    // Voix choisie automatiquement mais pas reconnue comme féminine : un peu plus aiguë
    u.pitch = !v || preferred || isFemaleVoice(v) ? 1 : 1.15;
    u.rate = lang === 'ar' ? 1.05 : 1.12;   // débit vif : consigne courte, dite vite
    u.onend = done;
    u.onerror = done;
    left += 1;
    synth.speak(u);
  });
  // Garde-fou : certains navigateurs n'envoient pas toujours la fin de lecture
  speakingUntil = left ? Date.now() + 9000 : 0;
  speakingPriority = left ? priority : 0;
  return left;
}

export function stopSpeaking() {
  generation += 1;
  if (voiceSupported()) window.speechSynthesis.cancel();
  speakingUntil = 0;
}
