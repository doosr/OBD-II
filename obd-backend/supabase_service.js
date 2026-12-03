/**
 * supabase_service.js — Service de synchronisation Cloud Supabase pour OBD Pro
 * URL: https://wyfgchvdywttajkyezxb.supabase.co
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://wyfgchvdywttajkyezxb.supabase.co').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind5ZmdjaHZkeXd0dGFqa3llenhiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0NjY1OTQsImV4cCI6MjA5NjA0MjU5NH0.72oEua5EOlraV09MkNQXdvzcfAhJ7ilft1US7ljmRyg';
const DEVICE_SECRET = process.env.DEVICE_SECRET || 'dd3694e3-458d-49ad-adba-989c8268cbd7';

let lastLivePushTime = 0;
const LIVE_PUSH_INTERVAL_MS = 5000; // Push max toutes les 5 secondes pour économiser les quotas

function getHeaders() {
  return {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  };
}

function numOrNull(v) {
  return v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
}

function intOrNull(v) {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
}

function isConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/**
 * Enregistre une session de diagnostic complète dans Supabase (table obd_diagnostics)
 */
async function saveDiagnosticSession(session) {
  if (!isConfigured()) return null;

  try {
    const payload = {
      device_secret: DEVICE_SECRET,
      vin: session.vin || '',
      make: session.make || '',
      model: session.model || '',
      year: session.year || '',
      engine: session.engine || '',
      // null = valeur non lue par le boîtier (colonnes NULL acceptées, voir supabase_setup.sql)
      rpm: intOrNull(session.rpm),
      speed: intOrNull(session.speed),
      temp: intOrNull(session.temp),
      volt: numOrNull(session.volt),
      engine_load: intOrNull(session.load),
      dtc_codes: session.dtc_codes || [],
      dtc_count: (session.dtc_codes || []).length,
      protocol: session.protocol || 'OBD-II CAN',
      cleared: Boolean(session.cleared),
      cleared_at: session.cleared_at || null
    };

    const res = await fetch(`${SUPABASE_URL}/rest/v1/obd_diagnostics`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text();
      console.warn(`[SUPABASE] Erreur sauvegarde diagnostic (${res.status}): ${errText}`);
      return { success: false, status: res.status, error: errText };
    }

    const data = await res.json();
    console.log(`[SUPABASE] Diagnostic enregistré avec succès dans Supabase (${data[0]?.id || 'OK'})`);
    return { success: true, data: data[0] };
  } catch (err) {
    console.warn(`[SUPABASE] Échec connexion lors de la sauvegarde:`, err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Envoie la télémétrie en temps réel vers Supabase (table obd_live_data ou RPC push_obd_data)
 */
async function pushLiveTelemetry(frame) {
  if (!isConfigured()) return null;

  const now = Date.now();
  if (now - lastLivePushTime < LIVE_PUSH_INTERVAL_MS) {
    return null; // Throttle pour éviter de saturer Supabase
  }
  lastLivePushTime = now;

  const payload = {
    device_secret: DEVICE_SECRET,
    make: frame.make || 'Haval',
    model: frame.model || 'H6',
    rpm: Math.round(frame.rpm || 0),
    speed: Math.round(frame.speed || 0),
    temp: Math.round(frame.temp || 0),
    volt: Number(frame.volt || 0),
    engine_load: Math.round(frame.load || 0),
    map_kpa: Math.round(frame.map || 0),
    stft: Number(frame.stft || 0),
    ltft: Number(frame.ltft || 0),
    o2_voltage: Number(frame.o2 || 0),
    maf_grams: Number(frame.maf || 0),
    fuel_level: Math.round(frame.fuel_level || 0),
    protocol: frame.proto || 'OBD-II CAN',
    dtc_codes: frame.dtc || []
  };

  try {
    // 1. Essai via RPC push_obd_data
    const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/push_obd_data`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ p_secret: DEVICE_SECRET, p_data: payload })
    });

    if (rpcRes.ok) return { success: true, method: 'rpc' };

    // 2. Fallback direct vers table obd_live_data
    const tblRes = await fetch(`${SUPABASE_URL}/rest/v1/obd_live_data`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload)
    });

    if (tblRes.ok) return { success: true, method: 'table' };

    return { success: false, status: tblRes.status };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Marque un diagnostic comme effacé dans Supabase
 */
async function markDiagnosticCleared(id) {
  if (!isConfigured()) return null;

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/obd_diagnostics?id=eq.${id}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({
        cleared: true,
        cleared_at: new Date().toISOString()
      })
    });
    return { success: res.ok };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Supprime un diagnostic dans Supabase
 */
async function deleteDiagnostic(id) {
  if (!isConfigured()) return null;

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/obd_diagnostics?id=eq.${id}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    return { success: res.ok };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Récupère l'historique des diagnostics directement depuis Supabase
 */
async function fetchDiagnostics(limit = 50) {
  if (!isConfigured()) return [];

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/obd_diagnostics?select=*&order=created_at.desc&limit=${limit}`, {
      method: 'GET',
      headers: getHeaders()
    });
    if (!res.ok) return [];
    return await res.json();
  } catch (err) {
    console.warn('[SUPABASE] Impossible de récupérer les diagnostics:', err.message);
    return [];
  }
}

/**
 * État et connectivité Supabase
 */
async function checkStatus() {
  const status = {
    configured: isConfigured(),
    url: SUPABASE_URL,
    hasAnonKey: Boolean(SUPABASE_ANON_KEY),
    connected: false,
    tables: {
      obd_diagnostics: false,
      obd_live_data: false,
      obd_dtc_codes: false
    }
  };

  if (!status.configured) return status;

  try {
    const [diagRes, liveRes, dtcRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/obd_diagnostics?limit=1`, { headers: getHeaders() }).catch(() => null),
      fetch(`${SUPABASE_URL}/rest/v1/obd_live_data?limit=1`, { headers: getHeaders() }).catch(() => null),
      fetch(`${SUPABASE_URL}/rest/v1/obd_dtc_codes?limit=1`, { headers: getHeaders() }).catch(() => null)
    ]);

    status.tables.obd_diagnostics = diagRes && diagRes.status === 200;
    status.tables.obd_live_data = liveRes && liveRes.status === 200;
    status.tables.obd_dtc_codes = dtcRes && dtcRes.status === 200;
    status.connected = Boolean(status.tables.obd_diagnostics || status.tables.obd_dtc_codes);
  } catch (e) {
    status.error = e.message;
  }

  return status;
}

module.exports = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  isConfigured,
  saveDiagnosticSession,
  pushLiveTelemetry,
  markDiagnosticCleared,
  deleteDiagnostic,
  fetchDiagnostics,
  checkStatus
};
