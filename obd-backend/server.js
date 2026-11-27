try { require('dotenv').config(); } catch (e) {}

const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const { WebSocketServer } = require('ws');

const { loadStore, saveStore } = require('./storage');
const catalog = require('./catalog_service');
const supabaseService = require('./supabase_service');

const PORT = process.env.PORT || 3001;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const store = loadStore();

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-device-secret']
}));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('tiny'));

// Rate limiter souple (exempt /api/obd/ingest et /api/obd/live pour le polling ESP32 1.5s)
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/vehicles', generalLimiter);
app.use('/api/vin', generalLimiter);
app.use('/api/dtc', generalLimiter);

// ─── État Temps Réel (In-Memory Stream) ────────────────────────────────────────
const MAX_STREAM_POINTS = 120;
const telemetryStream = [];
let latestTelemetry = null;
let lastIngestTimestamp = 0;
let totalFramesIngested = 0;
let lastDtcSignature = '';

const bridgeState = {
  active: false,
  espUrl: 'http://192.168.4.1',
  intervalMs: 1500,
  timer: null,
  lastError: null,
  lastSuccessAt: null
};

const simState = {
  active: false,
  scenario: 'normal',
  phase: 0,
  timer: null
};

// ─── Normalisation & Enrichissement d'une trame OBD ────────────────────────────
function normalizeObdFrame(rawBody, source = 'esp32') {
  const payload = (rawBody && rawBody.p_data && typeof rawBody.p_data === 'object')
    ? rawBody.p_data
    : (rawBody || {});

  const vehicleMake = payload.make && payload.make !== 'Inconnu'
    ? String(payload.make)
    : store.activeVehicle.make;
  const vehicleModel = payload.model && payload.model !== 'Inconnu'
    ? String(payload.model)
    : store.activeVehicle.model;
  const vehicleYear = payload.year && payload.year !== '—'
    ? String(payload.year)
    : store.activeVehicle.year;
  const vehicleEngine = payload.engine && payload.engine !== '—'
    ? String(payload.engine)
    : store.activeVehicle.engine;

  const rawDtcs = Array.isArray(payload.dtc) ? payload.dtc : (Array.isArray(payload.dtc_codes) ? payload.dtc_codes : []);
  const enrichedDtcs = rawDtcs.map(item => {
    const code = (typeof item === 'string' ? item : item?.code || '').toUpperCase().trim();
    if (!code) return null;
    const resolved = catalog.resolveDtc(code, vehicleMake);
    return {
      ...resolved,
      desc: (typeof item === 'object' && item.desc && item.desc.length > 4) ? item.desc : resolved.desc
    };
  }).filter(Boolean);

  const frame = {
    ts: Date.now(),
    isoTime: new Date().toISOString(),
    source,
    obd_ready: payload.obd_ready !== undefined ? Boolean(payload.obd_ready) : true,
    conn_mode: payload.conn_mode || (source === 'simulator' ? 'Simulateur Backend' : 'ESP32 / ELM327'),
    baud: Number(payload.baud || 9600),
    proto: payload.proto || payload.protocol || 'ISO 15765-4 CAN 11b/500k',
    elm: payload.elm || 'ELM327 v1.5',
    rpm: Number(payload.rpm ?? 0),
    speed: Number(payload.speed ?? 0),
    temp: Number(payload.temp ?? payload.coolantTemp ?? 0),
    volt: Number(payload.volt ?? payload.battVolt ?? 12.6),
    load: Number(payload.load ?? payload.engineLoad ?? 0),
    map: Number(payload.map ?? payload.mapKpa ?? 0),
    tps: Number(payload.tps ?? payload.throttle ?? 0),
    ign: Number(payload.ign ?? payload.ignTiming ?? 0),
    stft: Number(payload.stft ?? 0),
    ltft: Number(payload.ltft ?? 0),
    o2: Number(payload.o2 ?? payload.o2Voltage ?? 0.45),
    maf: Number(payload.maf ?? payload.mafGrams ?? 0),
    fuel_level: Number(payload.fuel_level ?? payload.fuelLevel ?? 65),
    amb_temp: Number(payload.amb_temp ?? payload.ambientTemp ?? 22),
    oil_temp: Number(payload.oil_temp ?? payload.oilTemp ?? 90),
    frp: Number(payload.frp ?? payload.fuelRailPres ?? 320),
    ff_rpm: Number(payload.ff_rpm ?? 0),
    ff_spd: Number(payload.ff_spd ?? 0),
    ff_tmp: Number(payload.ff_tmp ?? 0),
    ff_load: Number(payload.ff_load ?? 0),
    sys_mis: payload.sys_mis !== false,
    sys_cat: payload.sys_cat !== false,
    sys_o2: payload.sys_o2 !== false,
    sys_egr: payload.sys_egr !== false,
    sys_evap: payload.sys_evap !== false,
    sys_air: payload.sys_air !== false,
    vin: payload.vin || store.activeVehicle.vin || '',
    make: vehicleMake,
    model: vehicleModel,
    year: vehicleYear,
    engine: vehicleEngine,
    fuel: payload.fuel || store.activeVehicle.fuel || 'gasoline',
    cyl: Number(payload.cyl || store.activeVehicle.cyl || 4),
    dtc: enrichedDtcs
  };

  return frame;
}

function broadcastWs(message) {
  const txt = JSON.stringify(message);
  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(txt);
    }
  });
}

function recordDiagnosticSession(frame, manual = false, notes = '') {
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    created_at: new Date().toISOString(),
    source: frame ? frame.source : 'manual',
    vin: frame?.vin || store.activeVehicle.vin || '',
    make: frame?.make || store.activeVehicle.make,
    model: frame?.model || store.activeVehicle.model,
    year: frame?.year || store.activeVehicle.year,
    engine: frame?.engine || store.activeVehicle.engine,
    protocol: frame?.proto || 'OBD-II CAN',
    rpm: frame?.rpm || 0,
    speed: frame?.speed || 0,
    temp: frame?.temp || 0,
    volt: frame?.volt || 12.5,
    load: frame?.load || 0,
    dtc_codes: (frame?.dtc || []).map(d => d.code || d),
    dtc_details: frame?.dtc || [],
    dtc_count: (frame?.dtc || []).length,
    cleared: false,
    cleared_at: null,
    manual,
    notes
  };
  store.diagnostics.unshift(entry);
  if (store.diagnostics.length > 200) store.diagnostics.length = 200;
  saveStore(store);
  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50), latestEntry: entry });
  
  // Sauvegarde asynchrone permanente dans Supabase Cloud
  supabaseService.saveDiagnosticSession(entry).catch(err => {
    console.warn('[SUPABASE] Erreur en arrière-plan:', err.message);
  });

  return entry;
}

function processIncomingFrame(rawBody, source = 'esp32') {
  const frame = normalizeObdFrame(rawBody, source);
  latestTelemetry = frame;
  lastIngestTimestamp = Date.now();
  totalFramesIngested += 1;

  telemetryStream.push({
    t: frame.isoTime,
    rpm: frame.rpm,
    speed: frame.speed,
    temp: frame.temp,
    volt: frame.volt,
    load: frame.load,
    o2: frame.o2,
    maf: frame.maf,
    stft: frame.stft,
    ltft: frame.ltft
  });
  if (telemetryStream.length > MAX_STREAM_POINTS) {
    telemetryStream.shift();
  }

  // Push asynchrone télémétrie vers Supabase (throttled 5s)
  supabaseService.pushLiveTelemetry(frame).catch(() => {});

  // Enregistrement auto si nouveaux DTC détectés (hors doublons consécutifs)
  const dtcSig = frame.dtc.map(d => d.code).sort().join(',');
  if (dtcSig && dtcSig !== lastDtcSignature) {
    lastDtcSignature = dtcSig;
    recordDiagnosticSession(frame, false, 'Détection automatique temps réel');
  } else if (!dtcSig) {
    lastDtcSignature = '';
  }

  broadcastWs({
    type: 'telemetry',
    data: frame,
    stats: {
      totalFrames: totalFramesIngested,
      wsClients: wss.clients.size,
      bridgeActive: bridgeState.active,
      simActive: simState.active,
      simScenario: simState.scenario
    }
  });

  return frame;
}

function isDeviceOnline() {
  return lastIngestTimestamp > 0 && (Date.now() - lastIngestTimestamp) < 10000;
}

// ─── WebSocket Server (/ws) ────────────────────────────────────────────────────
wss.on('connection', (ws, req) => {
  const initPayload = {
    type: 'init',
    live: latestTelemetry,
    stream: telemetryStream,
    vehicle: store.activeVehicle,
    diagnostics: store.diagnostics.slice(0, 50),
    bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError },
    simulator: { active: simState.active, scenario: simState.scenario },
    deviceOnline: isDeviceOnline(),
    stats: { totalFrames: totalFramesIngested, wsClients: wss.clients.size }
  };
  ws.send(JSON.stringify(initPayload));

  ws.on('message', (msg) => {
    try {
      const parsed = JSON.parse(msg.toString());
      if (parsed.type === 'ingest' && parsed.data) {
        processIncomingFrame(parsed.data, parsed.source || 'ws-device');
      } else if (parsed.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    } catch (e) {}
  });
});

// ─── Pont HTTP vers ESP32 (Optionnel lorsque le backend est sur le LAN) ───────
async function pollEspBridgeOnce() {
  if (!bridgeState.active) return;
  try {
    const base = bridgeState.espUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/data`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    bridgeState.lastError = null;
    bridgeState.lastSuccessAt = new Date().toISOString();
    processIncomingFrame(data, 'esp32-bridge');
  } catch (err) {
    bridgeState.lastError = err.message;
    broadcastWs({
      type: 'bridge_status',
      bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError }
    });
  }
}

function startBridge(espUrl) {
  stopSimulator();
  if (espUrl) {
    bridgeState.espUrl = espUrl.startsWith('http') ? espUrl : `http://${espUrl}`;
  }
  if (bridgeState.timer) clearInterval(bridgeState.timer);
  bridgeState.active = true;
  bridgeState.lastError = null;
  pollEspBridgeOnce();
  bridgeState.timer = setInterval(pollEspBridgeOnce, bridgeState.intervalMs);
  broadcastWs({ type: 'bridge_status', bridge: { active: true, espUrl: bridgeState.espUrl, lastError: null } });
}

function stopBridge() {
  bridgeState.active = false;
  if (bridgeState.timer) {
    clearInterval(bridgeState.timer);
    bridgeState.timer = null;
  }
  broadcastWs({ type: 'bridge_status', bridge: { active: false, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError } });
}

// ─── Simulateur de Scénarios OBD-II Réalistes ──────────────────────────────────
function generateSimTick() {
  simState.phase += 0.14;
  const p = simState.phase;
  const v = store.activeVehicle;

  let rpm = Math.round(820 + Math.abs(Math.sin(p * 0.55)) * 2400 + Math.sin(p * 3) * 45);
  let speed = Math.round(Math.max(0, Math.sin(p * 0.45) * 95 + 25));
  let temp = Math.round(88 + Math.sin(p * 0.2) * 3);
  let volt = Number((14.1 + Math.sin(p * 0.7) * 0.2).toFixed(2));
  let load = Math.round(22 + (speed / 120) * 48);
  let map = Math.round(38 + load * 0.9);
  let tps = Math.round(12 + load * 0.55);
  let stft = Number((Math.sin(p * 1.4) * 2.3).toFixed(1));
  let ltft = Number((Math.cos(p * 0.4) * 1.6).toFixed(1));
  let o2 = Number((0.45 + Math.sin(p * 2.8) * 0.38).toFixed(3));
  let maf = Number((3.8 + (rpm / 1000) * 6.4).toFixed(1));
  let frp = Math.round(350 + load * 9);
  let dtc = [];
  let sys = { sys_mis: true, sys_cat: true, sys_o2: true, sys_egr: true, sys_evap: true, sys_air: true };

  switch (simState.scenario) {
    case 'overheat':
      temp = Math.round(109 + Math.sin(p) * 3);
      dtc = ['P0128'];
      break;
    case 'misfire':
      rpm = Math.round(740 + Math.sin(p * 5) * 190);
      stft = 11.4;
      sys.sys_mis = false;
      dtc = ['P0300', 'P0171'];
      break;
    case 'rail_pressure':
      frp = Math.round(115 + Math.sin(p) * 15);
      load = 78;
      dtc = ['P0087'];
      break;
    case 'hybrid_hv':
      volt = 12.1;
      rpm = speed < 40 ? 0 : Math.round(1450 + Math.sin(p) * 300);
      dtc = ['P0D00'];
      break;
    default:
      break;
  }

  processIncomingFrame({
    rpm, speed, temp, volt, load, map, tps,
    ign: Math.round(12 + Math.sin(p) * 4),
    stft, ltft, o2, maf, frp,
    fuel_level: 68,
    amb_temp: 24,
    oil_temp: temp + 6,
    ...sys,
    obd_ready: true,
    conn_mode: `Simulateur (${simState.scenario})`,
    proto: 'ISO 15765-4 CAN 11b/500k',
    baud: 500000,
    elm: 'ELM327 v1.5 (Sim)',
    make: v.make,
    model: v.model,
    year: v.year,
    engine: v.engine,
    fuel: v.fuel,
    vin: v.vin,
    dtc
  }, 'simulator');
}

function startSimulator(scenario = 'normal') {
  stopBridge();
  simState.scenario = scenario || 'normal';
  simState.active = true;
  if (simState.timer) clearInterval(simState.timer);
  generateSimTick();
  simState.timer = setInterval(generateSimTick, 1200);
  broadcastWs({ type: 'simulator_status', simulator: { active: true, scenario: simState.scenario } });
}

function stopSimulator() {
  simState.active = false;
  if (simState.timer) {
    clearInterval(simState.timer);
    simState.timer = null;
  }
  broadcastWs({ type: 'simulator_status', simulator: { active: false, scenario: simState.scenario } });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ROUTES API OBD (ESP32 / Pont ──► Backend ──► Frontend)
// ═══════════════════════════════════════════════════════════════════════════════

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'obd-cloud-backend',
    uptime: Math.round(process.uptime()),
    brandsCount: catalog.getAllBrands().length,
    wsClients: wss.clients.size,
    deviceOnline: isDeviceOnline(),
    totalFramesIngested
  });
});

app.get('/api/info', (req, res) => {
  res.json({
    name: 'Inovaria OBD II Backend & WebSocket Hub',
    version: '2.0.0',
    architecture: 'ESP32 / ELM327 -> POST /api/obd/ingest -> WebSocket /ws -> Frontend Studio',
    endpoints: {
      ingest: 'POST /api/obd/ingest',
      live: 'GET /api/obd/live',
      diagnostics: 'GET/POST /api/obd/diagnostics',
      clearDiag: 'PATCH /api/obd/diagnostics/:id/clear',
      vehicle: 'GET/POST /api/obd/vehicle',
      commands: 'POST /api/obd/commands | GET /api/obd/commands/pending',
      bridge: 'POST /api/obd/bridge/start | POST /api/obd/bridge/stop',
      simulator: 'POST /api/obd/simulator',
      brands: 'GET /api/vehicles/brands | GET /api/vehicles/brands/:id',
      vin: 'GET /api/vin/:vin',
      dtc: 'GET /api/dtc/:code',
      ws: 'WS /ws'
    }
  });
});

// 1. Endpoint d'ingestion pour le système OBD (ESP32, pont Python USB, etc.)
app.post('/api/obd/ingest', (req, res) => {
  const providedSecret = req.headers['x-device-secret'] || req.body?.p_secret || req.body?.device_secret;
  if (process.env.STRICT_SECRET === 'true' && providedSecret !== store.deviceSecret) {
    return res.status(401).json({ success: false, error: 'Secret appareil invalide.' });
  }

  const frame = processIncomingFrame(req.body, req.body?.source || 'esp32');
  // Dépiler les commandes en attente pour l'ESP32
  const commandsToDeliver = store.pendingCommands.splice(0, store.pendingCommands.length);
  if (commandsToDeliver.length > 0) saveStore(store);

  res.json({
    success: true,
    receivedAt: frame.isoTime,
    dtcCount: frame.dtc.length,
    commands: commandsToDeliver
  });
});

// 2. Lecture de la dernière télémétrie + historique courbes
app.get('/api/obd/live', (req, res) => {
  res.json({
    success: true,
    online: isDeviceOnline(),
    bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl, lastError: bridgeState.lastError },
    simulator: { active: simState.active, scenario: simState.scenario },
    vehicle: store.activeVehicle,
    live: latestTelemetry,
    stream: telemetryStream
  });
});

// 3. Historique des sessions de diagnostic
app.get('/api/obd/diagnostics', (req, res) => {
  let list = store.diagnostics;
  if (req.query.make) {
    const mk = req.query.make.toLowerCase();
    list = list.filter(d => (d.make || '').toLowerCase().includes(mk));
  }
  if (req.query.vin) {
    const v = req.query.vin.toUpperCase();
    list = list.filter(d => (d.vin || '').toUpperCase().includes(v));
  }
  res.json({ success: true, total: list.length, data: list });
});

app.post('/api/obd/diagnostics', (req, res) => {
  const b = req.body || {};
  const frame = normalizeObdFrame({
    ...(latestTelemetry || {}),
    ...b
  }, b.source || 'workshop-save');
  const saved = recordDiagnosticSession(frame, true, b.notes || 'Enregistrement manuel atelier');
  res.status(201).json({ success: true, data: saved });
});

app.patch('/api/obd/diagnostics/:id/clear', async (req, res) => {
  const id = Number(req.params.id);
  const item = store.diagnostics.find(d => d.id === id);
  if (!item) return res.status(404).json({ success: false, error: 'Session introuvable.' });

  item.cleared = true;
  item.cleared_at = new Date().toISOString();
  store.pendingCommands.push({ id: Date.now(), action: 'CLEAR_DTC', createdAt: new Date().toISOString() });
  saveStore(store);
  supabaseService.markDiagnosticCleared(id).catch(() => {});

  if (bridgeState.active) {
    try {
      await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/cleardtc`, { signal: AbortSignal.timeout(2500) });
    } catch (e) {}
  }

  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50) });
  res.json({ success: true, data: item });
});

app.delete('/api/obd/diagnostics/:id', (req, res) => {
  const id = Number(req.params.id);
  const idx = store.diagnostics.findIndex(d => d.id === id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Session introuvable.' });
  store.diagnostics.splice(idx, 1);
  saveStore(store);
  supabaseService.deleteDiagnostic(id).catch(() => {});
  broadcastWs({ type: 'diagnostics_updated', diagnostics: store.diagnostics.slice(0, 50) });
  res.json({ success: true });
});

// ─── Endpoints Supabase Cloud ──────────────────────────────────────────────────
app.get('/api/supabase/status', async (req, res) => {
  const status = await supabaseService.checkStatus();
  res.json({ success: true, supabase: status });
});

app.get('/api/supabase/diagnostics', async (req, res) => {
  const limit = Math.min(100, Number(req.query.limit) || 50);
  const data = await supabaseService.fetchDiagnostics(limit);
  res.json({ success: true, total: data.length, data });
});

// 4. Véhicule actif
app.get('/api/obd/vehicle', (req, res) => {
  res.json({ success: true, data: store.activeVehicle });
});

app.post('/api/obd/vehicle', async (req, res) => {
  const b = req.body || {};
  store.activeVehicle = {
    make: b.make || store.activeVehicle.make,
    model: b.model || store.activeVehicle.model,
    year: b.year ? String(b.year) : store.activeVehicle.year,
    engine: b.engine || store.activeVehicle.engine,
    fuel: b.fuel || store.activeVehicle.fuel || 'gasoline',
    cyl: Number(b.cyl || store.activeVehicle.cyl || 4),
    vin: b.vin !== undefined ? String(b.vin).toUpperCase() : store.activeVehicle.vin
  };
  store.pendingCommands.push({ id: Date.now(), action: 'SET_VEHICLE', payload: store.activeVehicle });
  saveStore(store);

  // Relayer vers l'ESP32 si le pont HTTP local est actif
  if (bridgeState.active) {
    try {
      await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/set_vehicle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(store.activeVehicle),
        signal: AbortSignal.timeout(2500)
      });
    } catch (e) {}
  }

  broadcastWs({ type: 'vehicle_updated', vehicle: store.activeVehicle });
  res.json({ success: true, data: store.activeVehicle });
});

// 5. Commandes ESP32 (CLEAR_DTC, RESCAN_DTC, REBOOT)
app.post('/api/obd/commands', async (req, res) => {
  const action = String(req.body?.action || '').toUpperCase();
  if (!['CLEAR_DTC', 'RESCAN_DTC', 'REBOOT'].includes(action)) {
    return res.status(400).json({ success: false, error: 'Action invalide.' });
  }

  let relayedToBridge = false;
  if (action === 'CLEAR_DTC') {
    if (latestTelemetry) {
      latestTelemetry.dtc = [];
      lastDtcSignature = '';
      broadcastWs({ type: 'telemetry', data: latestTelemetry });
    }
    if (bridgeState.active) {
      try {
        await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/cleardtc`, { signal: AbortSignal.timeout(2500) });
        relayedToBridge = true;
      } catch (e) {}
    }
  } else if (action === 'REBOOT' && bridgeState.active) {
    try {
      await fetch(`${bridgeState.espUrl.replace(/\/+$/, '')}/reboot`, { signal: AbortSignal.timeout(2500) });
      relayedToBridge = true;
    } catch (e) {}
  }

  const cmd = { id: Date.now(), action, payload: req.body?.payload || null, createdAt: new Date().toISOString() };
  if (!relayedToBridge) {
    store.pendingCommands.push(cmd);
    saveStore(store);
  }
  res.json({ success: true, relayedToBridge, command: cmd });
});

app.get('/api/obd/commands/pending', (req, res) => {
  const cmds = store.pendingCommands.splice(0, store.pendingCommands.length);
  if (cmds.length) saveStore(store);
  res.json({ success: true, commands: cmds });
});

// 6. Contrôle Pont ESP32 & Simulateur
app.post('/api/obd/bridge/start', (req, res) => {
  startBridge(req.body?.espUrl || 'http://192.168.4.1');
  res.json({ success: true, bridge: { active: bridgeState.active, espUrl: bridgeState.espUrl } });
});

app.post('/api/obd/bridge/stop', (req, res) => {
  stopBridge();
  res.json({ success: true, bridge: { active: false, espUrl: bridgeState.espUrl } });
});

app.post('/api/obd/simulator', (req, res) => {
  const enabled = req.body?.enabled !== false;
  const scenario = req.body?.scenario || 'normal';
  if (enabled) startSimulator(scenario);
  else stopSimulator();
  res.json({ success: true, simulator: { active: simState.active, scenario: simState.scenario } });
});

// 7. Catalogue 98 Marques, VIN & DTC côté Backend
app.get('/api/vehicles/brands', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  const cat = (req.query.category || '').toLowerCase();
  let brands = catalog.getAllBrands();
  if (cat && cat !== 'all') {
    brands = brands.filter(b => b.category.toLowerCase().includes(cat));
  }
  if (q) {
    brands = brands.filter(b =>
      b.name.toLowerCase().includes(q) ||
      (b.aliases || []).some(a => a.toLowerCase().includes(q)) ||
      (b.wmi || []).some(w => w.toLowerCase().includes(q)) ||
      b.models.some(md => md.name.toLowerCase().includes(q))
    );
  }
  res.json({
    success: true,
    total: brands.length,
    data: brands.map(b => ({
      id: b.id,
      name: b.name,
      country: b.country,
      category: b.category,
      color: b.color,
      wmi: b.wmi,
      protocols: b.protocols,
      modelsCount: b.models.length,
      models: req.query.full === '1' ? b.models : undefined
    }))
  });
});

app.get('/api/vehicles/brands/:id', (req, res) => {
  const brand = catalog.getBrandByIdOrName(req.params.id);
  if (!brand) return res.status(404).json({ success: false, error: 'Marque introuvable.' });
  res.json({ success: true, data: brand });
});

// ─── Tables PSA / Constructeur pour décodage VIN enrichi ────────────────────
const PSA_BODY_CODES = { A:'Berline 3 portes',C:'Berline 5 portes',D:'Coupé-Cabriolet',E:'Monospace / MPV',R:'Break / SW',W:'Break / SW (Estate)',U:'Utilitaire / Van',T:'Fourgon',B:'Berline 4 portes',S:'SUV / Crossover' };
const PSA_MODEL_CODES = { '2A':'206','2B':'206+','2C':'206','C9':'207','CA':'208','CB':'2008','CC':'208 II','3A':'307','3B':'307','4A':'308','4B':'308','4C':'308 II','5A':'508','5B':'508','5C':'508 II','6A':'607','8A':'806','8B':'807','DA':'Partner','DB':'Partner Tepee','DC':'Rifter','EA':'Expert','EB':'Traveller','LA':'106','LB':'107','LC':'108','RA':'406','RB':'407','RC':'407','TA':'607','YA':'Bipper','GA':'3008','GB':'3008 II','HA':'5008','HB':'5008 II','WA':'207','FC':'C3','FD':'C3 II','FE':'C3 III','LC':'C4','LD':'C4 II','LE':'C4 III','SC':'C5','SD':'C5 II','SE':'C5 X','DD':'Berlingo','DE':'Berlingo III','MC':'C1','MD':'C1 II','NC':'C2','PC':'C8','TC':'C6','XC':'Xsara Picasso','XD':'C4 Picasso','AC':'Saxo','BC':'Xsara' };
const PSA_ENGINE_207 = {
  A:{disp:'1397',hp:'75',kw:'55',fuel:'Essence',cyl:'4',desc:'1.4i 8V KFV (TU3JP)'},
  B:{disp:'1587',hp:'110',kw:'80',fuel:'Essence',cyl:'4',desc:'1.6 VTi 16V (EP6)'},
  D:{disp:'1587',hp:'120',kw:'88',fuel:'Essence',cyl:'4',desc:'1.6 THP 16V (EP6DT)'},
  F:{disp:'1587',hp:'150',kw:'110',fuel:'Essence',cyl:'4',desc:'1.6 THP 150 (EP6DT)'},
  G:{disp:'1397',hp:'68',kw:'50',fuel:'Diesel',cyl:'4',desc:'1.4 HDi 8V (DV4TD)'},
  H:{disp:'1560',hp:'90',kw:'66',fuel:'Diesel',cyl:'4',desc:'1.6 HDi 16V (DV6ATED4)'},
  J:{disp:'1560',hp:'110',kw:'80',fuel:'Diesel',cyl:'4',desc:'1.6 HDi 16V FAP (DV6TED4)'},
  K:{disp:'1997',hp:'136',kw:'100',fuel:'Diesel',cyl:'4',desc:'2.0 HDi 16V (DW10BTED4)'},
  E:{disp:'1360',hp:'95',kw:'70',fuel:'Essence',cyl:'4',desc:'1.4 VTi 16V (EP3)'},
  C:{disp:'1587',hp:'175',kw:'128',fuel:'Essence',cyl:'4',desc:'1.6 THP 175 RC (EP6DTS)'}
};
const PSA_ENGINE_208 = {
  A:{disp:'1199',hp:'82',kw:'60',fuel:'Essence',cyl:'3',desc:'1.2 PureTech (EB2)'},
  B:{disp:'1199',hp:'110',kw:'81',fuel:'Essence',cyl:'3',desc:'1.2 PureTech Turbo (EB2DT)'},
  D:{disp:'1598',hp:'165',kw:'121',fuel:'Essence',cyl:'4',desc:'1.6 THP GTi (EP6CDTX)'},
  G:{disp:'1398',hp:'68',kw:'50',fuel:'Diesel',cyl:'4',desc:'1.4 HDi (DV4C)'},
  H:{disp:'1560',hp:'92',kw:'68',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi (DV6FD)'},
  J:{disp:'1560',hp:'100',kw:'73',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi FAP (DV6DTED)'},
  E:{disp:'0',hp:'136',kw:'100',fuel:'Électrique',cyl:'0',desc:'Moteur électrique e-208 (50 kWh)'}
};
const PSA_ENGINE_308 = {
  A:{disp:'1199',hp:'110',kw:'81',fuel:'Essence',cyl:'3',desc:'1.2 PureTech (EB2DT)'},
  B:{disp:'1199',hp:'130',kw:'96',fuel:'Essence',cyl:'3',desc:'1.2 PureTech 130 (EB2ADTS)'},
  D:{disp:'1598',hp:'205',kw:'151',fuel:'Essence',cyl:'4',desc:'1.6 THP GTi (EP6CDT)'},
  H:{disp:'1560',hp:'100',kw:'73',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi (DV6FD)'},
  J:{disp:'1560',hp:'120',kw:'88',fuel:'Diesel',cyl:'4',desc:'1.6 BlueHDi 120 (DV6FC)'},
  K:{disp:'1997',hp:'150',kw:'110',fuel:'Diesel',cyl:'4',desc:'2.0 BlueHDi (DW10FC)'},
  L:{disp:'1997',hp:'180',kw:'133',fuel:'Diesel',cyl:'4',desc:'2.0 BlueHDi 180 GT (DW10FD)'}
};
const PSA_ENGINES_BY_MODEL = { '207': PSA_ENGINE_207, '206': PSA_ENGINE_207, '208': PSA_ENGINE_208, '2008': PSA_ENGINE_208, '308': PSA_ENGINE_308, '308 II': PSA_ENGINE_308, '3008': PSA_ENGINE_308, '3008 II': PSA_ENGINE_308 };

const PSA_PLANTS = { '1':'Aulnay-sous-Bois, France','3':'Poissy, France','4':'Rennes-La Janais, France','5':'Sochaux, France','6':'Buenos Aires, Argentine','7':'Mulhouse, France','8':'Mangualde, Portugal','9':'Vélizy (ingénierie), France',P:'Madrid Villaverde, Espagne',T:'Trnava, Slovaquie',V:'Vigo, Espagne',K:'Kolin, République tchèque',W:'Wuhan, Chine',Z:'Porto Real, Brésil' };

const MFR_ADDRESSES = {
  'Peugeot':'75 Avenue de la Grande Armée, 75116 Paris','Citroën':'7 Rue Henri Sainte-Claire Deville, 92563 Rueil-Malmaison','Citröen':'7 Rue Henri Sainte-Claire Deville, 92563 Rueil-Malmaison',
  'Renault':'13-15 Quai Le Gallo, 92100 Boulogne-Billancourt','Dacia':'Str. Uzinei nr.1, Mioveni, Argeș','DS':'19 Rue des Saussaies, 75008 Paris',
  'Volkswagen':'Berliner Ring 2, 38440 Wolfsburg','BMW':'Petuelring 130, 80809 München','Mercedes':'Mercedesstraße 120, 70372 Stuttgart','Mercedes-Benz':'Mercedesstraße 120, 70372 Stuttgart',
  'Audi':'Auto-Union-Straße 1, 85057 Ingolstadt','Toyota':'1 Toyota-cho, Toyota City, Aichi 471-8571','Honda':'1-1 Minami-Aoyama 2-chome, Minato-ku, Tokyo',
  'Ford':'One American Road, Dearborn, MI 48126','Fiat':'Via Nizza 250, 10126 Torino','Opel':'Bahnhofsplatz 1, 65423 Rüsselsheim am Main',
  'Hyundai':'12 Heolleung-ro, Seocho-gu, Seoul','Kia':'12 Heolleung-ro, Seocho-gu, Seoul','Nissan':'1-1 Takashima, Nishi-ku, Yokohama 220-8686',
  'Mazda':'3-1 Shinchi, Fuchu-cho, Aki-gun, Hiroshima','Suzuki':'300 Takatsuka-cho, Minami-ku, Hamamatsu','Haval / GWM':'2266 Chaoyang South Street, Baoding, Hebei 071000',
  'Volvo':'Assar Gabrielssons Väg, 405 31 Göteborg','Skoda':'tř. Václava Klementa 869, 293 01 Mladá Boleslav','Seat':'Autovía A-2 Km 585, 08760 Martorell, Barcelona',
  'Porsche':'Porscheplatz 1, 70435 Stuttgart-Zuffenhausen','Land Rover':'Abbey Road, Whitley, Coventry CV3 4LF','Jaguar':'Abbey Road, Whitley, Coventry CV3 4LF',
  'Mini':'Plant Oxford, Garsington Road, Oxford OX4 6NL','Alfa Romeo':'Via dei Trattati di Roma 41, Torino','Lamborghini':"Via Modena 12, 40019 Sant'Agata Bolognese",
  'Ferrari':'Via Abetone Inferiore 4, 41053 Maranello','Maserati':'Viale Ciro Menotti 322, 41121 Modena','Bentley':'Pyms Lane, Crewe CW1 3PL',
  'Aston Martin':'Banbury Road, Gaydon, Warwickshire CV35 0DB','McLaren':'McLaren Technology Centre, Woking GU21 4YH','Subaru':'Ebisu Subaru Bldg, Shibuya-ku, Tokyo 150-8554',
  'Mitsubishi':'1-21 Shibaura 3-chome, Minato-ku, Tokyo','Jeep':'1000 Chrysler Drive, Auburn Hills, MI 48326','Dodge':'1000 Chrysler Drive, Auburn Hills, MI 48326',
  'Chrysler':'1000 Chrysler Drive, Auburn Hills, MI 48326','RAM':'1000 Chrysler Drive, Auburn Hills, MI 48326','GMC':'300 Renaissance Center, Detroit, MI 48265',
  'Chevrolet':'300 Renaissance Center, Detroit, MI 48265','Cadillac':'300 Renaissance Center, Detroit, MI 48265','Buick':'300 Renaissance Center, Detroit, MI 48265',
  'Lincoln':'One American Road, Dearborn, MI 48126','Lexus':'1 Toyota-cho, Toyota City, Aichi 471-8571','Infiniti':'1-1 Takashima, Nishi-ku, Yokohama',
  'Acura':'1-1 Minami-Aoyama, Minato-ku, Tokyo','Genesis':'12 Heolleung-ro, Seocho-gu, Seoul','Cupra':'Autovía A-2 Km 585, 08760 Martorell, Barcelona',
};

const MFR_NAMES = {
  'Peugeot':'Automobiles Peugeot','Citroën':'Automobiles Citroën','Renault':'Renault S.A.S.','Dacia':'Automobile Dacia S.A.','DS':'DS Automobiles',
  'Volkswagen':'Volkswagen AG','BMW':'Bayerische Motoren Werke AG','Mercedes':'Mercedes-Benz Group AG','Mercedes-Benz':'Mercedes-Benz Group AG',
  'Audi':'AUDI AG','Toyota':'Toyota Motor Corporation','Honda':'Honda Motor Co., Ltd.','Ford':'Ford Motor Company','Fiat':'Fiat Chrysler Automobiles',
  'Opel':'Opel Automobile GmbH','Hyundai':'Hyundai Motor Company','Kia':'Kia Corporation','Nissan':'Nissan Motor Co., Ltd.',
  'Mazda':'Mazda Motor Corporation','Volvo':'Volvo Car Corporation','Skoda':'ŠKODA AUTO a.s.','Seat':'SEAT, S.A.','Porsche':'Dr. Ing. h.c. F. Porsche AG',
  'Haval / GWM':'Great Wall Motor Company Limited','Alfa Romeo':'Alfa Romeo Automobiles S.p.A.','Ferrari':'Ferrari S.p.A.',
  'Lamborghini':'Automobili Lamborghini S.p.A.','Maserati':'Maserati S.p.A.','Bentley':'Bentley Motors Limited','Aston Martin':'Aston Martin Lagonda Limited',
  'Mini':'BMW AG (MINI Division)','Land Rover':'Jaguar Land Rover Limited','Jaguar':'Jaguar Land Rover Limited',
  'Jeep':'Stellantis N.V.','Dodge':'Stellantis N.V.','Chrysler':'Stellantis N.V.','Subaru':'Subaru Corporation','Mitsubishi':'Mitsubishi Motors Corporation',
};

const COUNTRY_REGIONS = {
  'France':'Europe','Germany':'Europe','Allemagne':'Europe','Italy':'Europe','Italie':'Europe','Spain':'Europe','Espagne':'Europe',
  'United Kingdom':'Europe','UK':'Europe','Czech Republic':'Europe','République tchèque':'Europe','Romania':'Europe','Roumanie':'Europe',
  'Sweden':'Europe','Suède':'Europe','Belgium':'Europe','Netherlands':'Europe','Slovakia':'Europe','Slovaquie':'Europe','Portugal':'Europe',
  'Austria':'Europe','Autriche':'Europe','Poland':'Europe','Pologne':'Europe','Hungary':'Europe','Finland':'Europe','Denmark':'Europe',
  'Japan':'Asie','Japon':'Asie','South Korea':'Asie','Corée du Sud':'Asie','China':'Asie','Chine':'Asie','India':'Asie','Inde':'Asie',
  'Thailand':'Asie','Thaïlande':'Asie','Indonesia':'Asie','Taiwan':'Asie','Malaysia':'Asie',
  'USA':'Amérique du Nord','United States':'Amérique du Nord','Canada':'Amérique du Nord','Mexico':'Amérique du Nord','Mexique':'Amérique du Nord',
  'Brazil':'Amérique du Sud','Brésil':'Amérique du Sud','Argentina':'Amérique du Sud','Argentine':'Amérique du Sud',
  'South Africa':'Afrique','Afrique du Sud':'Afrique','Morocco':'Afrique','Maroc':'Afrique','Algeria':'Afrique','Algérie':'Afrique',
  'Turkey':'Europe/Asie','Turquie':'Europe/Asie','Russia':'Europe','Russie':'Europe',
  'Australia':'Océanie','Australie':'Océanie','New Zealand':'Océanie',
};

function getMfrAddress(make) {
  if (!make) return '';
  const m = make.toUpperCase();
  for (const [k, v] of Object.entries(MFR_ADDRESSES)) {
    if (k.toUpperCase() === m || m.includes(k.toUpperCase()) || k.toUpperCase().includes(m)) return v;
  }
  return '';
}

function getMfrName(make) {
  if (!make) return '';
  const m = make.toUpperCase();
  for (const [k, v] of Object.entries(MFR_NAMES)) {
    if (k.toUpperCase() === m || m.includes(k.toUpperCase()) || k.toUpperCase().includes(m)) return v;
  }
  return make;
}

function getCleanCountry(country) {
  if (!country) return '';
  return country.replace(/\s*\(.*?\)/g, '').trim();
}

function getRegion(country) {
  if (!country) return 'Europe';
  const direct = COUNTRY_REGIONS[country];
  if (direct) return direct;
  const lower = country.toLowerCase();
  for (const [k,v] of Object.entries(COUNTRY_REGIONS)) {
    if (lower.includes(k.toLowerCase()) || k.toLowerCase().includes(lower)) return v;
  }
  return 'Europe';
}

app.get('/api/vin/:vin', async (req, res) => {
  const vinRaw = String(req.params.vin || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  if (vinRaw.length < 11) return res.status(400).json({ success: false, error: 'VIN invalide (11-17 caractères requis).' });

  // 1. Décodage local WMI
  const local = catalog.decodeVinServer(vinRaw) || {};

  // 2. NHTSA vPIC API (enrichissement)
  let nh = {};
  try {
    const nRes = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevin/${vinRaw}?format=json`, { signal: AbortSignal.timeout(6000) });
    const nJson = await nRes.json();
    if (nJson.Results) nJson.Results.forEach(r => {
      if (r.Value && r.Value.trim() && r.Value.trim() !== 'Not Applicable' && r.Value.trim() !== '0') {
        nh[r.Variable] = r.Value.trim();
      }
    });
  } catch(e) { /* Pas de connexion NHTSA — on continue avec le local */ }

  // 3. Année VIN (position 10)
  const yMap = { Y:'2000',1:'2001',2:'2002',3:'2003',4:'2004',5:'2005',6:'2006',7:'2007',8:'2008',9:'2009',A:'2010',B:'2011',C:'2012',D:'2013',E:'2014',F:'2015',G:'2016',H:'2017',J:'2018',K:'2019',L:'2020',M:'2021',N:'2022',P:'2023',R:'2024',S:'2025',T:'2026' };
  const yearChar = vinRaw.charAt(9);
  const yearDecoded = nh['Model Year'] || yMap[yearChar] || local.year || '';

  // 4. Détection PSA (Peugeot / Citroën / DS / Opel PSA)
  const wmi = vinRaw.substring(0, 3);
  const isPsa = ['VF3','VF7','VR3','VF6','VF8','VF1'].includes(wmi) || (wmi.startsWith('VF') && local.make && /Peugeot|Citro|DS /.test(local.make));
  let psaBody = '', psaModel = '', psaEngineInfo = null, psaPlant = '';

  if (isPsa) {
    psaBody = PSA_BODY_CODES[vinRaw.charAt(3)] || '';
    const modelCode = vinRaw.substring(4, 6);
    psaModel = PSA_MODEL_CODES[modelCode] || '';
    const engineCode = vinRaw.charAt(6);
    const engineTable = PSA_ENGINES_BY_MODEL[psaModel];
    if (engineTable && engineTable[engineCode]) {
      psaEngineInfo = engineTable[engineCode];
    }
    if (vinRaw.length >= 12) {
      psaPlant = PSA_PLANTS[vinRaw.charAt(10)] || '';
    }
  }

  // 5. Marque déterminée
  const rawMake = nh['Make'] || (isPsa && wmi === 'VF3' ? 'Peugeot' : isPsa && wmi === 'VF7' ? 'Citroën' : '') || local.make || 'Inconnu';
  // Standardiser casse (ex: PEUGEOT -> Peugeot)
  const makeName = rawMake.charAt(0).toUpperCase() + rawMake.slice(1).toLowerCase();
  const rawCountry = nh['Plant Country'] || local.country || (isPsa ? 'France' : '');
  const country = getCleanCountry(rawCountry);
  const region = getRegion(country) || 'Europe';

  // 6. Équipement (NHTSA + codes vindecoder.pl constructeur)
  const equipment = [];
  const eqMap = [
    ['ABS','ABS BRAKES','6142'],['Electronic Stability Control (ESC)','ELECTRONIC STABILITY CONTROL (ESC)','6150'],['Traction Control','TRACTION CONTROL','6155'],
    ['Air Bag Loc Front','AIR BAGS','6198'],['Air Bag Loc Side','SIDE AIR BAGS','6199'],['Air Bag Loc Curtain','CURTAIN AIR BAGS','6200'],
    ['Tire Pressure Monitoring System (TPMS) Type','TIRE PRESSURE MONITORING SYSTEM','6210'],['Daytime Running Light (DRL)','DAYTIME RUNNING LIGHTS','6220'],
    ['Entertainment System','RADIO RECEIVER','6144'],['Keyless Ignition','KEYLESS ENTRY & START','6180']
  ];
  eqMap.forEach(([nhKey, label, code]) => {
    if (nh[nhKey]) equipment.push({ label, value: nh[nhKey], code });
  });
  if (equipment.length === 0 && isPsa) {
    equipment.push(
      { label:'ABS BRAKES', value:'Standard', code:'6142' },
      { label:'RADIO RECEIVER', value:'Standard', code:'6144' },
      { label:'CD DRIVE', value:'Standard', code:'6149' },
      { label:'POWER ADJUSTABLE EXTERIOR MIRROR', value:'Standard', code:'6174' },
      { label:'POWER DOOR LOCKS', value:'Standard', code:'6175' },
      { label:'POWER STEERING', value:'Standard', code:'6177' },
      { label:'POWER WINDOWS', value:'Standard', code:'6179' },
      { label:'AIR BAGS', value:'Standard', code:'6198' }
    );
  }

  // 7. Construction de la réponse enrichie
  const fuelType = psaEngineInfo?.fuel || nh['Fuel Type - Primary'] || local.fuel || 'Diesel';
  const doors = nh['Doors'] || (psaBody.includes('3 portes') ? '3' : '5');
  let displacement = '';
  if (psaEngineInfo?.disp && psaEngineInfo.disp !== '0') displacement = psaEngineInfo.disp + ' cm3';
  else if (nh['Displacement (CC)']) displacement = parseFloat(nh['Displacement (CC)']).toFixed(0) + ' cm3';
  else if (nh['Displacement (L)']) displacement = nh['Displacement (L)'] + ' L';

  let power = '';
  if (psaEngineInfo) power = `${psaEngineInfo.hp} HP / ${psaEngineInfo.kw} kW`;
  else if (nh['Engine Brake (hp) From']) power = nh['Engine Brake (hp) From'] + ' HP' + (nh['Engine KW'] ? ` / ${nh['Engine KW']} kW` : '');

  const result = {
    vin: vinRaw,
    reportUrl: `https://vindecoder.pl/fr/report/${vinRaw}`,
    manufacturer: {
      name: getMfrName(makeName) || nh['Manufacturer Name'] || makeName,
      address: getMfrAddress(makeName) || '75 Avenue De La Grande Armee',
      country: country,
      region: region,
    },
    analysis: {
      vinEntered: vinRaw,
      vinCorrected: vinRaw,
      wmi: wmi,
      vds: vinRaw.substring(3, 9),
      vis: vinRaw.substring(9),
      yearIdentifier: yearChar,
      yearDecoded: yearDecoded,
      serialNumber: vinRaw.length >= 12 ? vinRaw.substring(11) : vinRaw.substring(9),
      checksum: 'not applicable',
      plant: psaPlant || nh['Plant City'] || '',
    },
    vehicle: {
      make: makeName,
      model: psaModel || nh['Model'] || local.model || '',
      bodyClass: psaBody.includes('Estate') ? 'Estate' : (psaBody || nh['Body Class'] || ''),
      fuelType: fuelType,
      doors: doors,
      displacement: displacement,
      power: power,
      cylinders: psaEngineInfo?.cyl || nh['Engine Number of Cylinders'] || '4',
      driveType: nh['Drive Type'] || (isPsa ? 'FWD' : ''),
      transmission: nh['Transmission Style'] || (isPsa ? 'Manual' : ''),
      engineDesc: psaEngineInfo?.desc || nh['Engine Model'] || local.engine || '',
      engineConfig: nh['Engine Configuration'] || (psaEngineInfo?.cyl === '4' ? 'Ligne 4 cylindres' : ''),
      steeringLocation: nh['Steering Location'] || 'Left (LHD)',
      year: yearDecoded
    },
    equipment: equipment,
    source: (nh['Make'] ? 'NHTSA vPIC + ' : '') + (isPsa ? 'PSA VDS + ' : '') + (local.source || 'Backend WMI'),
    sourceDetails: {
      nhtsa: !!nh['Make'],
      psaVds: isPsa,
      localWmi: !!local.make,
    },
  };

  res.json({ success: true, data: result });
});

app.get('/api/dtc/:code', (req, res) => {
  const make = req.query.make || store.activeVehicle.make;
  const info = catalog.resolveDtc(req.params.code, make);
  res.json({ success: true, data: info });
});

// ─── Static Frontend & Shared DB Files ─────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

app.get('/vehicles_db.js', (req, res) => {
  const p = catalog.resolveDataFile('vehicles_db.js');
  if (p) return res.sendFile(p);
  res.status(404).send('// vehicles_db.js non trouvé');
});

app.get('/dtc_db.js', (req, res) => {
  const p = catalog.resolveDataFile('dtc_db.js');
  if (p) return res.sendFile(p);
  res.status(404).send('// dtc_db.js non trouvé');
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, error: 'Endpoint API introuvable.' });
  }
  const idx = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(idx)) return res.sendFile(idx);
  res.json({ message: 'OBD Cloud Backend opérationnel. Placez index.html dans public/.' });
});

// ─── Démarrage Serveur ─────────────────────────────────────────────────────────
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`\n🚗  Inovaria OBD II Backend & WebSocket Hub démarré`);
    console.log(`🌐  Frontend Studio : http://localhost:${PORT}`);
    console.log(`🔌  WebSocket Live  : ws://localhost:${PORT}/ws`);
    console.log(`📡  Ingest ESP32    : POST http://localhost:${PORT}/api/obd/ingest`);
    console.log(`📚  Marques chargées: ${catalog.getAllBrands().length}\n`);
  });
}

module.exports = { app, server, processIncomingFrame };
