import React from 'react';
import { Camera, FileText, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';

export default function HistorySection({
  diagnostics,
  onRefresh,
  onCaptureSnapshot,
  onOpenReportForEntry,
  notify
}) {
  async function handleClear(id) {
    try {
      await apiFetch(`/api/obd/diagnostics/${id}/clear`, { method: 'PATCH' });
      notify('DTC effacés ✓', 'ok');
      onRefresh();
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function handleDelete(id) {
    try {
      await apiFetch(`/api/obd/diagnostics/${id}`, { method: 'DELETE' });
      onRefresh();
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">📋 Historique Diagnostics ({diagnostics.length})</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="topbar-btn" onClick={onCaptureSnapshot}>
            <Camera size={14} /> Nouveau Bilan
          </button>
          <button className="action-btn" onClick={onRefresh}>
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>
      </div>

      {diagnostics.length === 0 ? (
        <div style={{ color: 'var(--text3)', textAlign: 'center', padding: 30 }}>Aucun historique</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="history-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Véhicule</th>
                <th>VIN</th>
                <th>DTC</th>
                <th>Source</th>
                <th>Notes</th>
                <th>Effacé</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {diagnostics.slice(0, 50).map((d) => {
                const dtcCodes = (d.dtc_codes || []).join(', ') || '—';
                return (
                  <tr key={d.id}>
                    <td className="mono" style={{ fontSize: '0.76rem' }}>
                      {new Date(d.created_at).toLocaleString('fr-FR')}
                    </td>
                    <td>{d.make || '—'} {d.model || ''}</td>
                    <td className="mono" style={{ fontSize: '0.75rem' }}>{d.vin || '—'}</td>
                    <td>
                      <span style={{ color: (d.dtc_codes || []).length > 0 ? 'var(--red)' : 'var(--green)' }}>
                        {dtcCodes}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--text3)' }}>{d.source || '—'}</td>
                    <td style={{ fontSize: '0.76rem' }}>{d.notes || ''}</td>
                    <td>{d.cleared ? <span style={{ color: 'var(--green)' }}>✓</span> : '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        className="topbar-btn"
                        style={{ fontSize: '0.7rem', padding: '4px 8px' }}
                        onClick={() => onOpenReportForEntry(d)}
                      >
                        <FileText size={12} /> Rapport
                      </button>
                      <button
                        className="topbar-btn"
                        style={{ fontSize: '0.7rem', padding: '4px 8px', marginLeft: 4 }}
                        onClick={() => handleClear(d.id)}
                      >
                        Effacer
                      </button>
                      <button
                        className="topbar-btn"
                        style={{ fontSize: '0.7rem', padding: '4px 8px', marginLeft: 4 }}
                        onClick={() => handleDelete(d.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
