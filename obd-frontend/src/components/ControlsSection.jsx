import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { apiFetch, getAdminToken, setAdminToken } from '../api';
import ClearDtcDialog from './ClearDtcDialog';
import ConnectionModeCard from './ConnectionModeCard';
import WarshaSimCard from './WarshaSimCard';

export default function ControlsSection({ liveData, simState, bridgeState, stats, dtcCount, onSendCommand, notify }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [hasToken, setHasToken] = useState(Boolean(getAdminToken()));
  const [scenario, setScenario] = useState(simState?.scenario || 'normal');
  const [espUrl, setEspUrl] = useState(bridgeState?.espUrl || 'http://192.168.4.1');
  const [supaStatus, setSupaStatus] = useState(null);

  useEffect(() => {
    if (simState?.scenario) setScenario(simState.scenario);
  }, [simState?.scenario]);

  useEffect(() => {
    if (bridgeState?.espUrl) setEspUrl(bridgeState.espUrl);
  }, [bridgeState?.espUrl]);

  useEffect(() => {
    apiFetch('/api/supabase/status')
      .then((res) => setSupaStatus(res.supabase))
      .catch(() => {});
  }, []);

  async function toggleSimulator(enabled) {
    try {
      await apiFetch('/api/obd/simulator', {
        method: 'POST',
        body: JSON.stringify({ enabled, scenario })
      });
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function toggleBridge(enabled) {
    try {
      if (enabled) {
        await apiFetch('/api/obd/bridge/start', {
          method: 'POST',
          body: JSON.stringify({ espUrl: espUrl.trim() })
        });
      } else {
        await apiFetch('/api/obd/bridge/stop', { method: 'POST' });
      }
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  // Pont actif, adresse modifiée : on le relance sur la nouvelle adresse
  function applyBridgeUrl() {
    if (bridgeState?.active && espUrl.trim() && espUrl.trim() !== bridgeState.espUrl) toggleBridge(true);
  }

  return (
    <div>
      <ConnectionModeCard liveData={liveData} notify={notify} />

      <div className="card">
        <div className="card-header">
          <div className="card-title">⚙️ Contrôles Backend / ESP32</div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              background: 'var(--bg3)',
              padding: '10px 14px',
              borderRadius: 10,
              border: '1px solid var(--border)',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(simState?.active)}
              onChange={(e) => toggleSimulator(e.target.checked)}
            />
            <span style={{ fontSize: '0.84rem' }}>Simulateur OBD</span>
          </label>

          <select
            className="field-control"
            style={{ width: 'auto' }}
            value={scenario}
            onChange={(e) => {
              setScenario(e.target.value);
              if (simState?.active) {
                apiFetch('/api/obd/simulator', {
                  method: 'POST',
                  body: JSON.stringify({ enabled: true, scenario: e.target.value })
                }).catch(() => {});
              }
            }}
          >
            <option value="normal">Normal (moteur sain)</option>
            <option value="overheat">Surchauffe moteur</option>
            <option value="misfire">Ratés d&apos;allumage</option>
            <option value="rail_pressure">Pression rail faible</option>
            <option value="hybrid_hv">Défaut HV hybride</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              background: 'var(--bg3)',
              padding: '10px 14px',
              borderRadius: 10,
              border: '1px solid var(--border)',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(bridgeState?.active)}
              onChange={(e) => toggleBridge(e.target.checked)}
            />
            <span style={{ fontSize: '0.84rem' }} title="Uniquement si ce serveur tourne sur un PC du même réseau que l'ESP32. Avec Render, l'ESP32 envoie lui-même ses données : laissez désactivé.">
              Pont ESP32 HTTP (PC local uniquement)
            </span>
          </label>

          {/* Adresse de l'ESP32 : seulement pour le pont (backend sur un PC du même réseau).
              Avec Render, le boîtier envoie lui-même ses données : rien à régler. */}
          {bridgeState?.active ? (
            <input
              className="field-control"
              style={{ width: 240 }}
              value={espUrl}
              onChange={(e) => setEspUrl(e.target.value)}
              onBlur={applyBridgeUrl}
              onKeyDown={(e) => e.key === 'Enter' && applyBridgeUrl()}
              placeholder="http://192.168.4.1"
              title="Adresse de l'ESP32 sur le réseau de ce PC (appliquée en quittant le champ ou avec Entrée)"
            />
          ) : (
            <span style={{ fontSize: '0.78rem', color: 'var(--text3)' }}>
              Désactivé : le boîtier envoie lui-même ses données à ce serveur, aucune adresse IP à régler.
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="action-btn" onClick={() => setConfirmClear(true)}>
            <Trash2 size={15} /> Effacer DTC
          </button>
          <button className="action-btn" onClick={() => onSendCommand('RESCAN_DTC')}>
            <RefreshCw size={15} /> Rescanner DTC
          </button>
          <button className="action-btn danger" onClick={() => onSendCommand('REBOOT')}>
            <RotateCcw size={15} /> Redémarrer ESP32
          </button>
        </div>

        <div style={{ marginTop: 14, fontSize: '0.78rem', color: 'var(--text3)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          🔒 Mot de passe atelier : {hasToken ? 'mémorisé sur cet appareil' : 'demandé à la première action protégée'}
          {hasToken && (
            <button
              className="topbar-btn"
              onClick={() => {
                setAdminToken('');
                setHasToken(false);
                notify('Mot de passe atelier oublié sur cet appareil', 'ok');
              }}
            >
              Oublier
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">📊 Statistiques Backend &amp; Cloud</div>
        </div>
        <div className="stats-row">
          <div className="stat-card">
            <div className="stat-label">Trames reçues</div>
            <div className="stat-value">{stats?.totalFrames || 0}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Clients WebSocket</div>
            <div className="stat-value">{stats?.wsClients || 0}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Pont ESP32</div>
            <div className="stat-value" style={{ fontSize: '1.1rem' }}>
              {bridgeState?.active ? '▶ Actif' : 'Inactif'}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Simulateur</div>
            <div className="stat-value" style={{ fontSize: '1.1rem' }}>
              {simState?.active ? `▶ ${simState.scenario}` : 'Inactif'}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Supabase Cloud</div>
            <div className="stat-value" style={{ fontSize: '1.05rem', color: supaStatus?.connected ? 'var(--green)' : 'var(--orange)' }}>
              {supaStatus ? (supaStatus.connected ? '✓ Connecté' : 'Local seul') : '…'}
            </div>
          </div>
        </div>
      </div>
      <WarshaSimCard notify={notify} />

      <ClearDtcDialog
        open={confirmClear}
        count={dtcCount}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          onSendCommand('CLEAR_DTC');
        }}
      />
    </div>
  );
}
