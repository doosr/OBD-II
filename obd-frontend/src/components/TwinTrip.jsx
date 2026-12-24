import React from 'react';
import { Lock, MapPin } from 'lucide-react';
import { ROUTE_FREQUENT, ROUTE_KINDS, fmtKm, routeSignText, useRouteSigns } from '../lib/routeSigns';
import { useTripTrack } from '../lib/tripTrack';
import { hazardLabel } from '../lib/voice';
import RoadSignIcon from './RoadSignIcon';

// Panneaux et dangers du trajet dans le jumeau numérique (mêmes données que la page Carte,
// lib/routeSigns.js) : ruban du trajet sur la scène 3D (du départ à la voiture, panneaux à leur
// kilomètre) et liste dans la colonne de droite.

// Trace du trajet et ses panneaux : un seul appel par page (TwinSection)
export function useTwinTrip() {
  const trip = useTripTrack();
  const route = useRouteSigns(trip.track, trip.live);
  return { trip, route };
}

// Sur le ruban, quand deux panneaux se touchent : le plus important reste
const PRIORITY = { camera: 9, rail: 8, school: 7, hazard: 6, curve: 6, stop: 5, toll: 4, limit_sign: 4, bump: 3, no_overtaking: 3, city: 2 };
const MIN_GAP = 4;   // % de la largeur du ruban
const shown = (route) => route.signs.filter((n) => !ROUTE_FREQUENT.has(n.kind) && n.kind !== 'roundabout');
const ago = (s) => (s === null || s === undefined ? '' : s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : `il y a ${Math.round(s / 3600)} h`);

export function TwinTripRibbon({ trip, route }) {
  if (!trip.track?.length || !route.total || !route.lenM) return null;
  const total = route.lenM;
  const items = shown(route);
  const placed = [];
  for (const n of [...items].sort((a, b) => (PRIORITY[b.kind] || 1) - (PRIORITY[a.kind] || 1) || a.dist - b.dist)) {
    const x = Math.min(100, Math.max(0, (n.dist / total) * 100));
    if (placed.some((p) => Math.abs(p.x - x) < MIN_GAP)) continue;
    placed.push({ n, x });
  }
  const hidden = items.length - placed.length;
  const read = Math.min(100, ((route.km * 1000) / total) * 100);
  const end = trip.live ? 'Voiture' : 'Arrivée';
  return (
    <div className="twin-trip">
      <div className="twin-trip-line">
        <i className="twin-trip-read" style={{ width: `${read}%` }} />
        {placed.map(({ n, x }) => (
          <span key={n.id} className="twin-trip-sign" style={{ left: `${x}%` }}>
            <RoadSignIcon kind={n.kind} sub={n.sub} limit={n.kind === 'limit_sign' ? n.limit : null} size={22} title={`${routeSignText(n)} · ${fmtKm(n.dist)}`} />
          </span>
        ))}
        <span className={`twin-trip-car${trip.live ? ' live' : ''}`} title={`${end} · ${fmtKm(total)}`} />
      </div>
      <div className="twin-trip-labels">
        <span>Départ</span>
        <span>
          {route.loading
            ? `Lecture des panneaux du trajet… ${route.done}/${route.total}`
            : `${items.length} panneau${items.length > 1 ? 'x' : ''} et danger${items.length > 1 ? 's' : ''} sur le trajet${hidden ? ` (${hidden} dans la liste)` : ''}`}
        </span>
        <span>{end} · {fmtKm(total)}</span>
      </div>
    </div>
  );
}

// Colonne de droite : nombre par type et liste dans l'ordre du trajet
export function TwinTripPanel({ trip, route, onOpenMap }) {
  const locked = trip.source === 'server' && trip.auth === 'need';
  if (!locked && !trip.track?.length) return null;
  const count = new Map();
  for (const n of route.signs) count.set(n.kind, (count.get(n.kind) || 0) + 1);
  const list = shown(route);
  const firstLimit = route.signs.find((n) => n.kind === 'limit_sign' && n.limit)?.limit || null;
  const status = locked ? '' : route.loading ? `Lecture… ${route.done}/${route.total}` : `${route.km.toLocaleString('fr-FR')} km lus`;
  return (
    <section className="twin-panel">
      <div className="twin-panel-head">
        <span>Panneaux du trajet</span>
        <span className="twin-trip-head-r">
          {status && <span className="twin-panel-sub">{status}</span>}
          {onOpenMap && <button type="button" className="twin-link" onClick={onOpenMap}><MapPin size={12} /> Carte</button>}
        </span>
      </div>
      {locked ? (
        <div className="twin-road-empty">
          Le trajet de la voiture est protégé (donnée personnelle).
          <button type="button" className="topbar-btn" style={{ marginTop: 8 }} onClick={trip.unlock}>
            <Lock size={13} style={{ verticalAlign: '-2px' }} /> Mot de passe atelier
          </button>
        </div>
      ) : (
        <>
          {count.size > 0 && (
            <div className="twin-trip-chips">
              {ROUTE_KINDS.filter((k) => count.has(k)).map((k) => (
                <span key={k} title={hazardLabel(k, '').fr}>
                  <RoadSignIcon kind={k} limit={k === 'limit_sign' ? firstLimit : null} size={18} />
                  <b className="mono">{count.get(k)}</b>
                </span>
              ))}
            </div>
          )}
          {list.length ? (
            <ul className="twin-road-list twin-trip-list">
              {list.map((n) => (
                <li key={n.id} className={`k-${n.kind}`}>
                  <RoadSignIcon kind={n.kind} sub={n.sub} limit={n.kind === 'limit_sign' ? n.limit : null} size={22} />
                  <span>{n.derived ? `Limitation ${n.limit} km/h` : routeSignText(n)}</span>
                  <b>{fmtKm(n.dist)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <div className="twin-road-empty">{route.loading ? 'Lecture des panneaux du trajet…' : 'Aucun panneau ni danger connu sur ce trajet.'}</div>
          )}
          <div className="twin-trip-note">
            {trip.live ? 'Trajet en cours' : `Dernier trajet${trip.ageS !== null ? `, ${ago(trip.ageS)}` : ''}`} · d’après OpenStreetMap
            {count.has('signals') || count.has('crossing') || count.has('give_way') ? ' · feux, passages piétons et cédez-le-passage : comptés' : ''}
          </div>
        </>
      )}
    </section>
  );
}
