import { useEffect, useState } from 'react';

// Guidage vocal du mode économique : voix du navigateur (Web Speech API, sans serveur ni
// abonnement). Voix féminine française et / ou arabe, choisie parmi celles installées sur le
// téléphone ou le PC ; le choix reste sur cet appareil.

export const ECO_MODE_KEY = 'ecoMode';   // mode économique affiché (EcoDriveCard) : 'on' | 'off'
const KEY = 'ecoVoice';
const DEFAULTS = { on: false, lang: 'both', gearCalls: true, voiceFr: '', voiceAr: '' };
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
    try {
      cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {
      cache = { ...DEFAULTS };
    }
    if (!LANG_CHOICES.some(([k]) => k === cache.lang)) cache.lang = DEFAULTS.lang;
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

/**
 * Message à dire pour un conseil { kind, cur, target } :
 *  - gear   : rapport engagé (cur)
 *  - up     : monter (cur → target), ou sans numéro si le rapport engagé est inconnu
 *  - down   : descendre (cur → target), idem
 *  - softer : accélérer plus doucement (boîte automatique ou forte charge)
 *  - ok     : régime / conduite économique, après un conseil suivi
 *  - on     : guidage activé
 */
export function phraseFor(a) {
  const now = (lang) => (a.cur ? (lang === 'fr' ? `Vous êtes en ${FR_ORD[a.cur]}. ` : `أنت في السرعة ${AR_ORD[a.cur]}. `) : '');
  switch (a.kind) {
    case 'gear':
      return { fr: `Vous êtes en ${FR_ORD[a.cur]}.`, ar: `أنت في السرعة ${AR_ORD[a.cur]}.` };
    case 'up':
      return a.target
        ? { fr: `${now('fr')}Passez en ${FR_ORD[a.target]}.`, ar: `${now('ar')}غيّر إلى السرعة ${AR_ORD[a.target]}.` }
        : { fr: 'Passez la vitesse supérieure.', ar: 'غيّر إلى سرعة أعلى.' };
    case 'down':
      return a.target
        ? { fr: `${now('fr')}Rétrogradez en ${FR_ORD[a.target]}.`, ar: `${now('ar')}غيّر إلى السرعة ${AR_ORD[a.target]}.` }
        : { fr: 'Rétrogradez.', ar: 'غيّر إلى سرعة أدنى.' };
    case 'softer':
      return { fr: 'Accélérez plus doucement.', ar: 'خفّف الضغط على دواسة الوقود.' };
    case 'ok':
      return { fr: 'Conduite économique, très bien.', ar: 'قيادة اقتصادية، ممتاز.' };
    case 'on':
      return { fr: 'Guidage vocal activé.', ar: 'تم تفعيل التوجيه الصوتي.' };
    default:
      return { fr: '', ar: '' };
  }
}

// ─── Lecture ───────────────────────────────────────────────────────────────────
let speakingUntil = 0;
let generation = 0;   // les fins de lecture d'un message coupé ne comptent pas pour le suivant
export const isSpeaking = () => Date.now() < speakingUntil;

// Dit le message dans la ou les langues choisies (français puis arabe). Coupe ce qui était en
// cours : le conseil le plus récent compte. Sans voix arabe installée, l'arabe n'est pas lu
// (une voix française lirait l'arabe de travers). Renvoie le nombre de phrases lancées.
export function speakMessage(msg, s = getVoiceSettings()) {
  if (!voiceSupported() || !msg) return 0;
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
    u.rate = lang === 'ar' ? 0.95 : 1;
    u.onend = done;
    u.onerror = done;
    left += 1;
    synth.speak(u);
  });
  // Garde-fou : certains navigateurs n'envoient pas toujours la fin de lecture
  speakingUntil = left ? Date.now() + 9000 : 0;
  return left;
}

export function stopSpeaking() {
  generation += 1;
  if (voiceSupported()) window.speechSynthesis.cancel();
  speakingUntil = 0;
}
