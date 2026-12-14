import React, { useMemo } from 'react';
import { Zap } from 'lucide-react';
import { hasNum } from '../lib/pids';
import XYChart, { CHART_COLORS } from './XYChart';
import { KW_PER_CH, fmt, interp, niceMax, niceStep, ticks } from '../lib/scale';

// Puissance en temps réel : chaque lecture du boîtier est un point (régime, couple) ; sa
// puissance se lit sur les courbes d'égale puissance (P = C × N ÷ 9 549). Les points des
// 3 dernières minutes restent affichés, les plus anciens s'estompent.
const WINDOW_MS = 3 * 60 * 1000;
const MAX_POINTS = 240;
const X0 = 500;                                   // tr/min : début de l'axe (ralenti visible)
const ISO_COLOR = 'rgba(136, 146, 176, 0.5)';     // encre secondaire atténuée : repères, pas des données
const kwOf = (nm, rpm) => (nm * rpm) / 9549;

// Couple d'une lecture. pid : calculé par le moteur (PID 62 × 63). load : estimé = charge
// calculée (PID 04) × couple maxi constructeur à ce régime (la charge est la part de l'air,
// ou du carburant en diesel, du plein régime à ce régime : approximation).
function torqueOf(src, rpm, mode, spec) {
  if (mode === 'pid') return hasNum(src.tq_nm) ? Number(src.tq_nm) : null;
  if (mode === 'load' && hasNum(src.load) && spec) {
    const tmax = interp(spec.points, rpm, 'torqueNm', true);
    return hasNum(tmax) ? Math.round((tmax * Number(src.load)) / 100) : null;
  }
  return null;
}

const timeOf = (t) => {
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
};

export default function PowerMapCard({ liveData, streamData, profile }) {
  const spec = profile?.specCurve || null;
  const meas = profile?.measuredCurve || [];
  const peak = profile?.peak || null;
  const liveTq = liveData?.drive?.torque_nm;

  // Lectures moteur tournant des 3 dernières minutes (temps de la dernière lecture)
  const recent = useMemo(() => {
    const s = (streamData || []).filter((p) => hasNum(p.rpm) && p.rpm >= 400 && timeOf(p.t) !== null);
    if (!s.length) return [];
    const last = timeOf(s[s.length - 1].t);
    return s.filter((p) => timeOf(p.t) >= last - WINDOW_MS).slice(-MAX_POINTS);
  }, [streamData]);

  let mode = 'none';
  if (hasNum(liveTq) || recent.some((p) => hasNum(p.tq_nm))) mode = 'pid';
  else if (spec && (hasNum(liveData?.load) || recent.some((p) => hasNum(p.load)))) mode = 'load';

  const pts = recent
    .map((p) => {
      const y = torqueOf(p, p.rpm, mode, spec);
      return y !== null && y >= 0 ? { x: p.rpm, y, t: timeOf(p.t), kw: kwOf(y, p.rpm) } : null;
    })
    .filter(Boolean);
  const tLast = pts.length ? pts[pts.length - 1].t : 0;
  pts.forEach((p) => { p.o = 0.18 + 0.72 * Math.max(0, 1 - (tLast - p.t) / WINDOW_MS); });

  const rpmNow = Number(liveData?.rpm);
  const running = hasNum(liveData?.rpm) && rpmNow >= 400;
  const tqNow = running ? torqueOf({ tq_nm: liveTq, load: liveData?.load }, rpmNow, mode, spec) : null;
  const kwNow = hasNum(tqNow) && tqNow >= 0 ? kwOf(tqNow, rpmNow) : null;
  const pRef = spec?.powerKw || peak?.powerKw || 0;

  const title = (
    <div className="card-header">
      <div className="card-title"><Zap size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Puissance en temps réel : couple × régime</div>
      {mode === 'load' && <span className="card-badge warn">Couple estimé</span>}
    </div>
  );

  if (mode === 'none') {
    return (
      <div className="card">
        {title}
        <div className="drive-dim">
          Le diagramme place chaque lecture (régime, couple) et donne sa puissance. Il faut le couple : soit la voiture le
          donne (PID 62 et 63), soit il est estimé avec la charge moteur et le couple maxi constructeur. Pour l’estimation,
          renseignez dans l’onglet Véhicule la puissance maxi, le couple maxi et leurs régimes.
        </div>
      </div>
    );
  }

  // Axes : jusqu'au régime maxi (ou plus si la voiture monte plus haut), couple maxi + 12 %
  const maxRpm = Math.max(profile?.redline || 6000, ...pts.map((p) => p.x * 1.03), running ? rpmNow * 1.03 : 0);
  const xMax = Math.ceil(maxRpm / 500) * 500;
  const tTop = Math.max(spec?.torqueNm || 0, ...meas.map((p) => p.torqueNm), ...pts.map((p) => p.y), tqNow || 0, 50);
  const yT = niceMax(tTop * 1.12);
  const pTop = Math.max(pRef, ...meas.map((p) => p.powerKw), ...pts.map((p) => p.kw), kwNow || 0, 20);
  const pStep = niceStep(pTop, 5);

  // Courbes d'égale puissance : C = P × 9 549 ÷ N, du haut du graphique jusqu'au bout de l'axe
  const iso = ticks(pStep, pTop, pStep)
    .map((P) => {
      const nStart = Math.max(X0, (P * 9549) / yT);
      if (nStart >= xMax) return null;
      const points = [];
      for (let i = 0; i <= 40; i++) {
        const n = nStart * (xMax / nStart) ** (i / 40);
        points.push({ x: n, y: (P * 9549) / n });
      }
      return { id: `iso${P}`, label: '', legend: false, color: ISO_COLOR, width: 1, points, endLabel: { text: `${fmt(P)} kW` } };
    })
    .filter(Boolean);

  const series = [
    { id: 'legend-iso', label: 'Même puissance (kW)', color: ISO_COLOR, points: [] },
    ...iso
  ];
  if (spec) {
    series.push({ id: 'spec', label: 'Couple maxi constructeur (forme approchée)', color: CHART_COLORS.orange, dash: '6 4', points: spec.points.map((p) => ({ x: p.rpm, y: p.torqueNm })) });
  } else if (meas.length) {
    series.push({ id: 'meas', label: 'Couple maxi mesuré sur cette voiture', color: CHART_COLORS.orange, points: meas.map((p) => ({ x: p.rpm, y: p.torqueNm })) });
  }
  series.push({
    id: 'pts',
    label: `${mode === 'load' ? 'Points estimés' : 'Points mesurés'} (3 dernières minutes)`,
    color: CHART_COLORS.blue,
    line: false,
    dots: true,
    dotRadius: 3.5,
    points: pts
  });

  const markers = hasNum(kwNow) ? [{ x: rpmNow, y: tqNow, color: CHART_COLORS.blue, label: `maintenant · ${fmt(kwNow, 1)} kW` }] : [];
  const lastRows = [...pts].reverse().slice(0, 15);

  return (
    <div className="card">
      {title}

      <div className="perf-live">
        <div className="perf-live-tile">
          <div className="perf-live-label">Régime</div>
          <div className="perf-live-value">{running ? fmt(rpmNow) : '—'} <small>tr/min</small></div>
        </div>
        <div className="perf-live-tile">
          <div className="perf-live-label">Couple</div>
          <div className="perf-live-value">{fmt(tqNow)} <small>N·m</small></div>
          <div className="perf-live-sub">
            {mode === 'load'
              ? (hasNum(liveData?.load) ? `estimé : charge ${fmt(liveData.load)} %` : 'charge non lue')
              : (hasNum(liveData?.drive?.torque_pct) ? `${fmt(liveData.drive.torque_pct)} % du couple de référence` : 'calculé par le moteur')}
          </div>
        </div>
        <div className="perf-live-tile">
          <div className="perf-live-label">Puissance</div>
          <div className="perf-live-value">{fmt(kwNow, 1)} <small>kW</small></div>
          <div className="perf-live-sub">{hasNum(kwNow) ? `${fmt(kwNow / KW_PER_CH)} ch` : 'moteur arrêté'}</div>
        </div>
        {pRef > 0 && (
          <div className="perf-live-tile">
            <div className="perf-live-label">Part de la puissance maxi</div>
            <div className="perf-live-value">{hasNum(kwNow) ? fmt((kwNow / pRef) * 100) : '—'} <small>%</small></div>
            <div className="perf-live-sub">maxi {spec ? 'constructeur' : 'mesuré'} {fmt(pRef)} kW</div>
          </div>
        )}
      </div>

      <div className="perf-formula">
        Puissance (kW) = couple (N·m) × régime (tr/min) ÷ 9 549
        {hasNum(kwNow) && <> · maintenant : {fmt(tqNow)} × {fmt(rpmNow)} ÷ 9 549 = <strong>{fmt(kwNow, 1)} kW</strong></>}
      </div>

      <XYChart
        ariaLabel="Couple selon le régime, puissance de chaque point"
        height={320}
        xDomain={[X0, xMax]}
        yDomain={[0, yT]}
        xTicks={ticks(1000, xMax, xMax > 5000 ? 1000 : 500)}
        yTicks={ticks(0, yT, niceStep(yT, 5))}
        xFormat={(v) => fmt(v)}
        yFormat={(v) => fmt(v)}
        xLabel="régime (tr/min)"
        yLabel="couple (N·m)"
        series={series}
        markers={markers}
        xStep={100}
        rightMargin={64}
        tooltip={(x) => {
          let best = null;
          for (const p of pts) if (Math.abs(p.x - x) <= 120 && (!best || p.t > best.t)) best = p;
          const rows = [best
            ? {
              label: `${mode === 'load' ? 'Point estimé' : 'Point mesuré'} il y a ${fmt((tLast - best.t) / 1000)} s`,
              value: `${fmt(best.y)} N·m · ${fmt(best.kw, 1)} kW`,
              color: CHART_COLORS.blue,
              dot: true
            }
            : { label: 'Aucun point récent à ce régime', value: '—' }];
          const tmax = spec ? interp(spec.points, x, 'torqueNm') : null;
          if (hasNum(tmax)) rows.push({ label: 'Couple maxi constructeur', value: `${fmt(tmax)} N·m · ${fmt(kwOf(tmax, x), 1)} kW`, color: CHART_COLORS.orange, dash: '6 4' });
          return { title: `${fmt(Math.round(x / 50) * 50)} tr/min`, rows };
        }}
      />

      <div className="drive-dim" style={{ marginTop: 6 }}>
        Chaque point est une lecture du boîtier : son régime (horizontal) et son couple (vertical). Sa puissance se lit sur les
        courbes grises d’égale puissance : plus le point est haut et à droite, plus le moteur donne de puissance.
        {pts.length ? ` ${pts.length} points sur les 3 dernières minutes ; les plus anciens s’estompent.` : ' En attente de lectures, moteur tournant.'}
        {mode === 'load' && ' Couple estimé : cette voiture ne donne pas son couple (PID 62 / 63) ; estimation = charge moteur (PID 04) × couple maxi constructeur à ce régime, approximative surtout à faible charge.'}
      </div>

      {lastRows.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="drive-dim" style={{ cursor: 'pointer' }}>Voir les derniers points</summary>
          <table className="perf-table" style={{ marginTop: 6 }}>
            <thead>
              <tr><th>Heure</th><th>Régime</th><th>Couple{mode === 'load' ? ' (estimé)' : ''}</th><th>Puissance</th></tr>
            </thead>
            <tbody>
              {lastRows.map((p, i) => (
                <tr key={`${p.t}-${i}`}>
                  <td>{new Date(p.t).toLocaleTimeString('fr-FR')}</td>
                  <td>{fmt(p.x)} tr/min</td>
                  <td>{fmt(p.y)} N·m</td>
                  <td>{fmt(p.kw, 1)} kW ({fmt(p.kw / KW_PER_CH)} ch)</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
