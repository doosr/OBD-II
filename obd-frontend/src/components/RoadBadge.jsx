import React from 'react';
import { useRoadLive } from '../lib/roadInfo';

// Panneau de limitation (rond rouge) ; « ≈ » : limitation estimée (route sans limitation connue)
export function SpeedSign({ limit, estimated, size = 64 }) {
  return (
    <div
      className={`speed-sign ${estimated ? 'est' : ''}`}
      style={{ width: size, height: size, borderWidth: Math.max(4, Math.round(size * 0.11)), fontSize: size * (String(limit || '').length > 2 ? 0.32 : 0.38) }}
      title={estimated ? 'Limitation estimée : route sans limitation connue dans OpenStreetMap' : 'Limitation de vitesse (OpenStreetMap)'}
    >
      {limit ? <span>{estimated ? '≈' : ''}{limit}</span> : <span className="speed-sign-none">?</span>}
    </div>
  );
}

// Limitation et vitesse en bas de l'écran, sur toutes les pages (GPS du téléphone actif)
export default function RoadBadge() {
  const live = useRoadLive();
  if (!live || (!live.limit && !live.speed)) return null;
  return (
    <div className={`road-badge ${live.level || ''}`} aria-live="polite">
      {live.limit ? <SpeedSign limit={live.limit} estimated={live.limitSrc === 'est'} size={46} /> : null}
      <div className="road-badge-speed">
        <b>{Math.round(live.speed || 0)}</b>
        <small>km/h</small>
      </div>
    </div>
  );
}
