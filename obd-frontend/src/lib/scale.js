import { hasNum } from './pids';

// Échelles et formats des graphiques de la page Moteur & Boîte
export const KW_PER_CH = 0.7355;
export const ECO_BAND_FILL = 'rgba(10, 172, 35, 0.11)';   // plage économique / zone optimale
export const fmt = (x, d = 0) => (hasNum(x) ? Number(x).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');

export function niceStep(range, target = 5) {
  const raw = range / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

export function ticks(from, to, step) {
  const out = [];
  for (let v = Math.ceil(from / step) * step; v <= to + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

export function niceMax(v) {
  const step = niceStep(v, 5);
  return Math.ceil(v / step) * step;
}

// Valeur interpolée d'une courbe [{rpm, key}] au régime n ; hors de la courbe : null,
// ou la valeur du bout le plus proche si clamp
export function interp(points, n, key, clamp = false) {
  if (!points?.length) return null;
  if (n < points[0].rpm) return clamp ? points[0][key] : null;
  if (n > points[points.length - 1].rpm) return clamp ? points[points.length - 1][key] : null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (n <= b.rpm) return a[key] + (b[key] - a[key]) * ((n - a.rpm) / (b.rpm - a.rpm || 1));
  }
  return points[points.length - 1][key];
}

export function nearest(points, n, key, maxGap = 200) {
  let best = null;
  for (const p of points || []) if (Math.abs(p.rpm - n) <= maxGap && (!best || Math.abs(p.rpm - n) < Math.abs(best.rpm - n))) best = p;
  return best ? best[key] : null;
}

// « 1750 » ou « 1750-2500 » → [1750, 2500] ; null si absent
export function rpmRange(x) {
  const m = String(x || '').match(/^(\d{3,5})(?:-(\d{3,5}))?$/);
  return m ? [Number(m[1]), Number(m[2] || m[1])] : null;
}
