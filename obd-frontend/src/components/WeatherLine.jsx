import React from 'react';
import { REPORT_MS, setRainReport } from '../lib/weather';

// Ligne météo à la position de la voiture (lib/weather.js) : pluie, neige, brouillard, vent,
// verglas, température (celle de la voiture si elle la donne), limitation abaissée par la pluie,
// et d'où vient la pluie (modèles météo d'accord, ou réponse du conducteur).
const hhmm = (t) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');

// D'où vient l'information pluie
function rainSource(w) {
  if (w.rainSrc === 'driver') return w.report === 'dry' ? 'Pas de pluie selon le conducteur' : 'Pluie signalée par le conducteur';
  if (w.rainSrc !== 'models' || !w.nModels) return '';
  const names = w.wetModels?.length ? ` (${w.wetModels.join(', ')})` : '';
  if (w.rain !== 'none') return `Pluie selon ${w.nWet} modèles météo sur ${w.nModels}${names}`;
  if (w.possible) return `Pluie vue par ${w.nWet || 1} modèle sur ${w.nModels}${names} : à confirmer`;
  return `Pas de pluie selon ${w.nModels} modèles météo`;
}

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
  const src = rainSource(w);
  return (
    <div className={`wx-line ${w.level}`}>
      <span className="wx-ico">{w.icon}</span>
      <div>
        <b>{w.label}</b>{parts.length ? ` · ${parts.join(' · ')}` : ''}
        {w.firstRain && <small className="wx-alert">Premières pluies après une semaine sèche : chaussée très glissante</small>}
        {w.soonMin && <small className="wx-alert">Pluie attendue dans environ {w.soonMin} min</small>}
        {wetLowered && limitBase && <small>Limitation par temps de pluie : {limitBase} → {limit} km/h</small>}
        {(!compact || w.possible || w.rainSrc === 'driver') && src && <small>{src}</small>}
        {!compact && <small>Open-Meteo, à la position de la voiture{w.at ? `, ${hhmm(w.at)}` : ''}</small>}
      </div>
    </div>
  );
}

// « Il pleut » / « Il ne pleut pas » : réponse du conducteur (téléphone dans la voiture), prime
// 45 min sur les modèles météo et s'affiche sur les autres écrans
export function RainReport({ report }) {
  const left = report ? Math.max(1, Math.round((REPORT_MS - (Date.now() - report.at)) / 60000)) : 0;
  const pick = (v) => setRainReport(report?.v === v ? null : v);
  return (
    <div className="wx-report">
      <span>Sur place :</span>
      <button type="button" className={`topbar-btn${report?.v === 'rain' ? ' active' : ''}`} onClick={() => pick('rain')}>🌧️ Il pleut</button>
      <button type="button" className={`topbar-btn${report?.v === 'dry' ? ' active' : ''}`} onClick={() => pick('dry')}>☀️ Il ne pleut pas</button>
      {report && <small>gardé encore {left} min · re-cliquer pour annuler</small>}
    </div>
  );
}
