import React from 'react';
import { fmtNum, hasNum } from '../lib/pids';

// Freinages du trajet, comptés par le boîtier ESP32 (obd-firmware/src/brake.cpp) depuis le
// démarrage du moteur, remis à zéro au démarrage suivant :
//  - ralentissement d'après la vitesse, sur toutes les voitures : freinage dès 1,5 m/s² pied levé
//    (plus que le frein moteur seul), brusque dès 3,5 m/s² (BRAKE_* dans config.h) ;
//  - contacteur de frein quand la voiture le donne : lecture constructeur réglée sur la page
//    /setup du boîtier (« bsig »). Rien de tout cela ne part à Warsha.
const HARSH = 3.5;        // BRAKE_HARSH (m/s²)
const START = 1.5;        // BRAKE_DECEL

const SWITCH_ERR = {
  2: 'refusée par le calculateur (identifiant inconnu, ou session de diagnostic nécessaire)',
  3: 'sans réponse (autre calculateur ?)',
  4: 'impossible sur cette voiture ou cet adaptateur (K-Line, ou adaptateur sans filtre ATCRA)'
};

// Seuil écrit dans une phrase : « 3,5 »
function frNum(v) {
  return Number(v).toFixed(1).replace('.', ',');
}

// 1 m/s² = 3,6 km/h perdus par seconde
function perSecond(ms2) {
  return `${(Number(ms2) * 3.6).toFixed(0)} km/h perdus par seconde`;
}

// « [0] 01  [1] 00 » : octets de la réponse, numérotés comme sur la page du boîtier
function rawBytes(hex) {
  return (String(hex || '').match(/../g) || []).map((h, i) => `[${i}] ${h}`).join('  ');
}

function Stat({ label, value, unit, sub, color }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={{ fontSize: '1.2rem', color }}>
        {value} {unit && <small style={{ fontSize: '0.6em' }}>{unit}</small>}
      </div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export default function BrakeCard({ liveData }) {
  const d = liveData || {};
  const supported = hasNum(d.bk_n);   // null : boîtier sans comptage des freinages
  const sig = d.bsig || '';
  const pedalKnown = d.bk_on === 0 || d.bk_on === 1;
  const running = d.engine_running !== false;
  const count = supported ? Number(d.bk_n) : 0;
  const hard = Number(d.bk_hard) || 0;
  const setupUrl = d.ip ? `http://${d.ip}/setup` : '';

  let badge;
  if (!liveData) badge = { cls: 'warn', text: 'En attente' };
  else if (!supported) badge = { cls: 'warn', text: 'Boîtier à mettre à jour' };
  else if (pedalKnown) badge = { cls: 'ok', text: 'Contacteur + vitesse' };
  else badge = { cls: 'ok', text: 'Vitesse seule' };

  // Ce qui se passe maintenant
  let now = '—';
  let nowColor;
  let nowSub = '';
  if (!running) {
    now = 'Moteur arrêté';
  } else if (d.bk_on === 1) {
    now = 'Pédale appuyée';
    nowColor = 'var(--red)';
    nowSub = hasNum(d.decel) && Number(d.decel) > 0 ? `Ralentit de ${fmtNum(d.decel, 1)} m/s²` : '';
  } else if (hasNum(d.decel)) {
    const a = Number(d.decel);
    if (a >= 0.3) {
      now = `Ralentit ${fmtNum(a, 1)}`;
      nowColor = a >= HARSH ? 'var(--red)' : a >= START ? 'var(--orange)' : undefined;
      nowSub = perSecond(a);
    } else if (a <= -0.3) {
      now = 'Accélère';
    } else {
      now = 'Vitesse stable';
    }
  }

  // Contacteur de frein : réglage et dernière lecture
  let switchText;
  if (!sig) {
    switchText = (
      <>
        Contacteur de frein non réglé : les freinages sont comptés d’après la vitesse seule (un appui
        léger sans ralentissement net n’est pas vu). Il se règle sur la page du boîtier
        {setupUrl ? <> (<a href={setupUrl} target="_blank" rel="noreferrer">{setupUrl}</a>, même réseau Wi-Fi)</> : ''},
        carte « Contacteur de frein ».
      </>
    );
  } else if (!d.bk_st) {
    switchText = <>Contacteur <code>{sig}</code> : pas encore lu (voiture connectée, contact mis ?).</>;
  } else if (d.bk_st !== 1) {
    switchText = (
      <>
        Contacteur <code>{sig}</code> : lecture {SWITCH_ERR[d.bk_st]}. Les freinages sont comptés d’après
        la vitesse seule.
      </>
    );
  } else if (!pedalKnown) {
    switchText = (
      <>
        Contacteur <code>{sig}</code> : réponse <code>{rawBytes(d.bk_raw) || 'vide'}</code>. Contact mis,
        appuyez puis relâchez la pédale : l’octet qui change et son bit se règlent sur la page du boîtier
        (ex. <code>{sig}:0:01</code>).
      </>
    );
  } else {
    switchText = (
      <>
        Contacteur <code>{sig}</code> lu : pédale <strong>{d.bk_on ? 'appuyée' : 'relâchée'}</strong>
        {' '}(réponse <code>{rawBytes(d.bk_raw)}</code>).
      </>
    );
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🛑 Freinages du trajet</div>
        <span className={`card-badge ${badge.cls}`}>{badge.text}</span>
      </div>

      {!liveData ? (
        <div style={{ fontSize: '0.82rem', color: 'var(--text3)' }}>En attente du boîtier.</div>
      ) : !supported ? (
        <div style={{ fontSize: '0.82rem', color: 'var(--text3)' }}>
          Le boîtier n’envoie pas encore les freinages : flashez la nouvelle version du firmware
          (comptage des freinages et contacteur de frein).
        </div>
      ) : (
        <>
          <div className="stats-row" style={{ marginBottom: 10 }}>
            <Stat label="Freinages" value={count} sub="depuis le démarrage du moteur" />
            <Stat
              label="Brusques"
              value={hard}
              color={hard > 0 ? 'var(--red)' : 'var(--green)'}
              sub={`dès ${frNum(HARSH)} m/s² (${frNum(HARSH * 3.6)} km/h perdus en 1 s)`}
            />
            <Stat
              label="Dernier freinage"
              value={count > 0 ? fmtNum(d.bk_max, 1) : '—'}
              unit={count > 0 && hasNum(d.bk_max) ? 'm/s² max' : ''}
              color={hasNum(d.bk_max) && Number(d.bk_max) >= HARSH ? 'var(--red)' : undefined}
              sub={count === 0
                ? 'Aucun freinage pour l’instant'
                : [hasNum(d.bk_max) ? perSecond(d.bk_max) : '', d.bk_ms > 0 ? `${(d.bk_ms / 1000).toFixed(1)} s` : '']
                  .filter(Boolean).join(' · ')}
            />
            <Stat label="Maintenant" value={now} unit={now.startsWith('Ralentit') ? 'm/s²' : ''} color={nowColor} sub={nowSub} />
          </div>

          <div style={{ fontSize: '0.8rem', color: 'var(--text2)', lineHeight: 1.5, marginBottom: 8 }}>
            {switchText}
          </div>

          <div style={{ fontSize: '0.74rem', color: 'var(--text3)', lineHeight: 1.5 }}>
            Comptés par le boîtier à chaque lecture de la vitesse (environ chaque seconde), remis à zéro au
            démarrage du moteur. Sans contacteur : freinage dès {frNum(START)} m/s² de ralentissement pied levé
            (plus que le frein moteur seul). Avec contacteur : de l’appui au relâchement, ou jusqu’à
            l’arrêt ; un appui court entre deux lectures n’est compté que s’il est brusque.
          </div>
        </>
      )}
    </div>
  );
}
