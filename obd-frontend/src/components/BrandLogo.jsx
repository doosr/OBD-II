import React, { useState } from 'react';
import { brandLogoUrl } from '../lib/brandLogo';

// Marque sans logo : ses initiales (« Great Wall » → GW, « Secma » → SE) dans sa couleur
export function BrandInitials({ name, color = 'var(--cyan)', size = 40, height }) {
  const words = String(name || '').split(/[^A-Za-z0-9À-ÿ]+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  const h = height || size;
  return (
    <span
      className="brand-initials"
      style={{ width: size, height: h, background: color, fontSize: Math.round(h * 0.34) }}
      title={name}
    >
      {text}
    </span>
  );
}

// Logo du constructeur sur une pastille blanche (les logos sont prévus pour fond clair).
// Rien si la marque n'a pas de logo : le parent garde son affichage habituel (fallback).
// height : pastille rectangulaire (logos larges : « HAVAL », « SUZUKI »), sinon carrée
export default function BrandLogo({ make, size = 40, height, className = '', fallback = null }) {
  const url = brandLogoUrl(make);
  const [failedUrl, setFailedUrl] = useState(null);
  if (!url || failedUrl === url) return fallback;
  return (
    <span className={`brand-logo ${className}`} style={{ width: size, height: height || size }} title={make}>
      <img src={url} alt={`Logo ${make}`} onError={() => setFailedUrl(url)} />
    </span>
  );
}
