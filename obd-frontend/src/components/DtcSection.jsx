import React, { useState } from 'react';
import { Camera, RefreshCw, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';

export default function DtcSection({ liveData, activeVehicle, onSendCommand, onCaptureSnapshot }) {
  const [searchCode, setSearchCode] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  const dtcs = liveData?.dtc || [];

  async function handleLookup(e) {
    e?.preventDefault();
    const clean = searchCode.trim().toUpperCase();
    if (!clean) return;
    setLookupLoading(true);
    try {
      const make = encodeURIComponent(activeVehicle?.make || '');
      const res = await apiFetch(`/api/dtc/${encodeURIComponent(clean)}?make=${make}`);
      setLookupResult(res.data);
    } catch {
      setLookupResult(null);
    } finally {
      setLookupLoading(false);
    }
  }

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div className="card-title">⚠️ Codes Défauts Actifs ({dtcs.length})</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="action-btn" onClick={onCaptureSnapshot}>
              <Camera size={15} /> Sauvegarder Bilan
            </button>
            <button className="action-btn" onClick={() => onSendCommand('RESCAN_DTC')}>
              <RefreshCw size={15} /> Rescanner
            </button>
            <button className="action-btn danger" onClick={() => onSendCommand('CLEAR_DTC')}>
              <Trash2 size={15} /> Effacer DTC
            </button>
          </div>
        </div>

        {dtcs.length === 0 ? (
          <div style={{ color: 'var(--text3)', textAlign: 'center', padding: 30, fontSize: '0.9rem' }}>
            ✅ Aucun code défaut actif détecté
          </div>
        ) : (
          <div className="dtc-list">
            {dtcs.map((d, idx) => {
              const sev = d.severity === 'critical' ? 'critical' : 'warning';
              return (
                <div key={`${d.code}-${idx}`} className={`dtc-item ${sev}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <span className="dtc-code">{d.code}</span>
                      <strong style={{ marginLeft: 10, fontSize: '0.9rem' }}>{d.desc}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="card-badge warn">{d.system || 'OBD-II'}</span>
                      <span className={`card-badge ${sev === 'critical' ? 'error' : 'warn'}`}>{sev}</span>
                    </div>
                  </div>
                  {(d.causes?.length > 0 || d.solutions?.length > 0) && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: 10,
                        marginTop: 10,
                        fontSize: '0.78rem',
                        color: 'var(--text2)'
                      }}
                    >
                      {d.causes?.length > 0 && (
                        <div>
                          <strong style={{ color: 'var(--text)' }}>Causes probables :</strong>
                          <ul style={{ paddingLeft: 16, marginTop: 4 }}>
                            {d.causes.map((c, i) => <li key={i}>{c}</li>)}
                          </ul>
                        </div>
                      )}
                      {d.solutions?.length > 0 && (
                        <div>
                          <strong style={{ color: 'var(--cyan)' }}>Actions recommandées :</strong>
                          <ul style={{ paddingLeft: 16, marginTop: 4 }}>
                            {d.solutions.map((s, i) => <li key={i}>{s}</li>)}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">📖 Explorateur Base DTC (18 805+ codes)</div>
        </div>
        <form onSubmit={handleLookup} className="vin-input-row">
          <input
            className="vin-input"
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value.toUpperCase())}
            placeholder="Ex: P0300, P0087, U0100…"
            maxLength={10}
            style={{ fontSize: '0.95rem', padding: '10px 14px' }}
          />
          <button className="action-btn" type="submit" disabled={lookupLoading}>
            <Search size={15} /> Analyser Code
          </button>
        </form>

        {lookupResult && (
          <div className={`dtc-item ${lookupResult.severity === 'critical' ? 'critical' : ''}`} style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <span className="dtc-code">{lookupResult.code}</span>
                <strong style={{ marginLeft: 10 }}>{lookupResult.desc}</strong>
              </div>
              <span className="card-badge ok">{lookupResult.system} • {lookupResult.source}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 10, fontSize: '0.8rem', color: 'var(--text2)' }}>
              <div>
                <strong style={{ color: 'var(--text)' }}>Causes :</strong>
                <ul style={{ paddingLeft: 16, marginTop: 4 }}>{(lookupResult.causes || []).map((c, i) => <li key={i}>{c}</li>)}</ul>
              </div>
              <div>
                <strong style={{ color: 'var(--text)' }}>Symptômes :</strong>
                <ul style={{ paddingLeft: 16, marginTop: 4 }}>{(lookupResult.symptoms || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
              </div>
              <div>
                <strong style={{ color: 'var(--cyan)' }}>Solutions :</strong>
                <ul style={{ paddingLeft: 16, marginTop: 4 }}>{(lookupResult.solutions || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
