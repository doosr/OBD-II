// ═══════════════════════════════════════════════════════════════════════════════
//  gps_track.js — Position et trajets, d'après le GPS du téléphone du conducteur
//
//  Le site, ouvert sur le téléphone dans la voiture (partage de connexion du boîtier, guidage
//  vocal), envoie sa position GPS (navigator.geolocation) toutes les 2 s : POST /api/gps.
//  Le serveur garde la dernière position et des trajets : un trajet s'arrête après 10 min sans
//  position, ou quand le test (voiture diagnostiquée) change.
//
//  Chaque point garde aussi ce que le boîtier lisait à ce moment (si sa trame a moins de 6 s) :
//  vitesse, rapport engagé, conseil éco. Point : [t (s), lat, lon, vitesse km/h, rapport, éco]
//  éco : 0 rien / économique, 1 monter, 2 descendre, 3 accélérer plus doucement.
//
//  Taille limitée (le store entier est copié dans Supabase) : un point tous les 15 m, ou toutes
//  les 30 s à l'arrêt ; 1 200 points par trajet (au-delà, un point sur deux) ; 10 trajets.
//  Lecture des positions : mot de passe atelier (server.js), la position d'une voiture est une
//  donnée personnelle.
// ═══════════════════════════════════════════════════════════════════════════════

const MAX_TRIPS = 10;
const MAX_POINTS = 1200;
const NEW_TRIP_GAP_MS = 10 * 60 * 1000;
const MIN_STEP_M = 15;
const MAX_STILL_MS = 30000;
const MAX_ACCURACY_M = 100;      // position moins précise : montrée en direct, pas gardée dans le trajet
const MAX_JUMP_KMH = 300;        // saut impossible entre deux points : position fausse, ignorée
const FRESH_FRAME_MS = 6000;
const ECO_CODE = { up: 1, down: 2, softer: 3 };

const num = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Position envoyée par le téléphone, vérifiée ; null si invalide
function parseFix(body = {}) {
  const lat = num(body.lat);
  const lon = num(body.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (lat === 0 && lon === 0) return null;
  const acc = num(body.acc);
  const speed = num(body.speed);        // km/h (le téléphone convertit les m/s)
  const heading = num(body.heading);
  let ts = num(body.ts);
  const now = Date.now();
  if (!Number.isFinite(ts) || Math.abs(ts - now) > 120000) ts = now;   // horloge du téléphone fausse
  return {
    lat: round(lat, 6),
    lon: round(lon, 6),
    acc: Number.isFinite(acc) && acc >= 0 ? Math.round(acc) : null,
    speed: Number.isFinite(speed) && speed >= 0 && speed < 400 ? round(speed, 1) : null,
    heading: Number.isFinite(heading) && heading >= 0 && heading <= 360 ? Math.round(heading) : null,
    ts
  };
}

// Ce que le boîtier lisait au même moment (trame récente d'une vraie voiture), sinon null
function boxNow(frame, ts) {
  if (!frame || frame.source === 'simulator') return null;
  if (Math.abs(ts - (Number(frame.ts) || 0)) > FRESH_FRAME_MS) return null;
  const speed = num(frame.speed);
  return {
    speed: Number.isFinite(speed) ? speed : null,
    gear: frame.drive?.gear_state === 'gear' && frame.drive.gear > 0 ? frame.drive.gear : 0,
    eco: ECO_CODE[frame.eco_shift] || 0,
    rpm: Number.isFinite(num(frame.rpm)) ? num(frame.rpm) : null
  };
}

function newTrip(fix, test) {
  return {
    id: `G-${new Date(fix.ts).toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${Math.floor(100 + Math.random() * 900)}`,
    testId: test?.id || '',
    make: test?.make || '',
    model: test?.model || '',
    vin: test?.vin || '',
    startTs: fix.ts,
    endTs: fix.ts,
    distM: 0,
    maxV: 0,
    points: []
  };
}

// Garde un point sur deux (premier et dernier compris) quand le trajet devient trop long
function thin(points) {
  const kept = points.filter((_, i) => i % 2 === 0);
  if (kept[kept.length - 1] !== points[points.length - 1]) kept.push(points[points.length - 1]);
  return kept;
}

/**
 * Nouvelle position du téléphone. Met à jour store.gpsLast et le trajet en cours.
 * Renvoie { tripId, added } (added = point gardé dans le trajet : store à enregistrer).
 */
function onFix(store, fix, { test, frame } = {}) {
  const box = boxNow(frame, fix.ts);
  store.gpsLast = { ...fix, box, testId: test?.id || '', receivedAt: Date.now() };
  if (!Array.isArray(store.gpsTrips)) store.gpsTrips = [];
  const trips = store.gpsTrips;
  if (fix.acc !== null && fix.acc > MAX_ACCURACY_M) return { tripId: trips[trips.length - 1]?.id || '', added: false };

  let trip = trips[trips.length - 1];
  if (!trip || fix.ts - trip.endTs > NEW_TRIP_GAP_MS || (test?.id && trip.testId !== test.id)) {
    trip = newTrip(fix, test);
    trips.push(trip);
    if (trips.length > MAX_TRIPS) trips.splice(0, trips.length - MAX_TRIPS);
  }
  if (test) Object.assign(trip, { make: test.make || trip.make, model: test.model || trip.model, vin: test.vin || trip.vin });

  let speed = box?.speed ?? fix.speed;
  const last = trip.points[trip.points.length - 1];
  let step = 0;
  if (last) {
    step = haversineM(last[1], last[2], fix.lat, fix.lon);
    const dt = fix.ts / 1000 - last[0];
    if (dt > 0 && (step / dt) * 3.6 > MAX_JUMP_KMH) return { tripId: trip.id, added: false };
    if (step < MIN_STEP_M && dt * 1000 < MAX_STILL_MS) {
      trip.endTs = Math.max(trip.endTs, fix.ts);
      return { tripId: trip.id, added: false };
    }
    // Téléphone qui ne donne pas la vitesse, boîtier absent : vitesse moyenne depuis le point précédent
    if ((speed === null || speed === undefined) && dt > 0) speed = (step / dt) * 3.6;
  }
  trip.points.push([Math.round(fix.ts / 1000), round(fix.lat, 5), round(fix.lon, 5),
    speed !== null && speed !== undefined ? Math.round(speed) : null, box?.gear || 0, box?.eco || 0]);
  trip.endTs = Math.max(trip.endTs, fix.ts);
  if (step >= MIN_STEP_M) trip.distM += step;
  if (speed > trip.maxV) trip.maxV = Math.round(speed);
  if (trip.points.length > MAX_POINTS) trip.points = thin(trip.points);
  return { tripId: trip.id, added: true };
}

function summary(trip) {
  const durS = Math.max(0, Math.round((trip.endTs - trip.startTs) / 1000));
  return {
    id: trip.id,
    testId: trip.testId,
    vehicle: [trip.make, trip.model].filter(Boolean).join(' '),
    vin: trip.vin,
    startedAt: new Date(trip.startTs).toISOString(),
    endedAt: new Date(trip.endTs).toISOString(),
    durationS: durS,
    distanceKm: round(trip.distM / 1000, 2),
    maxSpeed: trip.maxV || 0,
    avgSpeed: durS > 60 ? Math.round((trip.distM / 1000) / (durS / 3600)) : null,
    points: trip.points.length
  };
}

function tripList(store) {
  return (store.gpsTrips || []).map(summary).reverse();
}

// Alertes et codes défaut du test (trip_stats) placés au point GPS le plus proche dans le temps
function placeEvents(store, trip) {
  const stats = (store.tripStats || []).find((t) => t.id === trip.testId);
  if (!stats || !trip.points.length) return [];
  const out = [];
  for (const ev of stats.events || []) {
    const t = Date.parse(ev.at || '') / 1000;
    if (!Number.isFinite(t) || t < trip.points[0][0] - 60 || t > trip.points[trip.points.length - 1][0] + 60) continue;
    let best = null;
    for (const p of trip.points) {
      if (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
    }
    if (best && Math.abs(best[0] - t) <= 120) out.push({ at: ev.at, kind: ev.kind, label: ev.label, value: ev.value ?? '', lat: best[1], lon: best[2] });
  }
  return out;
}

function tripView(store, id) {
  const trip = (store.gpsTrips || []).find((t) => t.id === id);
  if (!trip) return null;
  return { ...summary(trip), track: trip.points, events: placeEvents(store, trip) };
}

// Position en direct + points du trajet en cours après « since » (s), pour la carte ouverte
function liveView(store, since = 0) {
  const last = store.gpsLast || null;
  const trip = (store.gpsTrips || [])[(store.gpsTrips || []).length - 1] || null;
  return {
    last,
    ageS: last ? Math.round((Date.now() - last.receivedAt) / 1000) : null,
    trip: trip ? summary(trip) : null,
    newPoints: trip ? trip.points.filter((p) => p[0] > since) : []
  };
}

function deleteTrip(store, id) {
  const trips = store.gpsTrips || [];
  const i = trips.findIndex((t) => t.id === id);
  if (i < 0) return false;
  trips.splice(i, 1);
  return true;
}

module.exports = { parseFix, onFix, tripList, tripView, liveView, deleteTrip, haversineM };
