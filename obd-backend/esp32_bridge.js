#!/usr/bin/env node
/**
 * Pont Local ESP32 -> Backend OBD Cloud (Local ou Render)
 * Utile si votre ESP32 est connecté en Wi-Fi direct (192.168.4.1)
 * et que vous voulez envoyer ses données en temps réel vers votre Backend Render !
 *
 * Usage :
 *   node esp32_bridge.js --esp http://192.168.4.1 --backend https://votre-app.onrender.com
 */

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return (idx !== -1 && args[idx + 1]) ? args[idx + 1] : fallback;
}

const ESP_URL = getArg('esp', process.env.ESP_URL || 'http://192.168.4.1').replace(/\/+$/, '');
const BACKEND_URL = getArg('backend', process.env.BACKEND_URL || 'http://localhost:3001').replace(/\/+$/, '');
const SECRET = getArg('secret', process.env.DEVICE_SECRET || 'dd3694e3-458d-49ad-adba-989c8268cbd7');
const INTERVAL_MS = Number(getArg('interval', process.env.INTERVAL_MS || '1500'));

console.log('====================================================');
console.log('  PONT OBD ESP32  -->  BACKEND CLOUD');
console.log('====================================================');
console.log('  Source ESP32  :', ESP_URL + '/data');
console.log('  Cible Backend :', BACKEND_URL + '/api/obd/ingest');
console.log('  Cadence       :', INTERVAL_MS + ' ms');
console.log('====================================================\n');

async function executeEspCommand(cmd) {
  try {
    if (cmd.action === 'CLEAR_DTC') {
      await fetch(`${ESP_URL}/cleardtc`, { signal: AbortSignal.timeout(3000) });
      console.log('[BRIDGE] Commande CLEAR_DTC exécutée sur ESP32');
    } else if (cmd.action === 'SET_VEHICLE' && cmd.payload) {
      await fetch(`${ESP_URL}/set_vehicle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd.payload),
        signal: AbortSignal.timeout(3000)
      });
      console.log('[BRIDGE] Commande SET_VEHICLE exécutée sur ESP32');
    } else if (cmd.action === 'REBOOT') {
      await fetch(`${ESP_URL}/reboot`, { signal: AbortSignal.timeout(3000) });
      console.log('[BRIDGE] Commande REBOOT exécutée sur ESP32');
    }
  } catch (err) {
    console.error(`[BRIDGE] Échec commande ${cmd.action}:`, err.message);
  }
}

async function tick() {
  try {
    const r = await fetch(`${ESP_URL}/data`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error(`ESP32 HTTP ${r.status}`);
    const data = await r.json();

    const postRes = await fetch(`${BACKEND_URL}/api/obd/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-secret': SECRET
      },
      body: JSON.stringify({ ...data, source: 'esp32-bridge-cli' }),
      signal: AbortSignal.timeout(4000)
    });

    if (!postRes.ok) throw new Error(`Backend HTTP ${postRes.status}`);
    const ack = await postRes.json();
    console.log(`[OK] RPM:${data.rpm || 0} | SPD:${data.speed || 0} | TMP:${data.temp || 0}°C | DTC:${(data.dtc || []).length}`);

    if (Array.isArray(ack.commands)) {
      for (const cmd of ack.commands) {
        await executeEspCommand(cmd);
      }
    }
  } catch (err) {
    console.error('[WAIT]', err.message);
  }
}

setInterval(tick, INTERVAL_MS);
tick();
