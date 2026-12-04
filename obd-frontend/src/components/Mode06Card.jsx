import React, { useState } from 'react';
import { ListChecks } from 'lucide-react';

// Mode 06 : autotests des moniteurs lus par le boîtier (CAN), décodés par le backend
// (obd-backend/mode06.js). Un test hors limites est un indice même sans code défaut.
export default function Mode06Card({ liveData }) {
  const [open, setOpen] = useState(false);
  const tests = Array.isArray(liveData?.mode06) ? liveData.mode06 : [];
  if (!tests.length) return null;
  const failed = tests.filter((t) => !t.pass);
  const shown = open ? tests : failed;

  const fmt = (x, t) => `${x}${t.unit ? ` ${t.unit}` : ''}`;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <ListChecks size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Autotests (mode 06)
        </div>
        <span className={`card-badge ${failed.length ? 'error' : 'ok'}`}>
          {failed.length ? `${failed.length} hors limites` : `${tests.length} OK`}
        </span>
      </div>

      {shown.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: '0.8rem', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: 'var(--text3)', textAlign: 'left' }}>
                <th style={{ padding: '4px 6px' }}>Moniteur</th>
                <th style={{ padding: '4px 6px' }}>Test</th>
                <th style={{ padding: '4px 6px' }}>Valeur</th>
                <th style={{ padding: '4px 6px' }}>Limites</th>
                <th style={{ padding: '4px 6px' }}></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t, i) => (
                <tr key={i} style={{ borderTop: '1px solid var(--border)', color: t.pass ? 'inherit' : 'var(--red)' }}>
                  <td style={{ padding: '4px 6px' }}>{t.monitor}</td>
                  <td style={{ padding: '4px 6px' }}>{t.test}</td>
                  <td style={{ padding: '4px 6px' }} className="mono">{fmt(t.value, t)}</td>
                  <td style={{ padding: '4px 6px' }} className="mono">{t.min} … {t.max}</td>
                  <td style={{ padding: '4px 6px' }}>{t.pass ? '✓' : '✗'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <button className="topbar-btn" style={{ marginTop: 10 }} onClick={() => setOpen(!open)}>
        {open ? 'Montrer seulement les tests hors limites' : `Voir les ${tests.length} tests`}
      </button>
      {tests.some((t) => !t.scaled) && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
          Valeurs sans unité : échelle propre au constructeur, affichées brutes.
        </div>
      )}
    </div>
  );
}
