import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hasNum } from '../lib/pids';
import { gearName } from '../lib/twin';

// Frise des rapports engagés : marche d'escalier dans le temps (une ligne par rapport),
// triangles aux passages (▲ montée, ▼ descente), réticule + bulle au survol.

const RANGES = [[120, '2 min'], [300, '5 min'], [0, 'Tout']];
const H = 190;
const PAD = { l: 38, r: 14, t: 14, b: 24 };

const tOf = (p) => Date.parse(p.t);
const fmtClock = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function GearTimeline({ streamData, gearsTotal = 5 }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(640);
  const [range, setRange] = useState(300);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => {
    const pts = (streamData || []).filter((p) => Number.isFinite(tOf(p)));
    if (!pts.length) return null;
    const tEnd = tOf(pts[pts.length - 1]);
    const tStart = range ? tEnd - range * 1000 : tOf(pts[0]);
    const win = pts.filter((p) => tOf(p) >= tStart);
    const withGear = win.filter((p) => hasNum(p.gear) && p.gear > 0);
    if (!withGear.length) return { empty: true };
    const maxGear = Math.max(Number(gearsTotal) || 5, ...withGear.map((p) => Number(p.gear)));
    // Marches : segments continus d'un même rapport ; trou quand aucun rapport n'est engagé
    const runs = [];
    let cur = null;
    const shifts = [];
    let lastGear = null;
    win.forEach((p) => {
      const g = hasNum(p.gear) && p.gear > 0 ? Number(p.gear) : null;
      const t = tOf(p);
      if (g === null) {
        if (cur) { cur.t1 = t; runs.push(cur); cur = null; }
        return;
      }
      if (lastGear !== null && g !== lastGear) shifts.push({ t, from: lastGear, to: g, kind: g > lastGear ? 'up' : 'down', rpm: p.rpm });
      if (cur && cur.g !== g) { cur.t1 = t; runs.push(cur); cur = null; }
      if (!cur) cur = { g, t0: t, t1: t };
      cur.t1 = t;
      lastGear = g;
    });
    if (cur) runs.push(cur);
    return { win, runs, shifts, tStart, tEnd: Math.max(tEnd, tStart + 10000), maxGear };
  }, [streamData, range, gearsTotal]);

  const plotW = width - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const x = (t) => PAD.l + ((t - data.tStart) / (data.tEnd - data.tStart)) * plotW;
  const y = (g) => PAD.t + plotH - (g / data.maxGear) * plotH;

  const onMove = (e) => {
    if (!data?.win) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const t = data.tStart + ((px - PAD.l) / plotW) * (data.tEnd - data.tStart);
    let best = null;
    data.win.forEach((p) => {
      const d = Math.abs(tOf(p) - t);
      if (!best || d < best.d) best = { d, p };
    });
    if (best) setHover(best.p);
  };

  let ticks = [];
  if (data?.win) {
    const span = data.tEnd - data.tStart;
    const step = span <= 150000 ? 30000 : span <= 360000 ? 60000 : span <= 900000 ? 180000 : 300000;
    for (let t = Math.ceil(data.tStart / step) * step; t <= data.tEnd; t += step) ticks.push(t);
  }

  return (
    <div className="twin-timeline" ref={wrap}>
      <div className="twin-timeline-bar">
        <span className="twin-timeline-title">Rapport engagé dans le temps</span>
        <div className="twin-seg small" role="group" aria-label="Durée affichée">
          {RANGES.map(([s, label]) => (
            <button key={label} type="button" className={range === s ? 'on' : ''} onClick={() => setRange(s)}>{label}</button>
          ))}
        </div>
      </div>
      {!data || data.empty ? (
        <div className="twin-timeline-empty">Aucun rapport engagé sur cette durée. La frise se remplit dès que le rapport est connu (PID A4 ou boîte apprise).</div>
      ) : (
        <div style={{ position: 'relative' }}>
          <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Rapport engagé en fonction du temps">
            <defs>
              <linearGradient id="twinTlWash" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#00e5ff" stopOpacity="0.16" />
                <stop offset="1" stopColor="#00e5ff" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {Array.from({ length: data.maxGear + 1 }, (_, g) => (
              <g key={g}>
                <line x1={PAD.l} x2={width - PAD.r} y1={y(g)} y2={y(g)} className="twin-tl-grid" />
                <text x={PAD.l - 8} y={y(g) + 4} textAnchor="end" className="twin-tl-axis">{g === 0 ? 'N' : gearName(g)}</text>
              </g>
            ))}
            {ticks.map((t) => (
              <text key={t} x={x(t)} y={H - 6} textAnchor="middle" className="twin-tl-axis">{fmtClock(t).slice(0, 5)}</text>
            ))}
            {data.runs.map((r, i) => {
              const x0 = x(r.t0);
              const x1 = Math.max(x(r.t1), x0 + 2);
              return (
                <g key={i}>
                  <rect x={x0} y={y(r.g)} width={x1 - x0} height={y(0) - y(r.g)} fill="url(#twinTlWash)" />
                  <line x1={x0} x2={x1} y1={y(r.g)} y2={y(r.g)} className="twin-tl-line" />
                </g>
              );
            })}
            {/* Montants entre deux rapports qui se suivent sans trou */}
            {data.runs.slice(1).map((r, i) => {
              const p = data.runs[i];
              if (Math.abs(p.t1 - r.t0) > 1) return null;
              return <line key={`v${i}`} x1={x(r.t0)} x2={x(r.t0)} y1={y(p.g)} y2={y(r.g)} className="twin-tl-line" />;
            })}
            {data.shifts.map((s, i) => {
              const cx = x(s.t);
              const cy = y(s.to);
              const d = s.kind === 'up' ? `M ${cx} ${cy - 6} L ${cx + 5.5} ${cy + 4} L ${cx - 5.5} ${cy + 4} Z` : `M ${cx} ${cy + 6} L ${cx + 5.5} ${cy - 4} L ${cx - 5.5} ${cy - 4} Z`;
              return <path key={i} d={d} className={`twin-tl-mark ${s.kind}`} />;
            })}
            {hover && (
              <line x1={x(tOf(hover))} x2={x(tOf(hover))} y1={PAD.t} y2={y(0)} className="twin-tl-cross" />
            )}
          </svg>
          {hover && (
            <div className="twin-tl-tip" style={{ left: Math.min(width - 170, Math.max(0, x(tOf(hover)) + 10)) }}>
              <strong>{hasNum(hover.gear) && hover.gear > 0 ? gearName(Number(hover.gear)) : 'Aucun rapport'}</strong>
              <span>{hasNum(hover.rpm) ? `${Math.round(hover.rpm).toLocaleString('fr-FR')} tr/min` : '— tr/min'} · {hasNum(hover.speed) ? `${Math.round(hover.speed)} km/h` : '— km/h'}</span>
              <span className="twin-tl-tip-time">{fmtClock(tOf(hover))}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
