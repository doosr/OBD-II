import React, { useState } from 'react';
import { CheckSquare, RefreshCw, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import ClearDtcDialog from './ClearDtcDialog';
import ClearResultCard from './ClearResultCard';
import { requestClear } from '../lib/clear';
import { fmtNum, hasNum } from '../lib/pids';

const FREEZE_FIELDS = [
  { ff: 'ff_rpm', live: 'rpm', label: 'Régime moteur', unit: 'tr/min' },
  { ff: 'ff_spd', live: 'speed', label: 'Vitesse', unit: 'km/h' },
  { ff: 'ff_tmp', live: 'temp', label: 'Temp. liquide', unit: '°C' },
  { ff: 'ff_load', live: 'load', label: 'Charge moteur', unit: '%' }
];

const STATUS_LABELS = {
  confirmed: { label: 'Confirmé', cls: 'error' },
  pending: { label: 'En attente', cls: 'warn' },
  permanent: { label: 'Permanent', cls: 'error' }
};

function FreezeFrameCard({ liveData }) {
  const available = Boolean(liveData?.ff_dtc) || FREEZE_FIELDS.some((f) => Number(liveData?.[f.ff] || 0) !== 0);
  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🧊 Données figées (Freeze Frame)</div>
        <span className={`card-badge ${available ? 'ok' : 'warn'}`}>{available ? 'Enregistrées' : 'Indisponibles'}</span>
      </div>
      {!available ? (
        <div style={{ color: 'var(--text3)', fontSize: '0.84rem' }}>
          Le calculateur n’a pas fourni de données figées pour ce défaut (mode 02 non supporté ou non lu).
        </div>
      ) : (
        <>
          <div style={{ fontSize: '0.78rem', color: 'var(--text2)', marginBottom: 10 }}>
            État du moteur enregistré par le calculateur au moment où le défaut
            {liveData.ff_dtc ? <> <strong className="mono" style={{ color: 'var(--orange)' }}>{liveData.ff_dtc}</strong></> : ''} s’est
            déclenché. Comparez avec les valeurs actuelles pour reproduire les conditions du défaut lors de l’essai routier.
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="history-table">
              <thead>
                <tr>
                  <th>Paramètre</th>
                  <th>Au moment du défaut</th>
                  <th>Maintenant</th>
                </tr>
              </thead>
              <tbody>
                {FREEZE_FIELDS.map((f) => (
                  <tr key={f.ff}>
                    <td>{f.label}</td>
                    <td className="mono" style={{ color: 'var(--orange)', fontWeight: 700 }}>
                      {hasNum(liveData[f.ff]) ? `${fmtNum(liveData[f.ff])} ${f.unit}` : '—'}
                    </td>
                    <td className="mono" style={{ color: 'var(--text2)' }}>
                      {hasNum(liveData[f.live]) ? `${fmtNum(liveData[f.live])} ${f.unit}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

const dtcKey = (d) => `${d.code}|${d.ecu || ''}`;

export default function DtcSection({ liveData, activeVehicle, onSendCommand, onOpenActiveReport, clearState, notify }) {
  // null | 'all' (mode 04, tous les codes moteur) | 'selection' (codes cochés, UDS 14)
  const [confirmClear, setConfirmClear] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [searchCode, setSearchCode] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  const dtcs = liveData?.dtc || [];
  const chosen = dtcs.filter((d) => selected.has(dtcKey(d)));
  const clearBusy = Boolean(clearState?.pending && !clearState?.expired);

  function toggle(d) {
    setSelected((prev) => {
      const next = new Set(prev);
      const k = dtcKey(d);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  // Effacement dans la voiture (UDS 14) : les codes cochés, ou tous les codes d'un calculateur
  async function clearItems(items) {
    try {
      const json = await requestClear(items);
      const refused = (json.rejected || []).map((r) => `${r.label} : ${r.reason}`);
      notify?.(
        refused.length ? `Envoyé au boîtier. Non envoyé — ${refused.join(' ; ')}` : 'Effacement envoyé au boîtier : résultat dès que la voiture a répondu',
        refused.length ? 'error' : 'ok'
      );
      setSelected(new Set());
    } catch (e) {
      notify?.(e.message || 'Effacement non envoyé', 'error');
    }
  }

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
      <ClearResultCard clearState={clearState} liveData={liveData} onClearItems={clearItems} />

      <div className="card">
        <div className="card-header">
          <div className="card-title">⚠️ Codes Défauts Actifs ({dtcs.length})</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="action-btn" onClick={() => onSendCommand('RESCAN_DTC')}>
              <RefreshCw size={15} /> Rescanner
            </button>
            <button
              className="action-btn danger"
              onClick={() => setConfirmClear('selection')}
              disabled={chosen.length === 0 || clearBusy}
              title="Efface dans la voiture les codes cochés (UDS 14)"
            >
              <CheckSquare size={15} /> Effacer la sélection ({chosen.length})
            </button>
            <button
              className="action-btn danger"
              onClick={() => setConfirmClear('all')}
              disabled={dtcs.length === 0 || clearBusy}
              title="Efface tous les codes moteur / émissions dans la voiture (mode 04)"
            >
              <Trash2 size={15} /> Tout effacer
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
                      <input
                        type="checkbox"
                        className="dtc-check"
                        checked={selected.has(dtcKey(d))}
                        onChange={() => toggle(d)}
                        title="Choisir ce code pour l’effacer dans la voiture"
                      />
                      <span className="dtc-code">{d.code}</span>
                      <strong style={{ marginLeft: 10, fontSize: '0.9rem' }}>{d.desc}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {STATUS_LABELS[d.status] && (
                        <span className={`card-badge ${STATUS_LABELS[d.status].cls}`}>{STATUS_LABELS[d.status].label}</span>
                      )}
                      <span className="card-badge warn">{d.system || 'OBD-II'}</span>
                      <span className={`card-badge ${sev === 'critical' ? 'error' : 'warn'}`}>{sev}</span>
                    </div>
                  </div>
                  {(d.ecu_name || d.ecu) && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text3)', marginTop: 6 }}>
                      Calculateur : {d.ecu_name || 'ECU'} {d.ecu && <span className="mono">({d.ecu})</span>}
                      {d.origin === 'UDS' && ' · lecture constructeur (UDS)'}
                      {d.ftb && d.ftb !== '00' && <span className="mono"> · sous-code {d.ftb}</span>}
                    </div>
                  )}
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

      {dtcs.length > 0 && <FreezeFrameCard liveData={liveData} />}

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

      <ClearDtcDialog
        open={Boolean(confirmClear)}
        mode={confirmClear || 'all'}
        count={confirmClear === 'selection' ? chosen.length : dtcs.length}
        codes={chosen.map((d) => d.code)}
        onCancel={() => setConfirmClear(null)}
        onConfirm={() => {
          const mode = confirmClear;
          setConfirmClear(null);
          if (mode === 'selection') {
            clearItems(chosen.map((d) => ({ ecu: d.ecu, code: d.code, ftb: d.ftb, name: d.ecu_name })));
          } else {
            onSendCommand('CLEAR_DTC');
          }
        }}
        onOpenReport={() => {
          setConfirmClear(null);
          onOpenActiveReport();
        }}
      />
    </div>
  );
}
