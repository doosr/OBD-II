import React from 'react';
import { Play, Volume2, VolumeX } from 'lucide-react';
import {
  LANG_CHOICES, isFemaleVoice, phraseFor, pickVoice, speakMessage,
  useVoiceSettings, useVoices, voiceSupported, voicesFor
} from '../lib/voice';

// Réglages du guidage vocal (carte Mode économique). La lecture elle-même tourne dans
// hooks/useEcoVoice.js, sur toutes les pages.
const note = { fontSize: '0.74rem', color: 'var(--text3)', lineHeight: 1.5 };
const warn = { ...note, color: 'var(--orange)' };

export default function EcoVoiceControls({ automatic }) {
  const [s, set] = useVoiceSettings();
  const voices = useVoices();

  if (!voiceSupported()) {
    return <div style={{ ...note, marginTop: 10 }}>Guidage vocal non disponible sur ce navigateur.</div>;
  }

  const needFr = s.lang !== 'ar';
  const needAr = s.lang !== 'fr';
  const fr = voicesFor(voices, 'fr');
  const ar = voicesFor(voices, 'ar');
  const autoFr = pickVoice(voices, 'fr');
  const autoAr = pickVoice(voices, 'ar');
  const usedFr = pickVoice(voices, 'fr', s.voiceFr);
  const usedAr = pickVoice(voices, 'ar', s.voiceAr);

  function toggle() {
    const on = !s.on;
    set({ on });
    // Phrase dite dans le clic : sur iPhone, la voix ne marche qu'après un geste de l'utilisateur
    if (on) speakMessage(phraseFor({ kind: 'on' }), { ...s, on });
  }

  function test() {
    speakMessage(phraseFor(automatic ? { kind: 'softer' } : { kind: 'up', cur: 3, target: 4 }), s);
  }

  function voiceSelect(list, auto, field) {
    return (
      <select className="field-control" value={s[field]} onChange={(e) => set({ [field]: e.target.value })}>
        <option value="">Automatique{auto ? ` — ${auto.name}` : ''}</option>
        {list.map((v) => (
          <option key={`${v.name}|${v.lang}`} value={v.name}>
            {v.name} ({v.lang}){isFemaleVoice(v) ? ' ♀' : ''}
          </option>
        ))}
      </select>
    );
  }

  const noVoices = voices.length === 0;
  const notFemale = [needFr && !s.voiceFr && usedFr, needAr && !s.voiceAr && usedAr].filter((v) => v && !isFemaleVoice(v));

  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
          {s.on ? <Volume2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> : <VolumeX size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />}
          Guidage vocal (voix féminine)
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="topbar-btn" onClick={test} title="Écouter un exemple">
            <Play size={13} style={{ verticalAlign: '-2px' }} /> Tester
          </button>
          <button className={`topbar-btn${s.on ? ' active' : ''}`} onClick={toggle}>
            {s.on ? 'Couper la voix' : 'Activer la voix'}
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginTop: 10 }}>
        <div>
          <label className="field-label">Langue</label>
          <select className="field-control" value={s.lang} onChange={(e) => set({ lang: e.target.value })}>
            {LANG_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        {needFr && fr.length > 0 && (
          <div>
            <label className="field-label">Voix française</label>
            {voiceSelect(fr, autoFr, 'voiceFr')}
          </div>
        )}
        {needAr && ar.length > 0 && (
          <div>
            <label className="field-label">Voix arabe</label>
            {voiceSelect(ar, autoAr, 'voiceAr')}
          </div>
        )}
      </div>

      {!automatic && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.84rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={s.gearCalls} onChange={(e) => set({ gearCalls: e.target.checked })} />
          Dire aussi le rapport engagé à chaque changement (« Vous êtes en troisième »)
        </label>
      )}

      <div style={{ ...note, marginTop: 8 }}>
        {automatic
          ? 'Boîte automatique : la voix dit « Accélérez plus doucement » quand il le faut, puis « Conduite économique ».'
          : (
            <>
              La voix dit le rapport engagé et le rapport à prendre : « Vous êtes en troisième. Passez en quatrième. »
              {' '}/{' '}<bdi dir="rtl" lang="ar">« أنت في السرعة الثالثة. غيّر إلى السرعة الرابعة. »</bdi>
            </>
          )}
        {' '}Elle parle sur toutes les pages tant que le site reste ouvert à l’écran (l’écran reste allumé pendant le guidage).
      </div>

      {!noVoices && needAr && ar.length === 0 && (
        <div style={{ ...warn, marginTop: 6 }}>
          Aucune voix arabe sur cet appareil : l’arabe n’est pas lu. Windows : Paramètres › Heure et langue › Voix ›
          Ajouter des voix › Arabe. Android : Paramètres › Synthèse vocale › Google › installer l’arabe.
          Microsoft Edge propose aussi des voix arabes en ligne.
        </div>
      )}
      {!noVoices && needFr && fr.length === 0 && (
        <div style={{ ...warn, marginTop: 6 }}>
          Aucune voix française sur cet appareil : le français n’est pas lu. Ajoutez la voix française dans les
          réglages de synthèse vocale du téléphone ou du PC.
        </div>
      )}
      {notFemale.length > 0 && (
        <div style={{ ...warn, marginTop: 6 }}>
          Pas de voix féminine reconnue pour {notFemale.map((v) => v.name).join(', ')} : choisissez une voix marquée ♀
          dans la liste, ou ajoutez une voix féminine dans les réglages de l’appareil.
        </div>
      )}
    </div>
  );
}
