import { hasNum } from './pids';

// Rapport engagé d'une trame (obd-backend/drive_profile.js) : numéro, ou null hors rapport
// (point mort, embrayage, arrêt, apprentissage…)
export function engagedGear(liveData) {
  const d = liveData?.drive;
  return d?.gear_state === 'gear' && Number(d.gear) > 0 ? Number(d.gear) : null;
}

// Position du levier lue dans une boîte automatique (P, R, N, D, S, M), sinon null
export function leverPos(liveData) {
  const l = liveData?.drive?.lever;
  return l?.state === 'read' && l.pos ? String(l.pos) : null;
}

/**
 * Changements de rapport dans l'historique des trames (points { t, rpm, speed, gear, lv }).
 * Un passage = deux rapports engagés différents qui se suivent, même avec un point mort
 * ou un débrayage entre les deux. Régime et vitesse : dernière trame dans l'ancien rapport.
 * Les changements de position du levier (D → M…) sont listés aussi. Plus récent d'abord.
 */
export function shiftHistory(points, max = 40) {
  const events = [];
  let last = null;
  let lastPt = null;
  let lastLv = null;
  (points || []).forEach((pt) => {
    const g = hasNum(pt.gear) && Number(pt.gear) > 0 ? Number(pt.gear) : null;
    if (g !== null) {
      if (last !== null && g !== last) {
        events.push({
          t: pt.t,
          kind: g > last ? 'up' : 'down',
          from: last,
          to: g,
          rpm: hasNum(lastPt?.rpm) ? Number(lastPt.rpm) : null,
          speed: hasNum(lastPt?.speed) ? Number(lastPt.speed) : null,
          rpmAfter: hasNum(pt.rpm) ? Number(pt.rpm) : null
        });
      }
      last = g;
      lastPt = pt;
    }
    if (pt.lv) {
      if (lastLv && pt.lv !== lastLv) {
        events.push({ t: pt.t, kind: 'lever', from: lastLv, to: pt.lv, speed: hasNum(pt.speed) ? Number(pt.speed) : null });
      }
      lastLv = pt.lv;
    }
  });
  return events.reverse().slice(0, max);
}
