import React from 'react';
import { Play, Volume2, VolumeX } from 'lucide-react';
import {
  LANG_CHOICES, VOICE_EXAMPLES, isFemaleVoice, phraseFor, pickVoice, setLastSpoken, speakMessage,
  useLastSpoken, useVoiceSettings, useVoices, voiceSupported, voicesFor
} from '../lib/voice';
import { PARK_AFTER_CHOICES } from '../hooks/useEcoVoice';

// Réglages du guidage vocal, partagés par les cartes Mode économique (complet) et Rapport engagé &
// performances (compact : activer, tester, langue). La lecture tourne dans hooks/useEcoVoice.js,
// sur toutes les pages.
const note = { fontSize: '0.74rem', color: 'var(--text3)', lineHeight: 1.5 };
const warn = { ...note, color: 'var(--orange)' };
let exampleIndex = 0;   // « Tester » : un exemple différent à chaque clic

export default function EcoVoiceControls({ automatic, compact = false }) {
  const [s, set] = useVoiceSettings();
  const voices = useVoices();
  const last = useLastSpoken();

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

  function say(msg, settings = s) {
    if (speakMessage(msg, settings)) setLastSpoken(msg);
  }

  function toggle() {
    const on = !s.on;
    set({ on });
    // Phrase dite dans le clic : sur iPhone, la voix ne marche qu'après un geste de l'utilisateur
    if (on) say(phraseFor({ kind: 'on' }), { ...s, on });
  }

  function test() {
    const list = automatic ? VOICE_EXAMPLES.auto : VOICE_EXAMPLES.manual;
    say(phraseFor(list[exampleIndex % list.length]));
    exampleIndex += 1;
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
  const langSelect = (
    <select className="field-control" style={compact ? { width: 'auto', padding: '6px 10px' } : undefined} value={s.lang} onChange={(e) => set({ lang: e.target.value })}>
      {LANG_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </select>
  );

  // Boîte automatique : rappel « passez en P » à l'arrêt en D / N (levier lu), et annonce du levier
  const parkLabel = (sec) => (sec === 0 ? 'Désactivé' : sec < 60 ? `après ${sec} s` : `après ${sec / 60} min`);
  const parkSelect = (
    <select
      className="field-control"
      style={compact ? { width: 'auto', padding: '6px 10px' } : { width: 'auto' }}
      value={Number(s.parkAfter) || 0}
      onChange={(e) => set({ parkAfter: Number(e.target.value) })}
      title="Voiture arrêtée, moteur en marche, levier en D ou N : la voix dit « Véhicule à l’arrêt : passez en P »"
    >
      {PARK_AFTER_CHOICES.map((sec) => <option key={sec} value={sec}>{compact ? `Rappel P : ${parkLabel(sec).toLowerCase()}` : parkLabel(sec)}</option>)}
    </select>
  );

  const lastLine = last && (last.fr || last.ar) && (
    <div style={{ ...note, marginTop: 8, color: 'var(--text2)' }}>
      🔊 {s.lang !== 'ar' && last.fr ? `« ${last.fr} »` : ''}
      {s.lang === 'both' && last.fr && last.ar ? ' / ' : ''}
      {s.lang !== 'fr' && last.ar ? <bdi dir="rtl" lang="ar">« {last.ar} »</bdi> : ''}
    </div>
  );

  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
          {s.on ? <Volume2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> : <VolumeX size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />}
          Guidage vocal
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {compact && automatic && parkSelect}
          {compact && langSelect}
          <button className="topbar-btn" onClick={test} title="Écouter un exemple (un différent à chaque clic)">
            <Play size={13} style={{ verticalAlign: '-2px' }} /> Tester
          </button>
          <button className={`topbar-btn${s.on ? ' active' : ''}`} onClick={toggle}>
            {s.on ? 'Couper la voix' : 'Activer la voix'}
          </button>
        </div>
      </div>

      {compact ? (
        <div style={{ ...note, marginTop: 8 }}>
          Guidage court, l’essentiel seulement :
          {automatic
            ? ' « Levez le pied : passage en quatrième », « Accélération trop forte », conduite brusque, température moteur.'
            : ' « Passez de troisième en quatrième », « Saut de rapport : de deuxième en quatrième », « Régime trop bas / trop élevé », conduite brusque, température moteur.'}
          {automatic ? ' Levier : « Position D », et « Véhicule à l’arrêt : passez en P » à l’arrêt prolongé en D ou N.' : ''}
          {' '}Mêmes réglages que la carte Mode économique (Vue d’ensemble), où se choisit la voix.
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginTop: 10 }}>
            <div>
              <label className="field-label">Langue</label>
              {langSelect}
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

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.84rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={s.alerts !== false} onChange={(e) => set({ alerts: e.target.checked })} />
            Alertes : accélération / freinage brusque, température moteur élevée
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(s.gearCalls)} onChange={(e) => set({ gearCalls: e.target.checked })} />
            Annoncer aussi le rapport engagé à chaque changement (« Troisième. »)
          </label>

          {automatic && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: '0.84rem' }}>
                <span>Arrêt prolongé en D ou N, moteur en marche — « Véhicule à l’arrêt : passez en P » :</span>
                {parkSelect}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={s.leverCalls !== false} onChange={(e) => set({ leverCalls: e.target.checked })} />
                Annoncer la position du levier à chaque changement (« Position D », « Position P »)
              </label>
              <div style={{ ...note, marginTop: 4 }}>
                Avec la lecture du levier (VW / Audi / Škoda / Seat DSG : ligne « Levier » de la carte Rapport engagé).
                Alerte aussi « Point mort en roulant : passez en D ».
              </div>
            </div>
          )}

          <div style={{ ...note, marginTop: 8 }}>
            Guidage professionnel, l’essentiel seulement.{' '}
            {automatic ? (
              <>
                Boîte automatique : « Levez le pied : passage en quatrième » quand elle garde un rapport plus court
                que la vitesse optimale, « Accélération trop forte. Levez le pied. »
              </>
            ) : (
              <>
                Boîte manuelle : « Passez de troisième en quatrième », « Régime trop bas. Rétrogradez de troisième
                en deuxième », « Saut de rapport : de deuxième en quatrième », « Régime trop élevé ».
                <div dir="rtl" lang="ar" style={{ textAlign: 'left', margin: '2px 0' }}>
                  « تخطّي سرعة: من الثانية إلى الرابعة. » — « دوران المحرك منخفض. انزل من السرعة الثالثة إلى الثانية. »
                </div>
              </>
            )}
            {' '}Alertes : « Accélération brusque », « Freinage brusque », « Attention : température moteur élevée ».
            Pas de saut de rapport en forte accélération. La voix parle sur toutes les pages tant que le site
            reste ouvert à l’écran (l’écran reste allumé pendant le guidage).
          </div>
        </>
      )}

      {lastLine}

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
      {!compact && notFemale.length > 0 && (
        <div style={{ ...warn, marginTop: 6 }}>
          Pas de voix féminine reconnue pour {notFemale.map((v) => v.name).join(', ')} : choisissez une voix marquée ♀
          dans la liste, ou ajoutez une voix féminine dans les réglages de l’appareil.
        </div>
      )}
    </div>
  );
}
