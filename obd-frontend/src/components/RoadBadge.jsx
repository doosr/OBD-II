import React from 'react';
import { useRoadView } from '../lib/roadInfo';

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

// Limitation et vitesse en bas de l'écran, sur toutes les pages (GPS du téléphone actif)
export default function RoadBadge() {
  const live = useRoadView();
  if (!live || (!live.limit && !live.speed)) return null;
  const w = live.weather;
  return (
    <div className={`road-badge ${live.level || ''}`} aria-live="polite">
      {w && w.level !== 'ok' && <span className="road-badge-wx" title={w.label}>{w.icon}</span>}
      {live.limit ? <SpeedSign limit={live.limit} estimated={live.limitSrc === 'est'} wet={live.wetLowered} size={46} /> : null}
      <div className="road-badge-speed">
        <b>{Math.round(live.speed || 0)}</b>
        <small>km/h</small>
      </div>
    </div>
  );
}
