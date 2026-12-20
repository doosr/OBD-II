import React, { useEffect, useRef } from 'react';
import { LineChart } from 'lucide-react';
import HealthScoreCard from './HealthScoreCard';
import EcoDriveCard from './EcoDriveCard';
import DriveCard from './DriveCard';
import AiDiagnosisCard from './AiDiagnosisCard';
import Mode06Card from './Mode06Card';
import TwinCard from './TwinCard';
import { fmtKm, fmtNum, hasNum } from '../lib/pids';

export default function DashboardSection({
  liveData, streamData, activeVehicle, onOpenActiveReport, onOpenCharts, onOpenPerformance, onOpenTwin, aiState, setAiState, notify
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || streamData.length < 2) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(280, rect.width - 28);
    canvas.height = Math.max(150, rect.height - 28);
    const W = canvas.width;
    const H = canvas.height;

    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(128,140,160,0.16)';   // thème sombre et blanc
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) {
      const y = (H / 5) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const series = [
      { key: 'rpm', color: '#00e5ff', max: 7000, label: 'RPM' },
      { key: 'speed', color: '#8c5cff', max: 220, label: 'Vitesse' },
      { key: 'temp', color: '#ff9100', max: 130, label: 'Temp °C' }
    ];

    series.forEach((s) => {
      ctx.beginPath();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      const step = W / Math.max(1, streamData.length - 1);
      let drawing = false;   // valeur non lue (null) : la courbe s'interrompt au lieu de tomber à 0
      streamData.forEach((pt, idx) => {
        if (!hasNum(pt[s.key])) {
          drawing = false;
          return;
        }
        const y = H - (Number(pt[s.key]) / s.max) * H;
        if (drawing) ctx.lineTo(idx * step, y);
        else ctx.moveTo(idx * step, y);
        drawing = true;
      });
      ctx.stroke();
    });

    ctx.font = '11px Inter, sans-serif';
    series.forEach((s, i) => {
      ctx.fillStyle = s.color;
      ctx.fillRect(W - 125, 10 + i * 18, 12, 12);
      ctx.fillStyle = '#8892b0';
      ctx.fillText(s.label, W - 108, 20 + i * 18);
    });
  }, [streamData]);

  const dtcs = liveData?.dtc || [];
  const temp = liveData?.temp;
  const tempBorder = temp > 105 ? 'var(--red)' : temp > 95 ? 'var(--orange)' : undefined;

  return (
    <div>
      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-label">RPM</div>
          <div className="stat-value">{fmtNum(liveData?.rpm)}</div>
          <div className="stat-sub">Régime moteur</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Vitesse</div>
          <div className="stat-value">
            {fmtNum(liveData?.speed)} <small style={{ fontSize: '0.6em' }}>km/h</small>
          </div>
          <div className="stat-sub">Véhicule</div>
        </div>
        <div className="stat-card" style={{ borderColor: tempBorder }}>
          <div className="stat-label">Température</div>
          <div className="stat-value">
            {fmtNum(liveData?.temp)} <small style={{ fontSize: '0.6em' }}>°C</small>
          </div>
          <div className="stat-sub">Liquide refroidissement</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Batterie</div>
          <div className="stat-value">
            {fmtNum(liveData?.volt, 1)}{' '}
            <small style={{ fontSize: '0.6em' }}>V</small>
          </div>
          <div className="stat-sub">Tension système</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Charge</div>
          <div className="stat-value">
            {fmtNum(liveData?.load)} <small style={{ fontSize: '0.6em' }}>%</small>
          </div>
          <div className="stat-sub">Charge moteur</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Kilométrage</div>
          <div className="stat-value">
            {fmtKm(liveData?.odometer)} <small style={{ fontSize: '0.6em' }}>km</small>
          </div>
          <div className="stat-sub">
            {hasNum(liveData?.odometer)
              ? 'Compteur lu dans la voiture'
              : liveData?.obd_ready ? 'Non disponible sur cette voiture' : 'En attente de la voiture'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">DTC Actifs</div>
          <div className="stat-value" style={{ color: dtcs.length > 0 ? 'var(--red)' : 'var(--green)' }}>
            {dtcs.length}
          </div>
          <div className="stat-sub">Codes défauts</div>
        </div>
      </div>

      {/* Au branchement du câble : diagnostic IA puis autotests, avant le reste */}
      <AiDiagnosisCard aiState={aiState} setAiState={setAiState} notify={notify} />
      <Mode06Card liveData={liveData} />

      <EcoDriveCard liveData={liveData} />
      <DriveCard liveData={liveData} notify={notify} onOpenPerformance={onOpenPerformance} />
      <TwinCard liveData={liveData} activeVehicle={activeVehicle} onOpen={onOpenTwin} />

      <HealthScoreCard liveData={liveData} onOpenActiveReport={onOpenActiveReport} />

      <div className="card">
        <div className="card-header">
          <div className="card-title">📈 Courbes Temps Réel</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="topbar-btn" onClick={onOpenCharts}>
              <LineChart size={14} /> Graphiques avancés
            </button>
            <span className={`card-badge ${liveData ? 'ok' : 'warn'}`}>
              {liveData ? 'En direct' : 'En attente'}
            </span>
          </div>
        </div>
        <div className="chart-container">
          <canvas ref={canvasRef} className="chart-canvas" />
        </div>
      </div>

      {dtcs.length > 0 && (
        <div className="card">
          <div className="card-header">
            <div className="card-title">⚠️ Alertes Actives</div>
            <span className="card-badge error">{dtcs.length} DTC</span>
          </div>
          <div className="dtc-list">
            {dtcs.map((d, idx) => {
              const sev = d.severity === 'critical' ? 'critical' : 'warning';
              return (
                <div key={`${d.code}-${idx}`} className={`dtc-item ${sev}`} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div className="dtc-code" style={{ minWidth: 65 }}>{d.code || '—'}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '0.86rem', color: 'var(--text)' }}>{d.desc || 'Code défaut'}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--purple)', marginTop: 3 }}>
                      {d.system || ''} {d.source ? `• ${d.source}` : ''}
                    </div>
                  </div>
                  <span className={`card-badge ${sev === 'critical' ? 'error' : 'warn'}`}>{sev}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
