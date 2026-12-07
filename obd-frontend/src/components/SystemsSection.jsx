import React from 'react';
import { MONITOR_KEYS, monitorLabels } from '../lib/health';
import ModulesCard from './ModulesCard';

const ICONS = { sys_mis: '🔥', sys_cat: '♻️', sys_o2: '💨', sys_egr: '🌪️', sys_evap: '💧', sys_air: '🌬️' };
const ICONS_DIESEL = { ...ICONS, sys_evap: '🧱', sys_air: '🌀' };

export default function SystemsSection({ liveData, activeVehicle, onSendCommand, clearState, notify }) {
  const labels = monitorLabels(liveData);
  const icons = liveData?.diesel ? ICONS_DIESEL : ICONS;
  const readyCount = MONITOR_KEYS.filter((k) => liveData?.[k] !== false).length;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div className="card-title">🔬 Moniteurs de Préparation OBD-II</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {liveData && (
              <span className={`card-badge ${liveData.mil ? 'error' : 'ok'}`}>
                Voyant moteur {liveData.mil ? 'allumé' : 'éteint'}
              </span>
            )}
            <span className={`card-badge ${readyCount === 6 ? 'ok' : 'warn'}`}>{readyCount} / 6 prêts</span>
          </div>
        </div>
        {liveData && (
          <div style={{ fontSize: '0.76rem', color: 'var(--text3)', marginBottom: 12 }}>
            {liveData.diesel ? 'Moteur diesel' : 'Moteur essence'} ·{' '}
            {liveData.readiness_known
              ? 'état lu dans le calculateur (mode 01 PID 01)'
              : 'estimé d’après les codes défaut (PID 01 non disponible)'}
          </div>
        )}
        <div className="sys-grid">
          {MONITOR_KEYS.map((k) => {
            const ok = liveData?.[k] !== false;
            return (
              <div key={k} className="sys-item">
                <div style={{ fontSize: '1.5rem', marginBottom: 4 }}>{icons[k]}</div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text3)', textTransform: 'uppercase' }}>{labels[k]}</div>
                <div style={{ fontSize: '0.78rem', fontWeight: 600, marginTop: 4, color: ok ? 'var(--green)' : 'var(--red)' }}>
                  {ok ? '✓ Prêt' : '✗ Incomplet'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Calculateurs (ECM, ABS, SRS, BCM, IPC…) : lus par le boîtier à la demande */}
      <ModulesCard
        liveData={liveData}
        activeVehicle={activeVehicle}
        onSendCommand={onSendCommand}
        clearState={clearState}
        notify={notify}
      />
    </div>
  );
}
