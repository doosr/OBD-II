import React from 'react';
import { Crosshair, MapPin } from 'lucide-react';
import { useRoadData, useRoadSpeedView, useRoadView } from '../lib/roadInfo';
import { hazardLabel } from '../lib/voice';
import { setPhoneGpsOn, usePhoneGps } from '../lib/phoneGps';
import { CarSpeed, SpeedSign } from './RoadBadge';
import RoadSignIcon from './RoadSignIcon';
import WeatherLine, { RainReport } from './WeatherLine';
import { useRainReport, useWeather, useWeatherRaw } from '../lib/weather';

// Panneaux de signalisation dans le jumeau numérique : limitation de la route suivie et dangers
// devant la voiture (GPS du téléphone + OpenStreetMap, hooks/useRoadGuide.js), météo du lieu
// (pluie / neige animées sur la scène 3D, lib/weather.js).
const FREQUENT = new Set(['signals', 'crossing', 'give_way']);
const ahead = (live, n) => (live?.rs?.hazards || []).filter((h) => !FREQUENT.has(h.kind) || h.dist < 150).slice(0, n);
// Sur la scène : un radar, stop, ralentisseur… devant passe avant le feu ou le passage piéton le plus proche
const mainAhead = (live) => ahead(live, 8).find((h) => !FREQUENT.has(h.kind)) || ahead(live, 1)[0] || null;
const wxFx = (w) => (!w ? '' : w.snow ? 'snow' : w.rain !== 'none' ? `rain${w.rain === 'heavy' || w.storm ? ' heavy' : ''}` : w.fog ? 'fog' : '');

// Météo du jumeau : celle de ce téléphone s'il envoie sa position (avec la limitation sous la pluie),
// sinon celle que le serveur lit à la position du téléphone dans la voiture (PC de l'atelier)
function useTwinWeather(liveData) {
  const live = useRoadView();
  const shared = useWeather(liveData);
  return live?.weather || shared;
}

// En-tête du jumeau : « 🌧️ Pluie · 4.8 mm/h », « ☀️ Temps sec »… (météo connue seulement)
export function WeatherBadge({ liveData }) {
  const w = useTwinWeather(liveData);
  if (!w) return null;
  const cls = w.level === 'danger' ? 'critical' : w.level === 'warn' ? 'warning' : 'ok';
  const extra = w.rain !== 'none' && w.mmh > 0 ? ` · ${w.mmh} mm/h` : w.temp !== null ? ` · ${w.temp} °C` : '';
  return (
    <span className={`twin-badge ${cls} twin-badge-wx`} title="Météo à la position de la voiture (Open-Meteo)">
      <span aria-hidden="true">{w.icon}</span> {w.label}{extra}
    </span>
  );
}

// Sur la scène 3D, sous le compte-tours : panneau de limitation, météo, prochain danger ;
// pluie, neige ou brouillard animés sur la voiture
export function TwinRoadOverlay({ liveData }) {
  const live = useRoadSpeedView(liveData);
  const w = useTwinWeather(liveData);
  const next = mainAhead(live);
  const bad = w && w.level !== 'ok';
  const fx = wxFx(w);
  if (!fx && (!live || (!live.limit && !next && !live.rs?.noOvertaking)) && !bad) return null;
  const l = next ? hazardLabel(next.kind, next.sub) : null;
  return (
    <>
    {fx && <div className={`twin-wx ${fx}`} aria-hidden="true" />}
    <div className={`twin-road ${live?.level || ''}`}>
      <div className="twin-road-signs">
        {live?.limit ? <SpeedSign limit={live.limit} estimated={live.limitSrc === 'est'} wet={live.wetLowered} size={54} /> : null}
        {live?.rs?.noOvertaking && <RoadSignIcon kind="no_overtaking" size={44} />}
      </div>
      {bad && <div className={`twin-road-wx ${w.level}`}>{w.icon} {w.label}</div>}
      {next && (
        <div className={`twin-road-next k-${next.kind}`}>
          <RoadSignIcon kind={next.kind} sub={next.sub} limit={next.kind === 'limit_sign' ? next.limit : null} size={30} />
          <span>{l.fr}{next.kind === 'curve' && next.safe ? ` · ≈ ${next.safe} km/h` : ''}</span>
          <b>{next.dist} m</b>
        </div>
      )}
      {live?.level === 'over' && <div className="twin-road-over">Ralentissez</div>}
    </div>
    </>
  );
}

const HIGHWAY_FR = {
  motorway: 'Autoroute', trunk: 'Voie rapide', primary: 'Route principale', secondary: 'Route secondaire',
  tertiary: 'Route locale', unclassified: 'Route', residential: 'Rue résidentielle', living_street: 'Zone de rencontre', road: 'Route'
};

// Colonne de droite : route suivie, limitation, dangers devant, accès à la carte
export function TwinRoadPanel({ onOpenMap, liveData }) {
  const live = useRoadSpeedView(liveData);
  const w = useTwinWeather(liveData);
  const gps = usePhoneGps();
  const road = useRoadData();
  const wx = useWeatherRaw();
  const rainRep = useRainReport();
  const list = ahead(live, 5);
  return (
    <section className="twin-panel">
      <div className="twin-panel-head">
        <span>Route, panneaux &amp; météo</span>
        {onOpenMap && <button type="button" className="twin-link" onClick={onOpenMap}><MapPin size={12} /> Carte</button>}
      </div>
      {live ? (
        <>
          <div className="twin-road-row">
            <SpeedSign limit={live.limit} estimated={live.limitSrc === 'est'} wet={live.wetLowered} size={50} />
            {live.rs?.noOvertaking && <RoadSignIcon kind="no_overtaking" size={40} />}
            <div>
              <div className={`twin-road-speed ${live.level || ''}`}><CarSpeed speed={live.speed} /><span>km/h</span></div>
              {live.speed === null && <div className="twin-road-name">Vitesse actuelle : boîtier non connecté</div>}
              <div className="twin-road-name">
                {live.remote && <span className="twin-road-remote">Téléphone dans la voiture · </span>}
                {live.rs?.road
                  ? (live.remote ? (HIGHWAY_FR[live.rs.road.highway] || 'Bretelle') : `${live.rs.road.name || 'Route sans nom'} · ${HIGHWAY_FR[live.rs.road.highway] || 'Bretelle'}`)
                  : live.remote ? 'route non reconnue' : road.loading ? 'Lecture des panneaux…' : road.error ? `Panneaux non lus : ${road.error}` : 'Route non reconnue'}
              </div>
            </div>
          </div>
          <WeatherLine w={w} error={wx.error} limit={live.limit} limitBase={live.limitBase} wetLowered={live.wetLowered} compact />
          {gps.on && !live.remote && <RainReport report={rainRep} />}
          {list.length ? (
            <ul className="twin-road-list">
              {list.map((h) => (
                <li key={h.id} className={`k-${h.kind}`}>
                  <RoadSignIcon kind={h.kind} sub={h.sub} limit={h.kind === 'limit_sign' ? h.limit : null} size={22} />
                  <span>{hazardLabel(h.kind, h.sub).fr}{h.kind === 'curve' && h.safe ? ` · ≈ ${h.safe} km/h` : h.limit && h.kind !== 'limit_sign' ? ` · ${h.limit} km/h` : ''}</span>
                  <b>{h.dist} m</b>
                </li>
              ))}
            </ul>
          ) : (
            <div className="twin-road-empty">{live.heading === null ? 'Roulez pour voir les panneaux devant.' : 'Aucun panneau connu devant.'}</div>
          )}
        </>
      ) : (
        <div className="twin-road-empty">
          {w && <div style={{ alignSelf: 'stretch', marginBottom: 8 }}><WeatherLine w={w} compact /></div>}
          Panneaux, limitation et dangers d’après le GPS du téléphone dans la voiture.
          {!gps.on && (
            <button type="button" className="topbar-btn" style={{ marginTop: 8 }} onClick={() => setPhoneGpsOn(true)}>
              <Crosshair size={13} style={{ verticalAlign: '-2px' }} /> Activer le GPS de ce téléphone
            </button>
          )}
          {gps.on && <div style={{ marginTop: 6 }}>En attente de la position GPS…</div>}
        </div>
      )}
    </section>
  );
}
