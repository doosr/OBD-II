import React from 'react';
import { Eraser } from 'lucide-react';
import { stillPresent } from '../lib/clear';

// Effacement des codes : demande en cours, puis résultat renvoyé par la voiture, code par code.
// Après l'effacement, le boîtier relit les défauts : un code « effacé » qui revient tout de
// suite signale une panne toujours présente.
export default function ClearResultCard({ clearState, liveData, onClearItems }) {
  const pending = clearState?.pending;
  const last = clearState?.last;
  if (!pending && !last) return null;

  const nameOf = (addr) => (last?.requested || []).find((r) => r.addr === addr)?.name || '';

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Eraser size={16} style={{ verticalAlign: '-2px' }} />
          Effacement dans la voiture
        </div>
        {pending && !clearState.expired && <span className="card-badge warn">En cours…</span>}
      </div>

      {pending && (
        <div style={{ fontSize: '0.82rem', marginBottom: last ? 12 : 0 }}>
          {clearState.expired ? (
            <span style={{ color: 'var(--red)' }}>
              ⚠ Le boîtier n’a pas reçu la demande en 2 minutes (débranché, contact coupé ou hors ligne) : rien n’a été effacé.
            </span>
          ) : (
            <span style={{ color: 'var(--orange)' }}>
              ⏳ {pending.label || 'Effacement'} —{' '}
              {pending.deliveredAt
                ? 'reçu par le boîtier : effacement puis relecture des défauts (jusqu’à 30 s)…'
                : 'en attente du boîtier (branché, contact mis, moteur à l’arrêt)…'}
            </span>
          )}
        </div>
      )}

      {last && (
        <>
          <div style={{ fontSize: '0.74rem', color: 'var(--text3)', marginBottom: 8 }}>
            Résultat du {new Date(last.at).toLocaleString('fr-FR')}
            {last.msg ? ` · ${last.msg}` : ''}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(last.results || []).map((r, i) => {
              const back = r.ok && !r.all && stillPresent(liveData, r.code, r.addr);
              const backAll = r.ok && r.full ? (liveData?.dtc || []).map((d) => d.code) : [];
              const who = nameOf(r.addr) || (r.full ? '' : `calculateur ${r.addr}`);
              return (
                <div key={`${r.addr}-${r.label}-${i}`} className={`clear-row ${r.ok && !back ? 'ok' : 'ko'}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span>
                      <strong className="mono">{r.label}</strong>
                      {who && <span style={{ color: 'var(--text3)' }}> · {who}</span>}
                    </span>
                    <span style={{ color: r.ok ? 'var(--green)' : 'var(--red)', fontWeight: 600 }}>
                      {r.ok ? '✓' : '✗'} {r.text}
                    </span>
                  </div>
                  {back && (
                    <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 3 }}>
                      ⚠ Revenu à la relecture : la panne est toujours présente (réparer, puis effacer à nouveau).
                    </div>
                  )}
                  {backAll.length > 0 && (
                    <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 3 }}>
                      ⚠ Revenus à la relecture : {backAll.join(', ')} — panne toujours présente.
                    </div>
                  )}
                  {r.needsAll && onClearItems && (
                    <button
                      className="topbar-btn"
                      style={{ marginTop: 6, fontSize: '0.74rem' }}
                      onClick={() => onClearItems([{ addr: r.addr, all: true, name: who }])}
                    >
                      Effacer tous les codes de ce calculateur
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
