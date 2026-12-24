import React from 'react';
import { signSvg } from '../lib/roadSigns';
import { hazardLabel } from '../lib/voice';

// Panneau dessiné (lib/roadSigns.js) pour un panneau ou danger de lib/roadInfo.js
export default function RoadSignIcon({ kind, sub = '', limit = null, size = 26, className = '', title: text = '' }) {
  const title = text || hazardLabel(kind, sub).fr;
  return (
    <span
      className={`road-sign-ico ${className}`}
      title={title}
      style={{ width: size, height: size }}
      // SVG produit par signSvg à partir de constantes (aucun texte venu d'OpenStreetMap)
      dangerouslySetInnerHTML={{ __html: signSvg(kind, { sub, limit: Number(limit) || null, size, title }) }}
    />
  );
}
