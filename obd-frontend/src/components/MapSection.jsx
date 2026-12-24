import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Lock, MapPin, Maximize2, Minimize2, Play, RefreshCw, Route, Trash2, Volume2, VolumeX } from 'lucide-react';
import { API_BASE, apiFetch, getAdminToken } from '../api';
import { GPS_STATUS_TEXT, gpsSecure, gpsSupported, setPhoneGpsOn, usePhoneGps } from '../lib/phoneGps';
import { ensureRoadData, roadState, speedLevel, useCarSpeed, useRoadData, useRoadLive } from '../lib/roadInfo';
import { useRouteSigns } from '../lib/routeSigns';
import {
  LANG_CHOICES, VOICE_EXAMPLES, hazardLabel, phraseFor, setLastSpoken, speakMessage, useLastSpoken,
  useVoiceSettings, voiceSupported
} from '../lib/voice';
import { CarSpeed, SpeedSign } from './RoadBadge';
import RoadSignIcon from './RoadSignIcon';
import WeatherLine, { RainReport } from './WeatherLine';
import { signSvg } from '../lib/roadSigns';
import { ensureWeather, useRainReport, useWeatherRaw, weatherFrom, wetLimit } from '../lib/weather';

// Page « Carte & trajets » : position du téléphone du conducteur (lib/phoneGps.js), route suivie
// avec sa limitation, panneaux et dangers devant (lib/roadInfo.js, OpenStreetMap), guidage vocal
// route (hooks/useRoadGuide.js), trajets enregistrés par le serveur (gps_track.js : lecture avec
// le mot de passe atelier, la position d'une voiture est une donnée personnelle).

const note = { fontSize: '0.74rem', color: 'var(--text3)', lineHeight: 1.5 };
const SPEED_BANDS = [[30, '#38bdf8'], [50, '#22c55e'], [70, '#a3e635'], [90, '#facc15'], [110, '#fb923c'], [Infinity, '#ef4444']];
const speedColor = (v) => (v === null || v === undefined ? '#94a3b8' : SPEED_BANDS.find(([max]) => v < max)[1]);
const HIGHWAY_FR = {
  motorway: 'Autoroute', trunk: 'Voie rapide', primary: 'Route principale', secondary: 'Route secondaire',
  tertiary: 'Route locale', unclassified: 'Route', residential: 'Rue résidentielle', living_street: 'Zone de rencontre',
  motorway_link: 'Bretelle', trunk_link: 'Bretelle', primary_link: 'Bretelle', secondary_link: 'Bretelle',
  tertiary_link: 'Bretelle', road: 'Route'
};
const fmtDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.max(1, Math.round(s / 60))} min`);
const fmtDate = (iso) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtTime = (sec) => new Date(sec * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const ago = (s) => (s === null || s === undefined ? '' : s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : `il y a ${Math.round(s / 3600)} h`);
const FREQUENT = new Set(['signals', 'crossing', 'give_way']);
// Fonds de carte (données OpenStreetMap). OSM France : noms en français (en Tunisie, la carte
// standard écrit surtout en arabe) ; « humanitaire » : routes très contrastées ; nuit : OSM France
// assombri par un filtre (classe tiles-night, index.css). CARTO n'est plus utilisé : depuis
// fin 2026 ses tuiles demandent une clé (« API KEY REQUIRED » écrit sur la carte).
// OpenStreetMap refuse les tuiles (403 « Access blocked ») sans l'adresse du site : OSM France
// (autres serveurs) sert alors de secours. Pas d'Esri : ses fonds demandent un compte ArcGIS pour une
// application commerciale. « Auto » : français le jour, sombre la nuit. Choix gardé sur cet appareil.
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const TILES = {
  osmfr: {
    label: 'OSM France (noms en français)',
    url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR} · fond <a href="https://www.openstreetmap.fr/fonds-de-carte/" target="_blank" rel="noreferrer">OSM France</a>`,
    maxZoom: 19
  },
  osm: {
    label: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: OSM_ATTR,
    maxZoom: 19
  },
  hot: {
    label: 'Routes très lisibles',
    url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR} · fond humanitaire <a href="https://www.openstreetmap.fr/fonds-de-carte/" target="_blank" rel="noreferrer">OSM France</a>`,
    maxZoom: 19
  },
  dark: {
    label: 'Nuit (sombre, noms en français)',
    url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR} · fond <a href="https://www.openstreetmap.fr/fonds-de-carte/" target="_blank" rel="noreferrer">OSM France</a>`,
    maxZoom: 19,
    night: true
  }
};
const TILE_CHOICES = [['auto', 'Auto (français le jour, sombre la nuit)'], ...Object.entries(TILES).map(([k, t]) => [k, t.label])];
const TILES_KEY = 'mapTiles';
const savedTiles = () => {
  try { const v = localStorage.getItem(TILES_KEY); return v === 'auto' || TILES[v] ? v : 'auto'; } catch { return 'auto'; }
};
// Nuit : d'après la météo du lieu (is_day), sinon l'heure (19 h – 7 h)
const isNight = (w) => (w && typeof w.isDay === 'boolean' ? !w.isDay : ((h) => h >= 19 || h < 7)(new Date().getHours()));
// Zoom de conduite : plus large quand la voiture va vite
const driveZoom = (v) => (v > 90 ? 15 : v > 50 ? 16 : 17);
const GEAR = ['', '1re', '2e', '3e', '4e', '5e', '6e', '7e', '8e', '9e', '10e'];
let exampleIndex = 0;

async function rawGet(path) {
  const token = getAdminToken();
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { 'x-admin-token': token } : {} });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Morceaux de trace de même couleur (vitesse) ; coupure après 2 min sans point
function speedRuns(points) {
  const runs = [];
  let cur = null;
  let prev = null;
  for (const p of points) {
    const ll = [p[1], p[2]];
    if (prev && p[0] - prev.t > 120) { cur = null; prev = null; }
    const c = speedColor(p[3]);
    if (!cur || cur.color !== c) {
      cur = { color: c, pts: prev ? [prev.ll, ll] : [ll] };
      runs.push(cur);
    } else {
      cur.pts.push(ll);
    }
    prev = { ll, t: p[0] };
  }
  return runs;
}

// Panneau dessiné sur la carte (lib/roadSigns.js) ; limite du radar en dessous ; plus petit de loin
const signIcon = (n, size = 28) => L.divIcon({
  className: '',
  html: `<div class="road-sign-mk k-${n.kind}">${signSvg(n.kind, { sub: n.sub, limit: n.kind === 'limit_sign' ? n.limit : null, size })}${n.kind === 'camera' && n.limit ? `<small>${n.limit}</small>` : ''}${n.kind === 'curve' && n.safe ? `<small>${n.safe}</small>` : ''}</div>`,
  iconSize: [size, size],
  iconAnchor: [size / 2, size / 2]
});
// Zoom minimal pour montrer un panneau (feux, passages piétons, cédez : de près ; giratoires : la
// carte les dessine déjà). Sur le trajet : un cran plus tôt (trajet entier visible à l'écran).
const minZoomFor = (n, onRoute = false) => (n.kind === 'roundabout' ? 99
  : FREQUENT.has(n.kind) ? (onRoute ? 16 : 17)
    : n.kind === 'school' && n.sub === 'area' ? (onRoute ? 14 : 15) : (onRoute ? 13 : 14));
const fmtKm = (m) => `km ${(m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
// Ordre des panneaux dans le résumé du trajet (dangers d'abord)
const ROUTE_KINDS = ['camera', 'limit_sign', 'rail', 'school', 'hazard', 'curve', 'stop', 'bump', 'toll', 'no_overtaking', 'city',
  'roundabout', 'give_way', 'signals', 'crossing'];
const routeTip = (n) => {
  const l = hazardLabel(n.kind, n.sub).fr;
  if (n.derived) return `Limitation ${n.limit} km/h (début de la route limitée, d’après OpenStreetMap)`;
  return `${l}${n.kind === 'school' && n.sub === 'area' ? ' (école à proximité)' : ''}${n.limit ? ` · ${n.limit} km/h` : ''}`;
};

function GpsMap({ me, track, signs, extraSigns, routeSigns, focus, road, path, events, fitKey, follow, onUserMove, tiles = 'osm', zoomSpeed = 0 }) {
  const el = useRef(null);
  const mapRef = useRef(null);
  const tileRef = useRef(null);
  const layers = useRef(null);
  const moveRef = useRef(onUserMove);
  moveRef.current = onUserMove;
  const [zoom, setZoom] = useState(5);
  // Zone où les panneaux sont posés (écran agrandi) : refaite quand la carte en sort
  const [area, setArea] = useState(null);
  const areaRef = useRef(null);
  const centered = useRef(false);
  const zoomBand = useRef(0);

  useEffect(() => {
    const map = L.map(el.current, { zoomControl: false }).setView([36.5, 9.5], 6);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    layers.current = {
      road: L.layerGroup().addTo(map),
      trace: L.layerGroup().addTo(map),
      signs: L.layerGroup().addTo(map),
      events: L.layerGroup().addTo(map),
      me: L.layerGroup().addTo(map)
    };
    map.on('dragstart', () => moveRef.current?.());
    map.on('zoomend', () => setZoom(map.getZoom()));
    map.on('moveend', () => {
      const b = map.getBounds();
      if (areaRef.current && areaRef.current.zoom === map.getZoom() && areaRef.current.b.contains(b)) return;
      areaRef.current = { b: b.pad(0.6), zoom: map.getZoom() };
      setArea(areaRef.current);
    });
    mapRef.current = map;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize()) : null;
    ro?.observe(el.current);
    return () => { ro?.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  // Fond de carte ; chaque tuile envoie l'adresse du site (exigée par OpenStreetMap)
  useEffect(() => {
    const t = TILES[tiles] || TILES.osm;
    tileRef.current?.remove();
    el.current?.classList.toggle('tiles-night', !!t.night);
    tileRef.current = L.tileLayer(t.url, {
      maxZoom: t.maxZoom,
      maxNativeZoom: t.maxNativeZoom || t.maxZoom,
      attribution: t.attribution,
      subdomains: t.subdomains || 'abc',
      referrerPolicy: 'strict-origin-when-cross-origin'
    }).addTo(mapRef.current);
    tileRef.current.bringToBack();
  }, [tiles]);

  // Trace colorée par la vitesse ; clic : heure, vitesse, rapport du point le plus proche
  useEffect(() => {
    const g = layers.current.trace;
    g.clearLayers();
    if (!track?.length) return;
    for (const run of speedRuns(track)) {
      const line = L.polyline(run.pts, { color: run.color, weight: 5, opacity: 0.9 });
      line.on('click', (e) => {
        let best = null;
        for (const p of track) {
          const d = (p[1] - e.latlng.lat) ** 2 + (p[2] - e.latlng.lng) ** 2;
          if (!best || d < best.d) best = { p, d };
        }
        const p = best.p;
        L.popup().setLatLng([p[1], p[2]])
          .setContent(`<b>${fmtTime(p[0])}</b><br>${p[3] !== null && p[3] !== undefined ? `${Math.round(p[3])} km/h` : 'vitesse inconnue'}${p[4] ? ` · ${GEAR[p[4]] || `${p[4]}e`}` : ''}`)
          .openOn(mapRef.current);
      });
      g.addLayer(line);
    }
    const first = track[0];
    g.addLayer(L.circleMarker([first[1], first[2]], { radius: 6, color: '#fff', weight: 2, fillColor: '#22c55e', fillOpacity: 1 }).bindTooltip(`Départ ${fmtTime(first[0])}`));
  }, [track]);

  // Trajet choisi : la carte le montre en entier
  useEffect(() => {
    if (!fitKey || !track?.length) return;
    const b = L.latLngBounds(track.map((p) => [p[1], p[2]]));
    if (b.isValid()) mapRef.current.fitBounds(b, { padding: [30, 30], maxZoom: 17 });
    const last = track[track.length - 1];
    layers.current.trace.addLayer(L.circleMarker([last[1], last[2]], { radius: 6, color: '#fff', weight: 2, fillColor: '#ef4444', fillOpacity: 1 }).bindTooltip(`Arrivée ${fmtTime(last[0])}`));
  }, [fitKey]);

  useEffect(() => {
    const g = layers.current.me;
    g.clearLayers();
    if (!me) return;
    if (me.acc) g.addLayer(L.circle([me.lat, me.lon], { radius: me.acc, color: '#00e5ff', weight: 1, fillOpacity: 0.08 }));
    const arrow = me.heading !== null && me.heading !== undefined
      ? `<i style="transform: rotate(${Math.round(me.heading)}deg)"></i>` : '';
    g.addLayer(L.marker([me.lat, me.lon], {
      icon: L.divIcon({ className: '', html: `<div class="gps-me${me.old ? ' old' : ''}">${me.old ? '' : arrow}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }),
      zIndexOffset: 1000
    }));
    const map = mapRef.current;
    if (follow) {
      // Suit la voiture ; zoom de conduite selon la vitesse (changé seulement quand la vitesse change de palier)
      const z = driveZoom(zoomSpeed);
      if (!centered.current || map.getZoom() < 14 || (!me.old && z !== zoomBand.current)) map.setView([me.lat, me.lon], me.old ? Math.max(map.getZoom(), 16) : z);
      else map.panTo([me.lat, me.lon], { animate: true });
      zoomBand.current = z;
      centered.current = true;
    }
  }, [me?.lat, me?.lon, me?.acc, me?.heading, me?.old, follow]);

  // Panneaux et dangers (OpenStreetMap) autour de la voiture, virages calculés devant elle, et
  // panneaux de tout le trajet affiché (lib/routeSigns.js) ; posés seulement autour de l'écran
  const extraKey = (extraSigns || []).map((n) => n.id).join(',');
  const routeKey = routeSigns ? `${routeSigns.length}:${routeSigns[routeSigns.length - 1]?.id ?? ''}` : '';
  useEffect(() => {
    const g = layers.current.signs;
    g.clearLayers();
    if (zoom < 13) return;
    const size = zoom < 15 ? 22 : 28;
    const box = area?.b;
    const seen = new Set();
    const put = (n, onRoute) => {
      if (seen.has(n.id) || zoom < minZoomFor(n, onRoute) || (box && !box.contains([n.lat, n.lon]))) return;
      seen.add(n.id);
      const tip = n.kind === 'curve' && n.safe ? `${hazardLabel(n.kind, n.sub).fr} · ≈ ${n.safe} km/h conseillés` : routeTip(n);
      g.addLayer(L.marker([n.lat, n.lon], { icon: signIcon(n, size), zIndexOffset: n.kind === 'camera' ? 500 : 0 })
        .bindTooltip(onRoute && n.dist !== undefined ? `${tip} · ${fmtKm(n.dist)} du trajet` : tip));
    };
    for (const n of extraSigns || []) put(n, false);
    for (const n of signs || []) put(n, false);
    for (const n of routeSigns || []) put(n, true);
  }, [signs, extraKey, routeKey, zoom, area]);

  // Panneau choisi dans la liste du trajet : la carte s'y place et le montre un instant
  useEffect(() => {
    if (!focus) return undefined;
    const map = mapRef.current;
    moveRef.current?.();
    map.setView([focus.lat, focus.lon], Math.max(map.getZoom(), 17));
    const ring = L.circleMarker([focus.lat, focus.lon], { radius: 22, color: '#00e5ff', weight: 3, fillOpacity: 0.12, interactive: false }).addTo(map);
    const t = setTimeout(() => ring.remove(), 3500);
    return () => { clearTimeout(t); ring.remove(); };
  }, [focus?.k]);

  // Route devant la voiture (chemin suivi jusqu'au prochain carrefour), sinon la route reconnue
  const pathKey = path?.length ? `${path.length}:${path[0][0]}:${path[0][1]}:${path[path.length - 1][0]}` : '';
  useEffect(() => {
    const g = layers.current.road;
    g.clearLayers();
    if (path?.length > 1) {
      g.addLayer(L.polyline(path, { color: '#00e5ff', weight: 10, opacity: 0.35, interactive: false, lineCap: 'round' }));
    } else if (road?.pts?.length) {
      g.addLayer(L.polyline(road.pts, { color: '#00e5ff', weight: 11, opacity: 0.25, interactive: false }));
    }
  }, [road?.id, pathKey]);

  useEffect(() => {
    const g = layers.current.events;
    g.clearLayers();
    for (const ev of events || []) {
      g.addLayer(L.marker([ev.lat, ev.lon], {
        icon: L.divIcon({ className: '', html: '<div class="road-ico k-event">❗</div>', iconSize: [26, 26], iconAnchor: [13, 13] })
      }).bindPopup(`<b>${ev.label}</b>${ev.value !== '' ? ` · ${ev.value}` : ''}<br>${new Date(ev.at).toLocaleTimeString('fr-FR')}`));
    }
  }, [events]);

  return <div ref={el} className="gps-map" />;
}

function SpeedLegend() {
  const labels = ['< 30', '30–50', '50–70', '70–90', '90–110', '> 110'];
  return (
    <div className="gps-legend">
      {SPEED_BANDS.map(([, c], i) => (
        <span key={c}><i style={{ background: c }} />{labels[i]}</span>
      ))}
      <span>km/h</span>
    </div>
  );
}

// Panneaux et dangers de tout le trajet affiché (lib/routeSigns.js) : nombre par type, puis la liste
// dans l'ordre du trajet (feux, passages piétons, cédez, giratoires : comptés seulement) ; un clic
// place la carte sur le panneau
function RouteSignsPanel({ route, onFocus }) {
  if (!route.total) return null;
  const count = new Map();
  const limits = new Set();
  for (const n of route.signs) {
    count.set(n.kind, (count.get(n.kind) || 0) + 1);
    if (n.kind === 'limit_sign' && n.limit) limits.add(n.limit);
  }
  const list = route.signs.filter((n) => !FREQUENT.has(n.kind) && n.kind !== 'roundabout');
  const status = route.loading
    ? `Lecture des panneaux du trajet… ${route.done}/${route.total} morceau${route.total > 1 ? 'x' : ''}${route.error ? ` · ${route.error}, nouvel essai automatique` : ''}`
    : `${route.km.toLocaleString('fr-FR')} km lus`;
  return (
    <div className="route-signs">
      <div className="route-signs-head">
        <b>Panneaux et dangers sur le trajet</b>
        <span>{status}</span>
      </div>
      {count.size ? (
        <div className="route-signs-chips">
          {ROUTE_KINDS.filter((k) => count.has(k)).map((k) => (
            <span key={k} className="route-chip">
              <RoadSignIcon kind={k} limit={k === 'limit_sign' ? [...limits][0] : null} size={22} />
              {k === 'limit_sign' ? `Limitations ${[...limits].sort((a, b) => a - b).join(' · ')}` : hazardLabel(k, '').fr}
              <b className="mono">{count.get(k)}</b>
            </span>
          ))}
        </div>
      ) : !route.loading && <div style={note}>Aucun panneau ni danger connu d’OpenStreetMap sur ce trajet.</div>}
      {list.length > 0 && (
        <ul className="route-signs-list">
          {list.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => onFocus(n)} title="Voir sur la carte">
                <span className="mono">{fmtKm(n.dist)}</span>
                <RoadSignIcon kind={n.kind} sub={n.sub} limit={n.kind === 'limit_sign' ? n.limit : null} size={24} />
                <span>{routeTip(n)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div style={{ ...note, marginTop: 6 }}>
        D’après OpenStreetMap (carte collaborative, parfois incomplète : les panneaux réels priment). Limitations :
        début de chaque route limitée. Feux, passages piétons, cédez-le-passage et giratoires : comptés ici, visibles sur
        la carte en zoomant. Cliquez sur un panneau de la liste pour le voir sur la carte.
      </div>
    </div>
  );
}

export default function MapSection({ notify, liveData }) {
  const gps = usePhoneGps();
  const roadLive = useRoadLive();
  const road = useRoadData();
  const wxRaw = useWeatherRaw();
  const [vs, setVs] = useVoiceSettings();
  const last = useLastSpoken();
  const [auth, setAuth] = useState(getAdminToken() ? 'checking' : 'need');
  const [trips, setTrips] = useState([]);
  const [selected, setSelected] = useState(null);
  const [server, setServer] = useState(null);
  const [serverTrack, setServerTrack] = useState({ id: '', points: [] });
  const [follow, setFollow] = useState(true);
  const [tiles, setTiles] = useState(savedTiles);
  const [full, setFull] = useState(false);
  const rainRep = useRainReport();
  const sending = gps.on && gps.status === 'active' && gps.fix;
  const trackRef = useRef(serverTrack);
  trackRef.current = serverTrack;

  async function loadTrips(prompt = false) {
    try {
      if (prompt) {
        const json = await apiFetch('/api/gps/trips');
        setTrips(json.trips || []);
        setAuth('ok');
        return;
      }
      const { status, data } = await rawGet('/api/gps/trips');
      if (status === 401 || status === 503) { setAuth('need'); return; }
      if (status !== 200) throw new Error(data.error || `Erreur HTTP ${status}`);
      setTrips(data.trips || []);
      setAuth('ok');
    } catch (e) {
      if (prompt) notify?.(e.message, 'error');
      else setAuth((a) => (a === 'checking' ? 'need' : a));
    }
  }

  useEffect(() => { loadTrips(false); }, []);

  // Carte plein écran (conduite) : Échap pour sortir
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  // Position en direct lue sur le serveur (PC de l'atelier, téléphone qui n'envoie pas lui-même)
  useEffect(() => {
    if (auth !== 'ok' || sending || selected) return undefined;
    let alive = true;
    const tick = async () => {
      const cur = trackRef.current;
      const since = cur.points.length ? cur.points[cur.points.length - 1][0] : 0;
      try {
        const { status, data } = await rawGet(`/api/gps/live?since=${since}`);
        if (!alive) return;
        if (status === 401) { setAuth('need'); return; }
        if (status !== 200) return;
        setServer(data);
        const id = data.trip?.id || '';
        setServerTrack(id === cur.id
          ? { id, points: [...cur.points, ...(data.newPoints || [])] }
          : { id, points: data.newPoints || [] });
      } catch { /* serveur injoignable : prochain essai */ }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [auth, sending, selected]);

  // Dernière position enregistrée par le serveur, quel que soit son âge (le téléphone a pu s'arrêter
  // d'envoyer il y a des heures : le PC la montre quand même, en gris au-delà de 10 min)
  const serverLast = !sending && server?.last ? server.last : null;
  const serverAge = serverLast ? server.ageS : null;
  const serverStale = serverAge !== null && serverAge > 600;
  // Vitesse du trajet enregistré : seulement pour savoir si la voiture roule (cap de la flèche)
  const serverSpeed = serverLast && serverAge <= 120 ? (serverLast.box?.speed ?? serverLast.speed ?? 0) : 0;

  // Route et panneaux autour de la position lue sur le serveur (affichage seulement)
  useEffect(() => {
    if (!serverLast) return;
    ensureRoadData(serverLast.lat, serverLast.lon, serverSpeed, serverSpeed >= 5 ? serverLast.heading : null);
    ensureWeather(serverLast.lat, serverLast.lon);
  }, [serverLast?.lat, serverLast?.lon]);
  const serverRoad = useMemo(
    () => (serverLast && road.data ? roadState(road.data, serverLast, serverSpeed >= 5 ? serverLast.heading : null) : null),
    [serverLast?.lat, serverLast?.lon, road.version]
  );

  const me = sending
    ? { ...gps.fix, heading: roadLive?.heading ?? gps.fix.heading }
    : serverLast ? { lat: serverLast.lat, lon: serverLast.lon, acc: serverStale ? null : serverLast.acc, heading: serverSpeed >= 5 ? serverLast.heading : null, old: serverStale } : null;
  const track = selected ? selected.track : sending ? gps.track : serverTrack.points;
  // Panneaux et dangers de tout le trajet affiché (trace qui s'allonge : envoi en cours ou position récente)
  const route = useRouteSigns(track, Boolean(!selected && (sending || (serverLast && !serverStale))));
  const [focus, setFocus] = useState(null);

  // Ce que montre le panneau Route ; vitesse comparée au panneau : celle de la voiture, lue par le
  // boîtier (même trame sur le téléphone et sur le PC), jamais la vitesse GPS
  const carNow = useCarSpeed(liveData);
  const serverWx = serverLast ? weatherFrom(wxRaw) : null;
  const serverLimit = serverRoad ? wetLimit(serverRoad.limit, serverRoad.country, Boolean(serverWx?.wet)) : null;
  const panel = sending && roadLive
    ? {
      limit: roadLive.limit, limitBase: roadLive.limitBase, wetLowered: roadLive.wetLowered, src: roadLive.limitSrc,
      rs: roadLive.rs, weather: roadLive.weather
    }
    : serverRoad
      ? {
        limit: serverLimit, limitBase: serverRoad.limit, wetLowered: Boolean(serverLimit && serverLimit < serverRoad.limit), src: serverRoad.limitSrc,
        rs: serverRoad, weather: serverWx
      }
      : null;
  if (panel) {
    panel.speed = carNow;
    panel.level = speedLevel(carNow, panel.limit, panel.src);
  }
  const tileKey = tiles === 'auto' ? (isNight(panel?.weather) ? 'dark' : 'osmfr') : tiles;
  const curves = !selected && panel?.rs?.hazards ? panel.rs.hazards.filter((h) => h.kind === 'curve') : null;

  async function openTrip(id) {
    try {
      const json = await apiFetch(`/api/gps/trips/${encodeURIComponent(id)}`);
      setSelected(json.trip);
      setFollow(false);
    } catch (e) {
      notify?.(e.message, 'error');
    }
  }

  async function deleteTrip(t) {
    if (!window.confirm(`Supprimer le trajet du ${fmtDate(t.startedAt)} (${t.distanceKm} km) ?`)) return;
    try {
      const json = await apiFetch(`/api/gps/trips/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
      setTrips(json.trips || []);
      if (selected?.id === t.id) setSelected(null);
      notify?.('Trajet supprimé', 'ok');
    } catch (e) {
      notify?.(e.message, 'error');
    }
  }

  function say(msg, settings = vs) {
    if (speakMessage(msg, settings, 2)) setLastSpoken(msg);
  }
  function toggleVoice() {
    const on = !vs.on;
    setVs({ on });
    if (on) say(phraseFor({ kind: 'on' }), { ...vs, on });   // dans le clic : iPhone
  }
  function testVoice() {
    say(phraseFor(VOICE_EXAMPLES.road[exampleIndex % VOICE_EXAMPLES.road.length]));
    exampleIndex += 1;
  }

  const statusBadge = { active: 'ok', asking: 'warn', unavailable: 'warn', off: '', denied: 'error', insecure: 'error', unsupported: 'error' }[gps.status] || '';
  const hazards = (panel?.rs?.hazards || []).filter((h) => !FREQUENT.has(h.kind) || h.dist < 150).slice(0, 6);
  const nextHz = hazards.find((h) => h.dist <= 600) || null;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div className="card-title"><MapPin size={16} />Position de ce téléphone</div>
          {gps.on && <span className={`card-badge ${statusBadge}`}>{gps.status === 'active' ? 'GPS actif' : gps.status === 'asking' ? 'Autorisation…' : gps.status === 'unavailable' ? 'Recherche GPS' : 'Bloqué'}</span>}
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className={`action-btn${gps.on ? ' danger' : ''}`}
            onClick={() => setPhoneGpsOn(!gps.on)}
            disabled={!gps.on && (!gpsSupported() || !gpsSecure())}
          >
            <Crosshair size={15} />
            {gps.on ? 'Arrêter l’envoi de la position' : 'Envoyer la position de ce téléphone'}
          </button>
          <div style={{ fontSize: '0.84rem' }}>
            <div>{GPS_STATUS_TEXT[gps.status]}</div>
            {gps.fix && gps.on && (
              <div className="mono" style={{ ...note, marginTop: 2 }}>
                {gps.fix.lat.toFixed(5)}, {gps.fix.lon.toFixed(5)}
                {gps.fix.acc !== null ? ` · ± ${gps.fix.acc} m` : ''}
                {gps.fix.speed !== null ? ` · GPS ${Math.round(gps.fix.speed)} km/h` : ''}
                {` · ${gps.sent} position${gps.sent > 1 ? 's' : ''} envoyée${gps.sent > 1 ? 's' : ''}`}
              </div>
            )}
            {gps.on && gps.sendError && <div style={{ ...note, color: 'var(--orange)' }}>Envoi au serveur : {gps.sendError}</div>}
          </div>
        </div>
        <details className="gps-help">
          <summary>Comment ça marche</summary>
          À faire sur le téléphone qui est dans la voiture (partage de connexion, guidage vocal) : le GPS du
          téléphone remplace un module GPS dans le boîtier Diaginov. Le site doit rester ouvert à l’écran
          (écran gardé allumé) et il faut accepter la demande « Autoriser la position ». Position envoyée
          toutes les 2 s à votre serveur seulement ; les trajets ne se lisent qu’avec le mot de passe atelier.
        </details>
      </div>

      <div className="gps-layout">
        <div className="card gps-road">
          <div className="card-header">
            <div className="card-title"><Route size={16} />Route & limitations</div>
            {road.loading && <span className="card-badge warn">Lecture des panneaux…</span>}
          </div>
          {panel ? (
            <>
              <div className="gps-road-top">
                <SpeedSign limit={panel.limit} estimated={panel.src === 'est'} wet={panel.wetLowered} size={78} />
                {panel.rs?.noOvertaking && <RoadSignIcon kind="no_overtaking" size={56} />}
                <div className={`gps-speed ${panel.level}`}>
                  <CarSpeed speed={panel.speed} /><small>km/h</small>
                  <div style={note}>{panel.speed !== null ? 'Vitesse actuelle (compteur, boîtier)' : 'Boîtier non connecté : pas de comparaison avec la limitation'}</div>
                </div>
              </div>
              <div style={{ marginTop: 10, fontSize: '0.86rem' }}>
                {panel.rs?.road
                  ? <><b>{panel.rs.road.name || 'Route sans nom'}</b> <span style={note}>· {HIGHWAY_FR[panel.rs.road.highway] || panel.rs.road.highway}{panel.rs.urban ? ' · en agglomération' : ''}</span></>
                  : <span style={note}>{road.data ? 'Route non reconnue à cette position' : road.error ? `Panneaux non lus : ${road.error}` : 'Lecture des routes autour de la voiture…'}</span>}
              </div>
              {panel.level === 'over' && <div className="gps-over">Vitesse excessive : ralentissez</div>}
              <WeatherLine w={panel.weather} error={wxRaw.error} limit={panel.limit} limitBase={panel.limitBase} wetLowered={panel.wetLowered} />
              {sending && <RainReport report={rainRep} />}
              {panel.src === 'est' && (
                <div style={{ ...note, marginTop: 4 }}>
                  ≈ limitation estimée (route sans limitation connue d’OpenStreetMap) : alerte seulement au-delà de 10 km/h de plus.
                </div>
              )}
              <div className="field-label" style={{ marginTop: 14 }}>Devant la voiture</div>
              {hazards.length ? (
                <ul className="gps-hazards">
                  {hazards.map((h) => {
                    const l = hazardLabel(h.kind, h.sub);
                    return (
                      <li key={h.id} className={`k-${h.kind}`}>
                        <RoadSignIcon kind={h.kind} sub={h.sub} limit={h.kind === 'limit_sign' ? h.limit : null} size={24} />
                        <span>
                          {l.fr}{h.kind === 'school' && h.sub === 'area' ? ' (école à proximité)' : ''}
                          {h.kind === 'curve' && h.safe ? <small> · ≈ {h.safe} km/h conseillés</small> : h.limit && h.kind !== 'limit_sign' ? ` · ${h.limit} km/h` : ''}
                        </span>
                        <b className="mono">{h.dist} m</b>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div style={note}>{panel.rs ? (me && me.heading === null ? 'Roulez pour voir les panneaux devant (sens de la marche).' : `Aucun panneau connu sur les ${panel.rs.path ? panel.rs.path.total : 600} m devant.`) : '—'}</div>
              )}
            </>
          ) : (
            <div style={note}>
              Pas de position : activez « Envoyer la position de ce téléphone » ci-dessus, sur le téléphone qui est
              dans la voiture{auth === 'ok' ? '' : ', ou entrez le mot de passe atelier pour voir sa position ici'}.
            </div>
          )}

          {voiceSupported() && (
            <div style={{ borderTop: '1px solid var(--border)', marginTop: 14, paddingTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                  {vs.on ? <Volume2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> : <VolumeX size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />}
                  Guidage vocal route
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <select className="field-control" style={{ width: 'auto', padding: '6px 10px' }} value={vs.lang} onChange={(e) => setVs({ lang: e.target.value })}>
                    {LANG_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                  <button className="topbar-btn" onClick={testVoice} title="Écouter un exemple (un différent à chaque clic)">
                    <Play size={13} style={{ verticalAlign: '-2px' }} /> Tester
                  </button>
                  <button className={`topbar-btn${vs.on ? ' active' : ''}`} onClick={toggleVoice}>{vs.on ? 'Couper la voix' : 'Activer la voix'}</button>
                </div>
              </div>
              <label className="gps-check">
                <input type="checkbox" checked={vs.roadLimit !== false} onChange={(e) => setVs({ roadLimit: e.target.checked })} />
                Limitation : « Vitesse limitée à 50 », « Vitesse excessive : limitée à 50. Ralentissez. », « Vitesse trop basse : accélérez »
              </label>
              <label className="gps-check">
                <input type="checkbox" checked={vs.roadHazards !== false} onChange={(e) => setVs({ roadHazards: e.target.checked })} />
                Dangers : « Radar dans 300 mètres », stop, passage à niveau (sans barrière), ralentisseur, péage, giratoire (hors ville), virage serré, école (heures d’école)
              </label>
              <label className="gps-check">
                <input type="checkbox" checked={vs.weather !== false} onChange={(e) => setVs({ weather: e.target.checked })} />
                Météo : « Pluie : allumez les feux de croisement et doublez les distances », premières pluies, pluie attendue dans 30 min, forte pluie, orage, brouillard, vent fort, « Chaussée mouillée : réduisez votre vitesse »
              </label>
              {last && (last.fr || last.ar) && (
                <div style={{ ...note, marginTop: 6, color: 'var(--text2)' }}>
                  🔊 {vs.lang !== 'ar' && last.fr ? `« ${last.fr} »` : ''}
                  {vs.lang === 'both' && last.fr && last.ar ? ' / ' : ''}
                  {vs.lang !== 'fr' && last.ar ? <bdi dir="rtl" lang="ar">« {last.ar} »</bdi> : ''}
                </div>
              )}
              <div style={{ ...note, marginTop: 6 }}>
                Même voix que le guidage éco (choix de la voix : carte Mode économique). Une alerte de vitesse ou de
                danger n’est jamais coupée par un conseil de rapport.
              </div>
            </div>
          )}
          <div style={{ ...note, marginTop: 10 }}>
            Panneaux et limitations : OpenStreetMap (données collaboratives, parfois incomplètes : les panneaux
            sur la route priment), mesurés le long de la route suivie. Les virages serrés sont calculés d’après la
            forme de la route ; les écoles proches sont signalées aux heures d’école. Seule la zone d’environ 1 km
            est envoyée au service Overpass d’OpenStreetMap, et la position arrondie à 1 km au service météo
            Open-Meteo. Pluie : aucun radar public ne couvre la Tunisie et la voiture ne donne ni son capteur de
            pluie ni ses essuie-glaces par l’OBD ; la pluie vient de 4 modèles météo comparés (ICON-2I 2 km,
            ICON-EU, ARPEGE, ECMWF), mis à jour toutes les 10 min, et de votre réponse « Il pleut / Il ne pleut
            pas ». La température extérieure de la voiture, si elle est lue, sert au risque de verglas.
          </div>
        </div>

        <div className={`card gps-map-card${full ? ' full-host' : ''}`}>
          <div className="card-header">
            <div className="card-title">
              <MapPin size={16} />
              {selected ? `Trajet du ${fmtDate(selected.startedAt)}` : 'Carte en direct'}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <select
                className="field-control"
                style={{ width: 'auto', padding: '6px 10px' }}
                value={tiles}
                title="Fond de carte : si les carrés « Access blocked » s’affichent, choisissez OSM France"
                onChange={(e) => { setTiles(e.target.value); try { localStorage.setItem(TILES_KEY, e.target.value); } catch { /* privé */ } }}
              >
                {TILE_CHOICES.map(([k, label]) => <option key={k} value={k}>Fond : {label}</option>)}
              </select>
              {selected && <button className="topbar-btn" onClick={() => { setSelected(null); setFollow(true); }}>Revenir au direct</button>}
              {!selected && me && (
                <button className={`topbar-btn${follow ? ' active' : ''}`} onClick={() => setFollow(!follow)}>
                  <Crosshair size={13} style={{ verticalAlign: '-2px' }} /> {follow ? 'Suit la voiture' : 'Suivre la voiture'}
                </button>
              )}
            </div>
          </div>
          <div className={`gps-map-wrap${full ? ' full' : ''}`}>
          <GpsMap
            me={selected ? null : me}
            track={track}
            signs={selected ? null : road.data?.nodes}
            extraSigns={curves}
            routeSigns={route.signs}
            focus={focus}
            road={selected ? null : panel?.rs?.road}
            path={selected ? null : panel?.rs?.path?.pts}
            events={selected?.events}
            fitKey={selected?.id || ''}
            follow={follow && !selected}
            onUserMove={() => setFollow(false)}
            tiles={tileKey}
            zoomSpeed={carNow ?? (sending ? gps.fix?.speed : null) ?? 0}
          />
          {!selected && panel && (panel.limit || nextHz || panel.rs?.noOvertaking) && (
            <div className="gps-hud">
              {panel.limit ? (
                <div className={`gps-hud-limit ${panel.level || ''}`}>
                  <SpeedSign limit={panel.limit} estimated={panel.src === 'est'} wet={panel.wetLowered} size={full ? 72 : 56} />
                  <div className="gps-hud-speed"><CarSpeed speed={panel.speed} /><small>km/h</small></div>
                </div>
              ) : null}
              {panel.rs?.noOvertaking && <RoadSignIcon kind="no_overtaking" size={full ? 52 : 42} />}
              {nextHz && (
                <div className="gps-hud-next">
                  <RoadSignIcon kind={nextHz.kind} sub={nextHz.sub} limit={nextHz.kind === 'limit_sign' ? nextHz.limit : null} size={full ? 52 : 42} />
                  <div><b>{nextHz.dist} m</b><span>{hazardLabel(nextHz.kind, nextHz.sub).fr}{nextHz.kind === 'curve' && nextHz.safe ? ` · ≈ ${nextHz.safe} km/h` : nextHz.kind === 'camera' && nextHz.limit ? ` · ${nextHz.limit}` : ''}</span></div>
                </div>
              )}
              {panel.weather && panel.weather.level !== 'ok' && <div className="gps-hud-wx" title={panel.weather.label}>{panel.weather.icon} {panel.weather.label}</div>}
            </div>
          )}
          {panel?.level === 'over' && !selected && <div className="gps-hud-over">Vitesse excessive : ralentissez</div>}
          {!selected && (
            <button type="button" className="gps-full-btn" onClick={() => setFull(!full)} title={full ? 'Quitter le plein écran (Échap)' : 'Carte plein écran (conduite)'}>
              {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          )}
          {!sending && !selected && auth === 'need' && (
            <div className="gps-lock">
              <Lock size={22} />
              <div>
                <b>Position enregistrée du téléphone</b>
                <span>La position envoyée par le téléphone dans la voiture est gardée sur le serveur, avec ses trajets. Pour la voir sur ce PC, entrez le mot de passe atelier (une seule fois sur cet appareil).</span>
              </div>
              <button className="action-btn" onClick={() => loadTrips(true)}><Lock size={14} /> Mot de passe atelier</button>
            </div>
          )}
          {!sending && !selected && auth === 'ok' && server && !server.last && (
            <div className="gps-lock soft">
              <MapPin size={22} />
              <div>
                <b>Aucune position enregistrée</b>
                <span>Sur le téléphone dans la voiture, ouvrez cette page et appuyez sur « Envoyer la position de ce téléphone » : la position apparaît ici, et reste enregistrée.</span>
              </div>
            </div>
          )}
          </div>
          <SpeedLegend />
          {selected ? (
            <div style={{ ...note, marginTop: 6 }}>
              {selected.vehicle || 'Voiture inconnue'} · {selected.distanceKm} km · {fmtDur(selected.durationS)} · max {selected.maxSpeed} km/h
              {selected.avgSpeed ? ` · moyenne ${selected.avgSpeed} km/h` : ''}
              {selected.events?.length ? ` · ${selected.events.length} alerte${selected.events.length > 1 ? 's' : ''} (❗)` : ''} · cliquez sur la trace pour l’heure et la vitesse
            </div>
          ) : serverLast ? (
            <div style={{ ...note, marginTop: 6 }}>
              {serverStale ? 'Dernière position enregistrée du téléphone' : 'Position du téléphone dans la voiture, en direct'} : {ago(serverAge)}
              {serverLast.receivedAt ? ` (${new Date(serverLast.receivedAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}
              {serverStale ? ' · le téléphone n’envoie plus sa position pour le moment' : ''}
              {serverTrack.points.length > 1 ? ` · trace du dernier trajet (${server.trip?.distanceKm ?? 0} km)` : ''}
            </div>
          ) : null}
          <RouteSignsPanel route={route} onFocus={(n) => setFocus({ lat: n.lat, lon: n.lon, k: Date.now() })} />
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><Route size={16} />Trajets enregistrés</div>
          {auth === 'ok' && (
            <button className="topbar-btn" onClick={() => loadTrips(false)}><RefreshCw size={13} style={{ verticalAlign: '-2px' }} /> Rafraîchir</button>
          )}
        </div>
        {auth === 'ok' ? (
          trips.length ? (
            <div className="gps-trips">
              {trips.map((t) => (
                <div key={t.id} className={`gps-trip${selected?.id === t.id ? ' active' : ''}`}>
                  <button className="gps-trip-main" onClick={() => openTrip(t.id)}>
                    <b>{fmtDate(t.startedAt)}</b>
                    <span>{t.vehicle || 'Voiture inconnue'}</span>
                    <span className="mono">{t.distanceKm} km · {fmtDur(t.durationS)} · max {t.maxSpeed} km/h</span>
                  </button>
                  <button className="topbar-btn" title="Supprimer ce trajet" onClick={() => deleteTrip(t)}><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
          ) : (
            <div style={note}>Aucun trajet : un trajet s’enregistre dès que le téléphone envoie sa position en roulant.</div>
          )
        ) : auth === 'checking' ? (
          <div style={note}>Lecture…</div>
        ) : (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="topbar-btn" onClick={() => loadTrips(true)}><Lock size={13} style={{ verticalAlign: '-2px' }} /> Mot de passe atelier</button>
            <span style={note}>Les trajets et la position en direct de la voiture sont protégés (donnée personnelle).</span>
          </div>
        )}
        <div style={{ ...note, marginTop: 10 }}>
          Un trajet commence au premier déplacement et se termine après 10 min sans position, ou quand le test
          change de voiture. 10 derniers trajets gardés. Alertes du rapport (survitesse, surchauffe, codes défaut)
          placées sur la trace.
        </div>
      </div>
    </div>
  );
}
