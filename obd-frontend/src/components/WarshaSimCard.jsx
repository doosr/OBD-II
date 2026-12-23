import React, { useEffect, useRef, useState } from 'react';
import { Play, Send, Square } from 'lucide-react';
import { apiFetch } from '../api';

// Simulateur dédié à Warsha (obd-backend/warsha_simulator.js) : envoie à Warsha
// exactement ce que le boîtier Diaginov envoie, une lecture par seconde.
const SCENARIOS = [
  ['trip', 'Trajet complet (~4 min 30 : accélération et freinage brusques)'],
  ['idle', 'Ralenti (3 min)'],
  ['misfire', 'Trajet + ratés d’allumage (P0300, P0301)'],
  ['overheat', 'Trajet + surchauffe moteur (P0217)']
];

const boxStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  background: 'var(--bg3)',
  padding: '10px 14px',
  borderRadius: 10,
  border: '1px solid var(--border)',
  cursor: 'pointer'
};

export default function WarshaSimCard({ notify }) {
  const [sim, setSim] = useState(null);
  const [scenario, setScenario] = useState('trip');
  const [fuel, setFuel] = useState('diesel');
  const [loop, setLoop] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  async function refresh() {
    try {
      const res = await apiFetch('/api/warsha-sim');
      if (mounted.current) setSim(res.simulator);
    } catch {
      // backend injoignable : l'état se remet à jour au prochain essai
    }
  }

  useEffect(() => {
    mounted.current = true;
    refresh();
    const timer = setInterval(refresh, sim?.active ? 1000 : 4000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, [sim?.active]);

  async function send(body, okMessage) {
    setBusy(true);
    try {
      const res = await apiFetch('/api/warsha-sim', { method: 'POST', body: JSON.stringify(body) });
      setSim(res.simulator);
      if (okMessage) notify(okMessage, 'ok');
      setTimeout(refresh, 1500);   // résultat de l'envoi (HTTP 204…) dans le journal
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const active = Boolean(sim?.active);
  const stats = sim?.stats;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🛰️ Simulateur Warsha</div>
      </div>

      <div style={{ fontSize: '0.8rem', color: 'var(--text3)', marginBottom: 12, lineHeight: 1.5 }}>
        Envoie à Warsha (Supabase <code>rpc/push_obd_data</code>) le même format que le boîtier Diaginov,
        une lecture par seconde, puis un dernier envoi « moteur arrêté ». Résultat dans Warsha :
        OBD Analyser → véhicule de test ; le trajet est clôturé 2 min après la dernière lecture.
        <br />
        <strong style={{ color: 'var(--orange)' }}>
          ⚠ Même secret que le boîtier de la voiture de test : ne pas faire tourner les deux en même temps.
        </strong>
      </div>

      {sim && sim.configured === false && (
        <div style={{ fontSize: '0.82rem', color: 'var(--red)', marginBottom: 12 }}>
          ✗ WARSHA_DEVICE_SECRET n&apos;est pas défini sur le serveur (fichier .env, ou Render → Environment).
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        <select
          className="field-control"
          style={{ width: 'auto' }}
          value={scenario}
          disabled={active}
          onChange={(e) => setScenario(e.target.value)}
        >
          {SCENARIOS.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>

        <select
          className="field-control"
          style={{ width: 'auto' }}
          value={fuel}
          disabled={active}
          onChange={(e) => setFuel(e.target.value)}
        >
          <option value="diesel">Diesel</option>
          <option value="petrol">Essence</option>
        </select>

        <label style={boxStyle}>
          <input type="checkbox" checked={loop} disabled={active} onChange={(e) => setLoop(e.target.checked)} />
          <span style={{ fontSize: '0.84rem' }}>En boucle</span>
        </label>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <button
          className="action-btn"
          disabled={busy || active}
          onClick={() => send({ enabled: true, once: true, scenario, fuel }, 'Lecture envoyée à Warsha')}
        >
          <Send size={15} /> Envoyer 1 lecture
        </button>
        <button
          className="action-btn"
          disabled={busy || active}
          onClick={() => send({ enabled: true, scenario, fuel, loop }, 'Simulation Warsha démarrée')}
        >
          <Play size={15} /> Démarrer
        </button>
        <button
          className="action-btn danger"
          disabled={busy || !active}
          onClick={() => send({ enabled: false }, 'Moteur arrêté (dernier envoi rpm 0)')}
        >
          <Square size={15} /> Arrêter le moteur
        </button>
      </div>

      <div className="stats-row" style={{ marginBottom: 12 }}>
        <div className="stat-card">
          <div className="stat-label">État</div>
          <div className="stat-value" style={{ fontSize: '1rem' }}>
            {active ? `▶ ${sim.step || ''}` : 'Arrêté'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Vitesse / rapport</div>
          <div className="stat-value" style={{ fontSize: '1rem' }}>
            {active ? `${sim.speed} km/h · ${sim.gear || 'N'}` : '—'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Reçues par Warsha</div>
          <div className="stat-value" style={{ color: 'var(--green)' }}>{stats?.ok ?? 0}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Échecs</div>
          <div className="stat-value" style={{ color: stats?.failed ? 'var(--red)' : undefined }}>
            {stats?.failed ?? 0}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Dernier code HTTP</div>
          <div className="stat-value" style={{ fontSize: '1rem' }}>{stats?.lastCode ?? '—'}</div>
        </div>
      </div>

      {sim?.log?.length > 0 && (
        <pre
          style={{
            margin: 0,
            padding: '10px 12px',
            background: 'var(--bg3)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            fontSize: '0.72rem',
            lineHeight: 1.5,
            maxHeight: 220,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word'
          }}
        >
          {sim.log.join('\n')}
        </pre>
      )}
    </div>
  );
}
