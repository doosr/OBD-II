import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import { PIDS, PID_BY_KEY, formatPid } from '../lib/pids';

const WINDOWS = [
  { id: 60, label: '1 min' },
  { id: 300, label: '5 min' },
  { id: 900, label: '15 min' },
  { id: 0, label: 'Tout' }
];

const DEFAULT_SELECTION = ['rpm', 'speed', 'temp', 'volt'];

function computeStats(points, key) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  points.forEach((p) => {
    const v = p[key];
    if (v === undefined || v === null || Number.isNaN(v)) return;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    n += 1;
  });
  if (n === 0) return null;
  return { min, max, avg: sum / n, last: points[points.length - 1]?.[key] };
}

function PidChart({ def, points, stats, hoverIdx, onHover }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(600);
  const height = 120;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0].contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padTop = 8;
    const padBottom = 8;
    const plotH = height - padTop - padBottom;

    // Grille horizontale
    ctx.strokeStyle = 'rgba(128,140,160,0.16)';   // thème sombre et blanc
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = Math.round(padTop + (plotH / 4) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    if (!stats || points.length < 2) return;

    let lo = stats.min;
    let hi = stats.max;
    if (hi - lo < 1e-6) {
      const pad = Math.abs(hi) * 0.05 || 1;
      lo -= pad;
      hi += pad;
    } else {
      const pad = (hi - lo) * 0.08;
      lo -= pad;
      hi += pad;
    }
    const yOf = (v) => padTop + plotH - ((v - lo) / (hi - lo)) * plotH;
    const step = width / (points.length - 1);

    // Seuils d'alerte
    const thresholds = [
      def.warn !== undefined && { v: def.warn, c: 'rgba(255,145,0,0.55)' },
      def.crit !== undefined && { v: def.crit, c: 'rgba(255,23,68,0.6)' },
      def.warnLow !== undefined && { v: def.warnLow, c: 'rgba(255,145,0,0.55)' },
      def.critLow !== undefined && { v: def.critLow, c: 'rgba(255,23,68,0.6)' }
    ].filter(Boolean);
    ctx.setLineDash([4, 4]);
    thresholds.forEach((t) => {
      if (t.v < lo || t.v > hi) return;
      ctx.strokeStyle = t.c;
      ctx.beginPath();
      ctx.moveTo(0, yOf(t.v));
      ctx.lineTo(width, yOf(t.v));
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Zone remplie + courbe
    ctx.beginPath();
    let started = false;
    points.forEach((p, i) => {
      const v = p[def.key];
      if (v === undefined || v === null) return;
      const x = i * step;
      const y = yOf(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(width, padTop + plotH);
    ctx.lineTo(0, padTop + plotH);
    ctx.closePath();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = def.color;
    ctx.fill();
    ctx.globalAlpha = 1;

    // Curseur de survol
    if (hoverIdx !== null && hoverIdx < points.length) {
      const x = hoverIdx * step;
      ctx.strokeStyle = 'rgba(224,230,240,0.45)';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      const v = points[hoverIdx][def.key];
      if (v !== undefined && v !== null) {
        ctx.fillStyle = def.color;
        ctx.beginPath();
        ctx.arc(x, yOf(v), 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [points, stats, width, hoverIdx, def]);

  function handleMove(e) {
    if (points.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    onHover(Math.max(0, Math.min(points.length - 1, Math.round(ratio * (points.length - 1)))));
  }

  const hoverVal = hoverIdx !== null ? points[hoverIdx]?.[def.key] : undefined;

  return (
    <div className="pid-chart">
      <div className="pid-chart-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="pid-swatch" style={{ background: def.color }} />
          <strong>{def.label}</strong>
          <span style={{ color: 'var(--text3)', fontSize: '0.74rem' }}>{def.unit}</span>
        </div>
        <div className="pid-stats mono">
          <span>
            <em>min</em> {stats ? formatPid(def.key, stats.min) : '—'}
          </span>
          <span>
            <em>moy</em> {stats ? formatPid(def.key, stats.avg) : '—'}
          </span>
          <span>
            <em>max</em> {stats ? formatPid(def.key, stats.max) : '—'}
          </span>
          <span className="pid-now" style={{ color: def.color }}>
            {formatPid(def.key, hoverIdx !== null ? hoverVal : stats?.last)}
          </span>
        </div>
      </div>
      <div ref={wrapRef} onMouseMove={handleMove} onMouseLeave={() => onHover(null)} style={{ cursor: 'crosshair' }}>
        <canvas ref={canvasRef} style={{ display: 'block' }} />
      </div>
    </div>
  );
}

function exportCsv(points, vehicle) {
  const keys = PIDS.map((p) => p.key);
  const header = ['horodatage', ...PIDS.map((p) => `${p.label} (${p.unit})`)];
  const rows = points.map((pt) => [pt.t, ...keys.map((k) => (pt[k] ?? ''))]);
  const csv = [header, ...rows]
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';'))
    .join('\r\n');
  // BOM pour qu'Excel lise correctement les accents
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const name = [vehicle?.make, vehicle?.model].filter(Boolean).join('_').replace(/\s+/g, '_') || 'vehicule';
  a.href = url;
  a.download = `obd_${name}_${stamp}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ChartsSection({ streamData, activeVehicle, notify }) {
  const [selected, setSelected] = useState(DEFAULT_SELECTION);
  const [windowSec, setWindowSec] = useState(300);
  const [frozen, setFrozen] = useState(null);
  const [hoverIdx, setHoverIdx] = useState(null);

  const source = frozen || streamData;

  const points = useMemo(() => {
    if (!windowSec || source.length === 0) return source;
    const lastTs = Date.parse(source[source.length - 1].t);
    if (Number.isNaN(lastTs)) return source.slice(-Math.ceil(windowSec / 1.2));
    const from = lastTs - windowSec * 1000;
    return source.filter((p) => Date.parse(p.t) >= from);
  }, [source, windowSec]);

  const statsByKey = useMemo(() => {
    const out = {};
    selected.forEach((k) => {
      out[k] = computeStats(points, k);
    });
    return out;
  }, [points, selected]);

  // Empêche un index de survol hors bornes quand la fenêtre change
  useEffect(() => {
    if (hoverIdx !== null && hoverIdx >= points.length) setHoverIdx(null);
  }, [points.length, hoverIdx]);

  function togglePid(key) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function handleExport() {
    if (points.length === 0) {
      notify('Aucune donnée à exporter', 'error');
      return;
    }
    exportCsv(points, activeVehicle);
    notify(`${points.length} mesures exportées en CSV`, 'ok');
  }

  const hoverTime =
    hoverIdx !== null && points[hoverIdx] ? new Date(points[hoverIdx].t).toLocaleTimeString('fr-FR') : null;
  const spanSec =
    points.length > 1 ? Math.round((Date.parse(points[points.length - 1].t) - Date.parse(points[0].t)) / 1000) : 0;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div className="card-title">📈 Graphiques PID</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="segmented">
              {WINDOWS.map((w) => (
                <button
                  key={w.id}
                  className={windowSec === w.id ? 'active' : ''}
                  onClick={() => setWindowSec(w.id)}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <button
              className={`topbar-btn ${frozen ? 'active' : ''}`}
              onClick={() => setFrozen(frozen ? null : [...streamData])}
            >
              {frozen ? <Play size={14} /> : <Pause size={14} />} {frozen ? 'Reprendre' : 'Pause'}
            </button>
            <button className="action-btn" onClick={handleExport}>
              <Download size={15} /> Export CSV
            </button>
          </div>
        </div>

        <div className="pid-picker">
          {PIDS.map((p) => {
            const on = selected.includes(p.key);
            return (
              <button
                key={p.key}
                className={`pid-chip ${on ? 'on' : ''}`}
                style={on ? { borderColor: p.color, color: p.color } : undefined}
                onClick={() => togglePid(p.key)}
                aria-pressed={on}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="pid-meta">
          {frozen ? '⏸ En pause' : points.length ? '● En direct' : 'En attente de données'} · {points.length} mesures ·{' '}
          {spanSec >= 60 ? `${Math.floor(spanSec / 60)} min ${spanSec % 60} s` : `${spanSec} s`}
          {hoverTime && <span style={{ color: 'var(--cyan)' }}> · curseur {hoverTime}</span>}
        </div>
      </div>

      {selected.length === 0 ? (
        <div className="card empty-state">Sélectionnez au moins un PID ci-dessus.</div>
      ) : points.length < 2 ? (
        <div className="card empty-state">
          Pas encore assez de mesures. Branchez le boîtier Diaginov ou lancez le simulateur dans <strong>Contrôles</strong>.
        </div>
      ) : (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {selected.map((key) => (
            <PidChart
              key={key}
              def={PID_BY_KEY[key]}
              points={points}
              stats={statsByKey[key]}
              hoverIdx={hoverIdx}
              onHover={setHoverIdx}
            />
          ))}
        </div>
      )}
    </div>
  );
}
