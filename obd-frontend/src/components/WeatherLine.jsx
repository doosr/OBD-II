import React from 'react';

// Ligne météo à la position de la voiture (lib/weather.js) : pluie, neige, brouillard, vent,
// verglas, température (celle de la voiture si elle la donne) et limitation abaissée par la pluie.
const hhmm = (t) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');

export default function WeatherLine({ w, error, limit, limitBase, wetLowered, compact = false }) {
  if (!w) {
    return (
      <div className="wx-line">
        <span className="wx-ico">🌡️</span>
        <div>Météo<small>{error ? `Non lue : ${error}` : 'Lecture de la météo à la position de la voiture…'}</small></div>
      </div>
    );
  }
  const parts = [];
  if (w.rain !== 'none' && w.mmh > 0) parts.push(`${w.mmh} mm/h`);
  if (w.temp !== null) parts.push(`${w.temp} °C${w.tempSrc === 'car' ? ' (voiture)' : ''}`);
  if (w.windy) parts.push(`rafales ${w.gust} km/h`);
  if (w.fog && w.visibility !== null) parts.push(`visibilité ${w.visibility < 1000 ? `${Math.round(w.visibility / 10) * 10} m` : `${Math.round(w.visibility / 1000)} km`}`);
  return (
    <div className={`wx-line ${w.level}`}>
      <span className="wx-ico">{w.icon}</span>
      <div>
        <b>{w.label}</b>{parts.length ? ` · ${parts.join(' · ')}` : ''}
        {wetLowered && limitBase && <small>Limitation par temps de pluie : {limitBase} → {limit} km/h</small>}
        {!compact && <small>Météo Open-Meteo à la position de la voiture{w.at ? `, ${hhmm(w.at)}` : ''}</small>}
      </div>
    </div>
  );
}
