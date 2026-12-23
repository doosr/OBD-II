import React, { useState } from 'react';
import { Leaf } from 'lucide-react';
import { fmtNum, hasNum } from '../lib/pids';
import { ECO_MODE_KEY } from '../lib/voice';
import EcoVoiceControls from './EcoVoiceControls';

// Éco-conduite : conseil calculé par le boîtier Diaginov (obd-firmware/src/eco_drive.cpp)
// d'après le régime, la charge, le papillon, la vitesse et le carburant.
//  - Boîte manuelle : monter / descendre un rapport, et rapport conseillé selon la vitesse
//    et le nombre de rapports de la voiture (4 à 7).
//  - Boîte automatique : la boîte choisit le rapport ; conseil sur l'accélérateur.
// Boîte et nombre de rapports se choisissent avec le véhicule (onglet Véhicule).
// Le mode économique (affichage) se règle ici et reste sur cet appareil, comme le guidage vocal
// (EcoVoiceControls ; la lecture tourne dans hooks/useEcoVoice.js, sur toutes les pages).
const ADVICE = {
  up: { text: '▲ Passez la vitesse supérieure', color: 'var(--green)' },
  down: { text: '▼ Rétrogradez', color: 'var(--orange)' },
  softer: { text: 'Accélérez plus doucement', color: 'var(--orange)' },
  ok: { text: '✓ Régime économique', color: 'var(--cyan)' }
};

// Même tableau que le boîtier (config.h, ECO_GEAR_SPEEDS_4…7) : km/h dès lesquels 2e, 3e…
export const GEAR_SPEEDS = {
  4: [20, 35, 55],
  5: [15, 30, 45, 60],
  6: [15, 30, 45, 60, 75],
  7: [15, 30, 45, 60, 75, 90]
};
export const DEFAULT_GEARS = 5;   // ECO_GEARS_DEFAULT

const STORAGE_KEY = ECO_MODE_KEY;

function gearLabel(g) {
  return g === 1 ? '1re' : `${g}e`;
}

export function gearsOf(n) {
  const g = Number(n);
  if (!(g >= 4)) return DEFAULT_GEARS;
  return Math.min(g, 7);
}

export default function EcoDriveCard({ liveData }) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem(STORAGE_KEY) !== 'off');

  function toggle() {
    const next = !enabled;
    setEnabled(next);
    localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off');
  }

  const d = liveData || {};
  const automatic = d.gearbox === 'auto' || d.gearbox === 'cvt';   // CVT : la boîte choisit aussi
  const gears = gearsOf(d.gears);
  const gearsKnown = Number(d.gears) >= 4;
  const advice = d.eco_shift === 'ok' && automatic
    ? { ...ADVICE.ok, text: '✓ Conduite économique' }
    : ADVICE[d.eco_shift];
  const diesel = Boolean(d.diesel) || d.fuel === 'diesel';
  const moving = hasNum(d.speed) && Number(d.speed) >= 5;

  let status;
  if (!liveData) status = 'En attente du boîtier';
  else if (d.engine_running === false) status = 'Moteur arrêté';
  else if (!moving) status = 'À l’arrêt';
  else status = 'Conseil indisponible (charge moteur non lue, ou boîtier à mettre à jour)';

  const speeds = GEAR_SPEEDS[gears].map((s, i) => `${gearLabel(i + 2)} dès ${s}`).join(', ');

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Leaf size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          {automatic ? 'Mode économique — boîte automatique' : 'Mode économique — changement de vitesse'}
        </div>
        <button className="topbar-btn" onClick={toggle}>
          {enabled ? 'Désactiver' : 'Activer'}
        </button>
      </div>

      {!enabled ? (
        <div style={{ fontSize: '0.82rem', color: 'var(--text3)' }}>
          {automatic
            ? 'Mode économique désactivé : activez-le pour savoir quand accélérer plus doucement.'
            : 'Mode économique désactivé : activez-le pour savoir quand monter ou descendre un rapport.'}
        </div>
      ) : (
        <>
          <div
            style={{
              textAlign: 'center',
              padding: '14px 10px',
              borderRadius: 12,
              background: 'var(--bg3)',
              border: `1px solid ${advice ? advice.color : 'var(--border)'}`,
              marginBottom: 12
            }}
          >
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: advice ? advice.color : 'var(--text3)' }}>
              {advice ? advice.text : status}
            </div>
            {advice && !automatic && d.eco_gear > 0 && (
              <div style={{ marginTop: 6, fontSize: '0.95rem', color: 'var(--text2)' }}>
                Rapport conseillé : <strong>{gearLabel(d.eco_gear)} ou plus</strong> à {fmtNum(d.speed)} km/h
              </div>
            )}
          </div>

          <div className="stats-row" style={{ marginBottom: 10 }}>
            <div className="stat-card">
              <div className="stat-label">Régime</div>
              <div className="stat-value" style={{ fontSize: '1.2rem' }}>{fmtNum(d.rpm)} <small style={{ fontSize: '0.6em' }}>tr/min</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Vitesse</div>
              <div className="stat-value" style={{ fontSize: '1.2rem' }}>{fmtNum(d.speed)} <small style={{ fontSize: '0.6em' }}>km/h</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Charge moteur</div>
              <div className="stat-value" style={{ fontSize: '1.2rem' }}>{fmtNum(d.load)} <small style={{ fontSize: '0.6em' }}>%</small></div>
            </div>
          </div>

          <div style={{ fontSize: '0.74rem', color: 'var(--text3)', lineHeight: 1.5 }}>
            {automatic ? (
              <>
                Boîte automatique : elle choisit le rapport. « Accélérez plus doucement » au-dessus de
                {diesel ? ' 2 500' : ' 3 000'} tr/min avec forte charge ({diesel ? 'diesel' : 'essence'}) : un pied
                plus léger laisse la boîte monter plus tôt les rapports.
              </>
            ) : (
              <>
                {diesel ? 'Diesel' : 'Essence'} : ▲ au-dessus de {diesel ? '2 000' : '2 500'} tr/min
                ({diesel ? '2 800' : '3 500'} en forte accélération), ▼ sous {diesel ? '1 100' : '1 300'} tr/min quand le
                moteur peine. Boîte {gears} vitesses{gearsKnown ? '' : ' (par défaut — à régler dans l’onglet Véhicule)'} :
                {' '}{speeds} km/h.
              </>
            )}
          </div>
        </>
      )}

      {/* Guidage vocal : son propre bouton, indépendant de l'affichage ci-dessus */}
      <EcoVoiceControls automatic={automatic} />
    </div>
  );
}
