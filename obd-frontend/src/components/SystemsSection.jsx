import React from 'react';

const SYS_MONITORS = [
  { key: 'sys_mis', name: 'Allumage', icon: '🔥' },
  { key: 'sys_cat', name: 'Catalyseur', icon: '♻️' },
  { key: 'sys_o2', name: 'Sonde O₂', icon: '💨' },
  { key: 'sys_egr', name: 'Vanne EGR', icon: '🌪️' },
  { key: 'sys_evap', name: 'EVAP', icon: '💧' },
  { key: 'sys_air', name: 'Air Secondaire', icon: '🌬️' }
];

export default function SystemsSection({ liveData }) {
  const readyCount = SYS_MONITORS.filter((s) => liveData?.[s.key] !== false).length;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🔬 Moniteurs de Préparation OBD-II</div>
        <span className={`card-badge ${readyCount === 6 ? 'ok' : 'warn'}`}>
          {readyCount} / 6 prêts
        </span>
      </div>
      <div className="sys-grid">
        {SYS_MONITORS.map((s) => {
          const ok = liveData?.[s.key] !== false;
          return (
            <div key={s.key} className="sys-item">
              <div style={{ fontSize: '1.5rem', marginBottom: 4 }}>{s.icon}</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text3)', textTransform: 'uppercase' }}>{s.name}</div>
              <div style={{ fontSize: '0.78rem', fontWeight: 600, marginTop: 4, color: ok ? 'var(--green)' : 'var(--red)' }}>
                {ok ? '✓ Prêt' : '✗ Incomplet'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
