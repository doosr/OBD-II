import React, { useLayoutEffect, useRef, useState } from 'react';

// Graphique X/Y en SVG (pas de bibliothèque) : courbes, zones, points, info-bulle au survol.
// Un seul axe Y par graphique (deux grandeurs = deux graphiques). Couleurs des courbes :
// palette validée sur le fond sombre (bleu #338ced, orange #e76624, vert #0aac23).
//  series  : [{ id, label, color, width, dash, points: [{x, y}], endLabel, dots, legend }]
//            line: false = points seuls (nuage) ; dotRadius ; point.o = opacité du point (0-1)
//  xBands  : zones verticales [{ from, to, color, label, border }] ; yBands : zones horizontales
//  markers : [{ x, y, color, label }]
//  hoverX / onHoverX : position du curseur, partageable entre graphiques
//  tooltip(x) → { title, rows: [{ label, value, color, dash }] }
export const CHART_COLORS = { blue: '#338ced', orange: '#e76624', green: '#0aac23', ink2: '#8892b0' };

const MARGIN = { left: 52, right: 44, top: 14, bottom: 36 };
const GRID = 'rgba(128,140,160,0.18)';   // gris neutre : lisible en thème sombre et blanc
const AXIS = 'rgba(128,140,160,0.5)';

function useWidth(ref, fallback = 640) {
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => setW(Math.max(280, el.clientWidth || fallback));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, fallback]);
  return w;
}

// Étiquettes en bout de courbe, écartées d'au moins 13 px pour ne pas se chevaucher
function endLabels(series, sx, sy, top) {
  const out = series.filter((s) => s.endLabel && s.points.length).map((s) => {
    const p = s.endLabel.at || s.points[s.points.length - 1];
    return { key: `${s.id}-lbl`, text: s.endLabel.text, x: sx(p.x) + 5, y: Math.max(sy(p.y) + 4, top + 10) };
  });
  out.sort((a, b) => a.y - b.y);
  for (let i = 1; i < out.length; i++) {
    if (Math.abs(out[i].x - out[i - 1].x) < 60 && out[i].y - out[i - 1].y < 13) out[i].y = out[i - 1].y + 13;
  }
  return out;
}

export function LegendSwatch({ color, dash, band, dot, border }) {
  if (band) return <span className="chart-swatch-band" style={border ? { background: color, borderColor: border } : { background: color }} />;
  if (dot) {
    return (
      <svg width="20" height="10" aria-hidden="true" style={{ flex: 'none' }}>
        <circle cx="10" cy="5" r="4" fill={color} />
      </svg>
    );
  }
  return (
    <svg width="20" height="8" aria-hidden="true" style={{ flex: 'none' }}>
      <line x1="1" y1="4" x2="19" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash || undefined} strokeLinecap="round" />
    </svg>
  );
}

export default function XYChart({
  height = 240,
  xDomain,
  yDomain,
  xTicks = [],
  yTicks = [],
  xFormat = (v) => String(v),
  yFormat = (v) => String(v),
  xLabel = '',
  yLabel = '',
  series = [],
  xBands = [],
  yBands = [],
  markers = [],
  hoverX = null,
  onHoverX,
  xStep = 1,
  tooltip,
  ariaLabel = '',
  rightMargin = MARGIN.right   // place des étiquettes directes en bout de courbe
}) {
  const M = { ...MARGIN, right: rightMargin };
  const boxRef = useRef(null);
  const width = useWidth(boxRef);
  const [localHover, setLocalHover] = useState(null);
  const hx = onHoverX ? hoverX : localHover;
  const setHx = onHoverX || setLocalHover;

  const [x0, x1] = xDomain;
  const [y0, y1] = yDomain;
  const pw = width - M.left - M.right;
  const ph = height - M.top - M.bottom;
  const sx = (x) => M.left + ((x - x0) / (x1 - x0 || 1)) * pw;
  const sy = (y) => M.top + ph - ((y - y0) / (y1 - y0 || 1)) * ph;
  const clampX = (x) => Math.min(x1, Math.max(x0, x));

  function moveTo(clientX, el) {
    const r = el.getBoundingClientRect();
    const px = M.left + ((clientX - r.left) / r.width) * pw;
    setHx(clampX(x0 + ((px - M.left) / pw) * (x1 - x0)));
  }
  function onKey(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const start = hx === null ? x0 : hx;
    setHx(clampX(start + (e.key === 'ArrowRight' ? xStep : -xStep)));
  }

  const tip = hx !== null && tooltip ? tooltip(hx) : null;
  const tipLeft = hx !== null ? sx(hx) : 0;
  const tipOnLeft = tipLeft > width * 0.6;
  const legendSeries = series.filter((s) => s.legend !== false && s.label);
  const legendBands = [...xBands, ...yBands].filter((b) => b.label);

  const pathOf = (pts) => pts
    .filter((p) => p.y !== null && p.y !== undefined && Number.isFinite(p.y))
    .map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`)
    .join('');

  return (
    <div className="xy-chart" ref={boxRef}>
      {(legendSeries.length >= 2 || legendBands.length > 0) && (
        <div className="chart-legend">
          {legendSeries.map((s) => (
            <span key={s.id}><LegendSwatch color={s.color} dash={s.dash} dot={s.line === false} /> {s.label}</span>
          ))}
          {legendBands.map((b) => (
            <span key={b.label}><LegendSwatch color={b.color} band border={b.border} /> {b.label}</span>
          ))}
        </div>
      )}
      <div
        style={{ position: 'relative' }}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setHx(null)}
        aria-label={ariaLabel ? `${ariaLabel} — flèches gauche / droite pour lire les valeurs` : undefined}
        role="img"
      >
        <svg width={width} height={height} style={{ display: 'block' }}>
          {/* Zones (plage éco…) */}
          {xBands.map((b) => (
            <rect key={`xb-${b.label}`} x={sx(Math.max(b.from, x0))} y={M.top}
              width={Math.max(0, sx(Math.min(b.to, x1)) - sx(Math.max(b.from, x0)))} height={ph} fill={b.color} />
          ))}
          {yBands.map((b) => (
            <rect key={`yb-${b.label}`} x={M.left} y={sy(Math.min(b.to, y1))}
              width={pw} height={Math.max(0, sy(Math.max(b.from, y0)) - sy(Math.min(b.to, y1)))} fill={b.color} />
          ))}

          {/* Grille et axes : traits fins, pleins */}
          {yTicks.map((t) => (
            <g key={`yt-${t}`}>
              <line x1={M.left} x2={M.left + pw} y1={sy(t)} y2={sy(t)} stroke={t === y0 ? AXIS : GRID} />
              <text x={M.left - 6} y={sy(t) + 4} textAnchor="end" className="chart-tick">{yFormat(t)}</text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={`xt-${t}`} x={sx(t)} y={M.top + ph + 16} textAnchor="middle" className="chart-tick">{xFormat(t)}</text>
          ))}
          <line x1={M.left} x2={M.left} y1={M.top} y2={M.top + ph} stroke={AXIS} />
          {yLabel && <text x={M.left} y={M.top - 4} className="chart-axis-title">{yLabel}</text>}
          {xLabel && <text x={M.left + pw} y={height - 4} textAnchor="end" className="chart-axis-title">{xLabel}</text>}

          {/* Courbes */}
          <defs>
            <clipPath id={`clip-${ariaLabel.replace(/\W/g, '')}`}>
              <rect x={M.left} y={M.top - 2} width={pw} height={ph + 4} />
            </clipPath>
          </defs>
          <g clipPath={`url(#clip-${ariaLabel.replace(/\W/g, '')})`}>
            {series.filter((s) => s.line !== false).map((s) => (
              <path key={s.id} d={pathOf(s.points)} fill="none" stroke={s.color} strokeWidth={s.width || 2}
                strokeDasharray={s.dash || undefined} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {series.filter((s) => s.dots).map((s) => s.points.map((p, i) => (
              <circle key={`${s.id}-d${i}`} cx={sx(p.x)} cy={sy(p.y)} r={s.dotRadius || 4} fill={s.color}
                fillOpacity={p.o ?? 1} stroke="var(--bg2)" strokeWidth={s.dotRadius && s.dotRadius < 4 ? 1 : 2} />
            )))}
          </g>
          {/* Étiquettes directes, encre du texte (pas la couleur de la courbe) */}
          {endLabels(series, sx, sy, M.top).map((l) => (
            <text key={l.key} x={l.x} y={l.y} className="chart-end-label">{l.text}</text>
          ))}

          {/* Points remarquables (maintenant…) */}
          {markers.filter((m) => m.x >= x0 && m.x <= x1 && m.y >= y0 && m.y <= y1).map((m) => (
            <g key={`mk-${m.label}`}>
              <circle cx={sx(m.x)} cy={sy(m.y)} r="6" fill={m.color} stroke="var(--bg2)" strokeWidth="2" />
              <text x={sx(m.x) + 9} y={sy(m.y) - 8} className="chart-end-label">{m.label}</text>
            </g>
          ))}

          {/* Curseur */}
          {hx !== null && (
            <line x1={sx(hx)} x2={sx(hx)} y1={M.top} y2={M.top + ph} stroke="rgba(128,140,160,0.6)" />
          )}
          <rect x={M.left} y={M.top} width={pw} height={ph} fill="transparent"
            onMouseMove={(e) => moveTo(e.clientX, e.currentTarget)} onMouseLeave={() => setHx(null)}
            onTouchMove={(e) => e.touches[0] && moveTo(e.touches[0].clientX, e.currentTarget)} />
        </svg>

        {tip && (
          <div className="chart-tooltip" style={tipOnLeft ? { right: width - tipLeft + 12 } : { left: tipLeft + 12 }}>
            <div className="chart-tooltip-title">{tip.title}</div>
            {tip.rows.map((r) => (
              <div key={r.label} className="chart-tooltip-row">
                {r.color ? <LegendSwatch color={r.color} dash={r.dash} dot={r.dot} /> : <span style={{ width: 20 }} />}
                <span>{r.label}</span>
                <strong>{r.value}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
