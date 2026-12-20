import React, { useState } from 'react';
import { brandLogoUrl } from '../lib/brandLogo';

// Logo du constructeur sur une pastille blanche (les logos sont prévus pour fond clair).
// Rien si la marque n'a pas de logo : le parent garde son affichage habituel (fallback).
export default function BrandLogo({ make, size = 40, className = '', fallback = null }) {
  const url = brandLogoUrl(make);
  const [failedUrl, setFailedUrl] = useState(null);
  if (!url || failedUrl === url) return fallback;
  return (
    <span className={`brand-logo ${className}`} style={{ width: size, height: size }} title={make}>
      <img src={url} alt={`Logo ${make}`} onError={() => setFailedUrl(url)} />
    </span>
  );
}
