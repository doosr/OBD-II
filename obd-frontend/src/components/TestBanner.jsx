import React, { useState } from 'react';
import { FlaskConical, PlusCircle } from 'lucide-react';
import { apiFetch } from '../api';

// Test en cours = diagnostic d'une voiture. Quand la voiture change (VIN lu par le boîtier,
// VIN saisi, autre véhicule choisi), le serveur enregistre la voiture précédente dans
// l'historique (« Fin du test ») et commence un nouveau test pour la nouvelle.
export default function TestBanner({ testState, notify }) {
  const [busy, setBusy] = useState(false);
  if (!testState?.id) return null;

  const car = [testState.make, testState.model, testState.year].filter(Boolean).join(' ') || 'Véhicule non renseigné';

  async function newTest() {
    setBusy(true);
    try {
      const json = await apiFetch('/api/obd/test/new', { method: 'POST', body: JSON.stringify({ reason: 'nouveau test demandé' }) });
      notify(json.saved ? 'Test précédent enregistré dans l’historique · nouveau test commencé ✓' : 'Nouveau test commencé ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Impossible de commencer un nouveau test', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleAuto(enabled) {
    try {
      await apiFetch('/api/obd/test/auto', { method: 'POST', body: JSON.stringify({ enabled }) });
    } catch (e) {
      notify(e.message || 'Réglage non enregistré', 'error');
    }
  }

  return (
    <div className="test-banner no-print">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <FlaskConical size={16} style={{ color: 'var(--cyan)' }} />
        <strong>Test en cours</strong>
        <span className="mono" style={{ color: 'var(--cyan)', fontSize: '0.78rem' }}>{testState.id}</span>
        <span>· {car}</span>
        {testState.vin && <span className="mono" style={{ fontSize: '0.76rem', color: 'var(--text3)' }}>· VIN {testState.vin}</span>}
        <span style={{ fontSize: '0.76rem', color: 'var(--text3)' }}>
          · commencé le {new Date(testState.startedAt).toLocaleString('fr-FR')} · {testState.frames || 0} relevé(s)
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <label style={{ fontSize: '0.76rem', color: 'var(--text2)', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={testState.autoNewTest !== false}
            onChange={(e) => toggleAuto(e.target.checked)}
          />
          Nouveau test automatique quand la voiture change
        </label>
        <button className="topbar-btn" onClick={newTest} disabled={busy} title="Enregistre ce test dans l’historique et en commence un autre">
          <PlusCircle size={14} /> Enregistrer et nouveau test
        </button>
      </div>
    </div>
  );
}
