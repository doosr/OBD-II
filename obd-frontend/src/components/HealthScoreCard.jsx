import React from 'react';
import { FileText } from 'lucide-react';
import { evaluateLiveHealth, statusColor } from '../lib/health';

function ScoreRing({ score, color }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - score / 100);
  return (
    <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label={`Score santé ${score} sur 100`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="var(--bg)" strokeWidth="11" />
      <circle
        cx="66"
        cy="66"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="11"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        transform="rotate(-90 66 66)"
        style={{ transition: 'stroke-dashoffset 0.6s ease, stroke 0.3s' }}
      />
      <text x="66" y="70" textAnchor="middle" fontFamily="Orbitron, monospace" fontSize="30" fontWeight="900" fill={color}>
        {score}
      </text>
      <text x="66" y="90" textAnchor="middle" fontSize="11" fill="var(--text3)">
        / 100
      </text>
    </svg>
  );
}

export default function HealthScoreCard({ liveData, onOpenActiveReport }) {
  const health = evaluateLiveHealth(liveData);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🩺 Score Santé Véhicule</div>
        <button className="topbar-btn" onClick={onOpenActiveReport}>
          <FileText size={14} /> Rapport imprimable
        </button>
      </div>

      {!health ? (
        <div className="empty-state">
          En attente de données. Branchez le boîtier Diaginov ou lancez le simulateur dans <strong>Contrôles</strong>.
        </div>
      ) : (
        <div className="health-score-layout">
          <div className="health-score-main">
            <ScoreRing score={health.score} color={statusColor(health.verdict.code)} />
            <div>
              <span className={`card-badge ${health.verdict.code === 'ok' ? 'ok' : health.verdict.code === 'warn' ? 'warn' : 'error'}`}>
                {health.verdict.label}
              </span>
              <div style={{ fontSize: '0.8rem', color: 'var(--text2)', marginTop: 6, maxWidth: 220 }}>
                {health.verdict.summary}
              </div>
            </div>
          </div>

          <div className="health-checks">
            {health.checks.map((c) => (
              <div key={c.system} className="health-check-row">
                <span className="health-dot" style={{ background: statusColor(c.status) }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: '0.82rem' }}>{c.system}</strong>
                    <span className="mono" style={{ fontSize: '0.8rem', color: statusColor(c.status) }}>{c.value}</span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text3)', marginTop: 2 }}>
                    {c.detail}
                    {c.penalty > 0 && <span style={{ color: statusColor(c.status) }}> · −{c.penalty} pts</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
