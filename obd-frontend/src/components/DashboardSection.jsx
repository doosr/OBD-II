import React, { useEffect, useMemo, useRef } from 'react';
import { LineChart } from 'lucide-react';
import HealthScoreCard from './HealthScoreCard';
import EcoDriveCard from './EcoDriveCard';
import DriveCard from './DriveCard';
import AiDiagnosisCard from './AiDiagnosisCard';
import Mode06Card from './Mode06Card';
import TwinCard from './TwinCard';
import { fmtKm, fmtNum, hasNum } from '../lib/pids';

// Pourquoi pas de consommation en direct (serveur : fuel_rate.js, frame.fuel_why)
const FUEL_WHY = {
  diesel: 'Diesel : non estimée (pas de débit de carburant OBD)',
  electric: 'Véhicule électrique',
  need_disp: 'Cylindrée à renseigner (onglet Véhicule)',
  no_air: 'Débit d’air non fourni par la voiture',
  off: 'Moteur arrêté'
};

// Consommation estimée par le serveur (débit d'air, ou pression collecteur × cylindrée), lissée
// sur les 5 dernières trames (≈ 10 s) ; moyenne du test en cours (partie estimée)
function FuelCard({ liveData }) {
  const buf = useRef([]);
  const smooth = useMemo(() => {
    if (!liveData) return null;
    if (hasNum(liveData.fuel_lh)) {
      buf.current = [...buf.current.slice(-4), { lh: liveData.fuel_lh, v: hasNum(liveData.speed) ? liveData.speed : 0 }];
    } else {
      buf.current = [];
      return null;
    }
    const n = buf.current.length;
    const lh = buf.current.reduce((s, x) => s + x.lh, 0) / n;
    const v = buf.current.reduce((s, x) => s + x.v, 0) / n;
    return { lh, v };
  }, [liveData?.isoTime]);
  const src = liveData?.fuel_src === 'map' ? 'estimée (pression collecteur)' : 'estimée (débit d’air)';
  const trip = liveData?.trip_fuel;
  const avg = trip && trip.km >= 0.5 ? (100 * trip.l) / trip.km : null;
  let value = '—';
  let unit = '';
  let sub = liveData?.obd_ready ? (FUEL_WHY[liveData?.fuel_why] || 'Non disponible') : 'En attente de la voiture';
  if (smooth) {
    if (smooth.v >= 5) {
      const l100 = (100 * smooth.lh) / smooth.v;
      value = l100 > 99 ? '>99' : fmtNum(l100, 1);
      unit = 'l/100';
      sub = `${fmtNum(smooth.lh, 1)} l/h · ${src}`;
    } else {
      value = fmtNum(smooth.lh, 1);
      unit = 'l/h';
      sub = `à l’arrêt · ${src}`;
    }
  }
  return (
    <div className="stat-card">
      <div className="stat-label">Consommation</div>
      <div className="stat-value">
        {value} {unit && <small style={{ fontSize: '0.6em' }}>{unit}</small>}
      </div>
      <div className="stat-sub">{sub}</div>
      {hasNum(avg) && (
        <div className="stat-sub" style={{ marginTop: 2 }}>Moyenne du test : {fmtNum(avg, 1)} l/100 ({fmtNum(trip.km, 1)} km)</div>
      )}
    </div>
  );
}

// Kilométrage : lu par le boîtier (PID 01 A6), sinon estimé = dernier relevé au compteur saisi sur
// le site + km mesurés par le boîtier depuis (trame : odo_est / odo_driven, sinon la fiche)
function OdometerCard({ liveData, activeVehicle }) {
  const man = activeVehicle?.odometerManual;
  const box = hasNum(liveData?.odometer);
  const live = hasNum(liveData?.odo_est);
  const driven = live ? Number(liveData.odo_driven) || 0 : man && hasNum(man.driven) ? Number(man.driven) : 0;
  const km = box ? liveData.odometer
    : live ? liveData.odo_est
      : man && hasNum(man.km) ? (hasNum(man.estKm) ? man.estKm : man.km) : null;
  const at = man?.at ? new Date(man.at) : null;
  const atText = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString('fr-FR') : '';
  return (
    <div className="stat-card">
      <div className="stat-label">Kilométrage</div>
      <div className="stat-value">
        {fmtKm(km)} <small style={{ fontSize: '0.6em' }}>km</small>
      </div>
      <div className="stat-sub">
        {box
          ? 'Compteur lu dans la voiture'
          : hasNum(km) && driven >= 0.5
            ? `Estimé : relevé${atText ? ` du ${atText}` : ''} + ${fmtKm(Math.round(driven))} km roulés`
            : hasNum(km)
              ? `Relevé au compteur${atText ? ` le ${atText}` : ''}`
            : liveData?.obd_ready ? 'Non fourni par la voiture : à saisir (page Véhicule)' : 'En attente de la voiture'}
      </div>
    </div>
  );
}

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
        <FuelCard liveData={liveData} />
        <OdometerCard liveData={liveData} activeVehicle={activeVehicle} />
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
