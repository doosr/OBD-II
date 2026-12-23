import React, { useState } from 'react';
import { FileText, RefreshCw, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import { getClient, useClients } from '../lib/clients';
import { fmtKm } from '../lib/pids';
import { sourceLabel } from '../lib/sourceLabel';

export default function HistorySection({
  diagnostics,
  onRefresh,
  onOpenReportForEntry,
  notify
}) {
  // Clients (nom, immatriculation) gardés sur cet appareil, reliés au VIN
  const clients = useClients();
  const [query, setQuery] = useState('');

  async function handleClear(id) {
    try {
      await apiFetch(`/api/obd/diagnostics/${id}/clear`, { method: 'PATCH' });
      // Marqué « effacé » seulement quand la voiture a confirmé (boîtier branché, contact mis)
      notify('Effacement envoyé au boîtier : la session sera marquée effacée quand la voiture aura confirmé', 'ok');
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

  // Recherche : nom du client, immatriculation, VIN, marque ou modèle (espaces ignorés)
  const flat = (s) => String(s || '').toLowerCase().replace(/[\s-]/g, '');
  const q = flat(query);
  const list = q
    ? diagnostics.filter((d) => {
        const c = getClient(clients, d.vin);
        return [c?.name, c?.plate, d.vin, d.make, d.model].some((x) => flat(x).includes(q));
      })
    : diagnostics;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">📋 Historique Diagnostics ({list.length}{q ? ` / ${diagnostics.length}` : ''})</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="action-btn" onClick={onRefresh}>
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <Search size={15} style={{ color: 'var(--text3)' }} />
        <input
          className="field-control"
          style={{ maxWidth: 360 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher : nom du client, immatriculation, VIN, marque…"
        />
      </div>

      {list.length === 0 ? (
        <div style={{ color: 'var(--text3)', textAlign: 'center', padding: 30 }}>
          {q ? 'Aucun diagnostic ne correspond à la recherche' : 'Aucun historique'}
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="history-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Client</th>
                <th>Véhicule</th>
                <th>VIN</th>
                <th>Km</th>
                <th>DTC</th>
                <th>Source</th>
                <th>Notes</th>
                <th>Effacé</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, 50).map((d) => {
                const dtcCodes = (d.dtc_codes || []).join(', ') || '—';
                const c = getClient(clients, d.vin);
                return (
                  <tr key={d.id}>
                    <td className="mono" style={{ fontSize: '0.76rem' }}>
                      {new Date(d.created_at).toLocaleString('fr-FR')}
                      {d.test_id && <div style={{ fontSize: '0.68rem', color: 'var(--text3)' }}>{d.test_id}</div>}
                    </td>
                    <td style={{ fontSize: '0.8rem', minWidth: 110 }}>
                      {c ? (
                        <>
                          {c.name || '—'}
                          {c.plate && <div className="mono" style={{ fontSize: '0.74rem', color: 'var(--cyan)', whiteSpace: 'nowrap' }}>{c.plate}</div>}
                        </>
                      ) : '—'}
                    </td>
                    <td>{d.make || '—'} {d.model || ''}</td>
                    <td className="mono" style={{ fontSize: '0.75rem' }}>{d.vin || '—'}</td>
                    <td className="mono" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>{fmtKm(d.odometer)}</td>
                    <td>
                      <span style={{ color: (d.dtc_codes || []).length > 0 ? 'var(--red)' : 'var(--green)' }}>
                        {dtcCodes}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--text3)' }}>{sourceLabel(d.source) || '—'}</td>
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
