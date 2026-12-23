import React from 'react';
import { useRoadSpeedView } from '../lib/roadInfo';

// Panneau de limitation (rond rouge) ; « ≈ » : limitation estimée (route sans limitation connue)
// wet : limitation abaissée par la pluie (règle française), goutte sur le panneau
export function SpeedSign({ limit, estimated, wet = false, size = 64 }) {
  return (
    <div
      className={`speed-sign ${estimated ? 'est' : ''} ${wet ? 'wet' : ''}`}
      style={{ width: size, height: size, borderWidth: Math.max(4, Math.round(size * 0.11)), fontSize: size * (String(limit || '').length > 2 ? 0.32 : 0.38) }}
      title={wet ? 'Limitation par temps de pluie' : estimated ? 'Limitation estimée : route sans limitation connue dans OpenStreetMap' : 'Limitation de vitesse (OpenStreetMap)'}
    >
      {limit ? <span>{estimated ? '≈' : ''}{limit}</span> : <span className="speed-sign-none">?</span>}
      {wet && <i className="speed-sign-wet">💧</i>}
    </div>
  );
}

// Vitesse actuelle de la voiture (compteur, lue par le boîtier) ; « — » sans boîtier connecté
export function CarSpeed({ speed }) {
  return speed === null || speed === undefined
    ? <b title="Vitesse actuelle indisponible : boîtier Diaginov non connecté">—</b>
    : <b title="Vitesse actuelle de la voiture, lue par le boîtier Diaginov">{Math.round(speed)}</b>;
}

// Limitation et vitesse actuelle en bas de l'écran, sur toutes les pages (GPS du téléphone actif,
// ou téléphone dans la voiture vu par le serveur)
export default function RoadBadge({ liveData }) {
  const live = useRoadSpeedView(liveData);
  if (!live || (!live.limit && live.speed === null)) return null;
  const w = live.weather;
  return (
    <div className={`road-badge ${live.level || ''}`} aria-live="polite">
      {w && w.level !== 'ok' && <span className="road-badge-wx" title={w.label}>{w.icon}</span>}
      {live.limit ? <SpeedSign limit={live.limit} estimated={live.limitSrc === 'est'} wet={live.wetLowered} size={46} /> : null}
      <div className="road-badge-speed">
        <CarSpeed speed={live.speed} />
        <small>km/h</small>
      </div>
    </div>
  );
}
