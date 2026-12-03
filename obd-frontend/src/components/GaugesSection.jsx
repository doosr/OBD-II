import React from 'react';
import { hasNum } from '../lib/pids';

const GAUGE_DEFS = [
  { key: 'rpm', label: 'RPM', unit: 'tr/min', max: 7000, color: 'var(--cyan)' },
  { key: 'speed', label: 'Vitesse', unit: 'km/h', max: 220, color: 'var(--cyan)' },
  { key: 'temp', label: 'Température LDR', unit: '°C', max: 130, color: 'var(--orange)', warn: 95, crit: 105 },
  { key: 'volt', label: 'Batterie', unit: 'V', max: 16, color: 'var(--green)', decimals: 1 },
  { key: 'load', label: 'Charge Moteur', unit: '%', max: 100, color: 'var(--purple)' },
  { key: 'map', label: 'MAP', unit: 'kPa', max: 255, color: 'var(--cyan2)' },
  { key: 'tps', label: 'Papillon', unit: '%', max: 100, color: 'var(--purple)' },
  { key: 'maf', label: 'Débit Air MAF', unit: 'g/s', max: 65, color: 'var(--cyan)', decimals: 1 },
  { key: 'o2', label: 'Sonde O₂ B1S1', unit: 'V', max: 1.1, color: 'var(--yellow)', decimals: 3 },
  { key: 'stft', label: 'STFT B1', unit: '%', max: 25, color: 'var(--green)', decimals: 1 },
  { key: 'ltft', label: 'LTFT B1', unit: '%', max: 25, color: 'var(--green)', decimals: 1 },
  { key: 'frp', label: 'Pression Rail', unit: 'bar', max: 2000, color: 'var(--orange)' },
  { key: 'fuel_level', label: 'Niveau Carburant', unit: '%', max: 100, color: 'var(--cyan)' },
  { key: 'oil_temp', label: 'Huile Moteur', unit: '°C', max: 150, color: 'var(--orange)', warn: 120, crit: 140 },
  { key: 'amb_temp', label: 'Température Ambiante', unit: '°C', max: 50, color: 'var(--cyan2)' },
  { key: 'ign', label: 'Avance Allumage', unit: '° BTDC', max: 50, color: 'var(--purple)' }
];

function evaluateHealthPills(d) {
  if (!d) {
    return {
      volt: { label: 'En attente', color: 'var(--text3)' },
      temp: { label: 'En attente', color: 'var(--text3)' },
      trim: { label: 'En attente', color: 'var(--text3)' },
      mon: { label: 'En attente', color: 'var(--text3)' }
    };
  }

  const v = Number(d.volt || 0);
  const volt =
    v <= 0
      ? { label: '—', color: 'var(--text3)' }
      : v < 11.8 || v > 15.2
      ? { label: `${v.toFixed(1)}V Critique`, color: 'var(--red)' }
      : v < 12.4
      ? { label: `${v.toFixed(1)}V Faible`, color: 'var(--orange)' }
      : { label: v >= 13.4 ? `${v.toFixed(1)}V Charge OK` : `${v.toFixed(1)}V OK`, color: 'var(--green)' };

  const t = Number(d.temp || 0);
  const temp =
    t <= 0
      ? { label: '—', color: 'var(--text3)' }
      : t >= 105
      ? { label: `${Math.round(t)}°C Surchauffe`, color: 'var(--red)' }
      : t >= 97
      ? { label: `${Math.round(t)}°C Élevée`, color: 'var(--orange)' }
      : { label: `${Math.round(t)}°C Nominal`, color: 'var(--green)' };

  const trimVal = hasNum(d.stft) && hasNum(d.ltft) ? Number(d.stft) + Number(d.ltft) : null;
  const trim =
    trimVal === null
      ? { label: '—', color: 'var(--text3)' }
      : Math.abs(trimVal) > 15
      ? { label: `${trimVal.toFixed(1)}% Critique`, color: 'var(--red)' }
      : Math.abs(trimVal) > 8
      ? { label: `${trimVal.toFixed(1)}% Dérive`, color: 'var(--orange)' }
      : { label: `${trimVal.toFixed(1)}% Optimal`, color: 'var(--green)' };

  const ready = ['sys_mis', 'sys_cat', 'sys_o2', 'sys_egr', 'sys_evap', 'sys_air'].filter((k) => d[k] !== false).length;
  const mon = { label: `${ready}/6 prêts`, color: ready === 6 ? 'var(--green)' : 'var(--orange)' };

  return { volt, temp, trim, mon };
}

export default function GaugesSection({ liveData }) {
  const pills = evaluateHealthPills(liveData);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🧠 Analyseur Santé &amp; Capteurs Temps Réel</div>
        <span className={`card-badge ${liveData ? 'ok' : 'warn'}`}>{liveData ? 'En direct' : 'En attente'}</span>
      </div>

      <div className="health-banner">
        <div className="health-pill">
          <span>⚡ Batterie / Charge</span>
          <strong style={{ color: pills.volt.color }}>{pills.volt.label}</strong>
        </div>
        <div className="health-pill">
          <span>🌡️ Refroidissement</span>
          <strong style={{ color: pills.temp.color }}>{pills.temp.label}</strong>
        </div>
        <div className="health-pill">
          <span>⛽ Trim Carburant</span>
          <strong style={{ color: pills.trim.color }}>{pills.trim.label}</strong>
        </div>
        <div className="health-pill">
          <span>🔬 Moniteurs OBD</span>
          <strong style={{ color: pills.mon.color }}>{pills.mon.label}</strong>
        </div>
      </div>

      <div className="gauges-grid">
        {GAUGE_DEFS.map((g) => {
          const raw = liveData?.[g.key];
          const hasVal = raw !== undefined && raw !== null;
          const display = hasVal ? (g.decimals ? Number(raw).toFixed(g.decimals) : Math.round(raw)) : '—';
          const pct = hasVal ? Math.min(100, Math.max(0, (Math.abs(raw) / g.max) * 100)) : 0;
          const isCrit = hasVal && g.crit && raw >= g.crit;
          const isWarn = hasVal && !isCrit && g.warn && raw >= g.warn;
          const valColor = isCrit ? 'var(--red)' : isWarn ? 'var(--orange)' : g.color;
          const barBg = isCrit
            ? 'var(--red)'
            : isWarn
            ? 'var(--orange)'
            : 'linear-gradient(90deg, var(--cyan), var(--purple))';

          return (
            <div key={g.key} className="gauge-card">
              <div className="gauge-label">{g.label}</div>
              <div className="gauge-value" style={{ color: valColor }}>{display}</div>
              <div className="gauge-unit">{g.unit}</div>
              <div className="gauge-bar">
                <div className="gauge-bar-fill" style={{ width: `${pct}%`, background: barBg }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
