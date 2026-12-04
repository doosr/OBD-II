import React, { useState } from 'react';
import { Bot, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';

// Diagnostic IA (Claude) : lancé par le backend quand le boîtier a fini son diagnostic
// complet (branchement du câble, rescan), ou à la demande. Voir obd-backend/ai_diagnosis.js.
const GRAVITY = {
  aucun_probleme: { text: 'Aucun problème', cls: 'ok', color: 'var(--green)' },
  a_surveiller: { text: 'À surveiller', cls: 'warn', color: 'var(--orange)' },
  a_reparer: { text: 'À réparer', cls: 'warn', color: 'var(--orange)' },
  urgent: { text: 'Urgent', cls: 'error', color: 'var(--red)' }
};
const DRIVE = { oui: 'Peut rouler', avec_precaution: 'Rouler avec précaution', non: 'Ne pas rouler' };
const PROBA = { haute: 'error', moyenne: 'warn', faible: 'ok' };

function List({ title, items }) {
  if (!items || !items.length) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: '0.78rem', color: 'var(--text3)', marginBottom: 4 }}>{title}</div>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.86rem', lineHeight: 1.5 }}>
        {items.map((x, i) => <li key={i}>{x}</li>)}
      </ul>
    </div>
  );
}

export default function AiDiagnosisCard({ aiState, setAiState, notify }) {
  const [busy, setBusy] = useState(false);
  const ai = aiState || {};
  const r = ai.result;
  const d = r?.diagnosis;
  const g = d ? GRAVITY[d.gravite] : null;

  async function runNow() {
    setBusy(true);
    try {
      await apiFetch('/api/ai/diagnose', { method: 'POST', body: '{}' });
      notify('Analyse IA lancée — résultat dans moins d’une minute', 'ok');
    } catch (e) {
      notify(e.message || 'Analyse IA impossible', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleAuto() {
    try {
      const json = await apiFetch('/api/ai/auto', { method: 'POST', body: JSON.stringify({ enabled: !ai.auto }) });
      if (json.data) setAiState(json.data);
    } catch (e) {
      notify(e.message || 'Réglage impossible', 'error');
    }
  }

  let status = null;
  if (!aiState) status = 'Connexion au serveur…';
  else if (!ai.configured) status = 'Analyse IA désactivée : ajoutez la clé ANTHROPIC_API_KEY dans Render › Environment, puis redéployez.';
  else if (ai.status === 'waiting') status = 'Diagnostic du boîtier reçu — analyse IA dans quelques secondes…';
  else if (ai.status === 'running') status = 'Analyse IA en cours (30 à 90 secondes)…';
  else if (ai.status === 'error') status = `⚠ ${ai.error}`;
  else if (!r) status = 'Branchez le câble et mettez le contact : l’analyse se lance toute seule après le diagnostic du boîtier.';

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Bot size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Diagnostic IA
        </div>
        {g && <span className={`card-badge ${g.cls}`}>{g.text}</span>}
      </div>

      {status && (
        <div style={{ fontSize: '0.84rem', color: ai.status === 'error' ? 'var(--orange)' : 'var(--text2)', marginBottom: d ? 12 : 0 }}>
          {status}
        </div>
      )}

      {d && (
        <>
          <div style={{ fontSize: '0.95rem', lineHeight: 1.5, borderLeft: `3px solid ${g ? g.color : 'var(--border)'}`, paddingLeft: 10 }}>
            {d.resume}
          </div>
          <div style={{ marginTop: 8, fontSize: '0.82rem', color: 'var(--text2)' }}>
            🚗 {DRIVE[d.peut_rouler] || d.peut_rouler}
          </div>

          <List title="À faire maintenant" items={d.actions_immediates} />

          {(d.causes || []).map((c, i) => (
            <div key={i} style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: 'var(--bg3)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <strong style={{ fontSize: '0.9rem' }}>{i + 1}. {c.titre}</strong>
                <span className={`card-badge ${PROBA[c.probabilite] || 'warn'}`}>probabilité {c.probabilite}</span>
              </div>
              <div style={{ fontSize: '0.84rem', marginTop: 6, lineHeight: 1.5 }}>{c.explication}</div>
              <List title="Vérifications" items={c.verifications} />
              {c.pieces?.length > 0 && (
                <div style={{ fontSize: '0.8rem', color: 'var(--text3)', marginTop: 6 }}>Pièces : {c.pieces.join(', ')}</div>
              )}
            </div>
          ))}

          {d.conseils_conduite && (
            <div style={{ marginTop: 10, fontSize: '0.84rem' }}>💡 {d.conseils_conduite}</div>
          )}
          <List title="Données à vérifier ou à lire en plus" items={d.donnees_a_verifier} />

          <div style={{ marginTop: 12, fontSize: '0.72rem', color: 'var(--text3)', lineHeight: 1.5 }}>
            {r.vehicle || 'Véhicule inconnu'}{r.vin ? ` · VIN ${r.vin}` : ''} ·{' '}
            {r.dtc_codes?.length ? `codes ${r.dtc_codes.join(', ')}` : 'aucun code'} ·{' '}
            {r.mode06_failed ? `${r.mode06_failed} autotest(s) hors limites` : 'autotests OK ou non lus'} ·{' '}
            {new Date(r.created_at).toLocaleString('fr-FR')} · {r.reason === 'auto' ? 'automatique' : 'à la demande'} · {r.model}
            <br />
            Analyse indicative : à confirmer par les vérifications avant de remplacer une pièce.
          </div>
        </>
      )}

      {ai.configured && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14, alignItems: 'center' }}>
          <button className="action-btn" onClick={runNow} disabled={busy || ai.status === 'running'}>
            <RefreshCw size={15} /> {r ? 'Relancer l’analyse' : 'Analyser maintenant'}
          </button>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(ai.auto)} onChange={toggleAuto} />
            Analyse automatique au branchement du câble
          </label>
        </div>
      )}
    </div>
  );
}
