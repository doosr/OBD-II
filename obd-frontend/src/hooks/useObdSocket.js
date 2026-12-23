import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getWsUrl } from '../api';
import { PID_KEYS } from '../lib/pids';
import { engagedGear, leverPos } from '../lib/gearShifts';
import { setServerWeather } from '../lib/weather';
import { setServerRoad } from '../lib/roadInfo';

// ~18 min d'historique à 1,2 s/trame
const MAX_STREAM = 900;

function toStreamPoint(d) {
  const pt = { t: d.isoTime || new Date().toISOString() };
  PID_KEYS.forEach((k) => {
    if (d[k] !== undefined && d[k] !== null) pt[k] = Number(d[k]);
  });
  // Couple calculé par le moteur (PID 62 × 63) : nuage couple × régime de la page Moteur & Boîte
  if (d.drive?.torque_nm !== undefined && d.drive?.torque_nm !== null) pt.tq_nm = Number(d.drive.torque_nm);
  // Rapport engagé et levier lu : changements de rapport (page Jumeau numérique)
  const gear = engagedGear(d);
  if (gear !== null) pt.gear = gear;
  const lv = leverPos(d);
  if (lv) pt.lv = lv;
  return pt;
}

export function useObdSocket() {
  const [wsState, setWsState] = useState('connecting');
  const [liveData, setLiveData] = useState(null);
  const [streamData, setStreamData] = useState([]);
  const [activeVehicle, setActiveVehicle] = useState(null);
  const [diagnostics, setDiagnostics] = useState([]);
  const [simState, setSimState] = useState({ active: false, scenario: 'normal' });
  const [bridgeState, setBridgeState] = useState({ active: false, espUrl: 'http://192.168.4.1', lastError: null });
  const [stats, setStats] = useState({ totalFrames: 0, wsClients: 0 });
  // Analyse IA du diagnostic (backend ai_diagnosis.js) : état et dernier résultat
  const [aiState, setAiState] = useState(null);
  // Test en cours (voiture diagnostiquée) et effacement des codes (demande, résultat de la voiture)
  const [testState, setTestState] = useState(null);
  const [clearState, setClearState] = useState(null);

  const wsRef = useRef(null);
  const retriesRef = useRef(0);
  const timerRef = useRef(null);
  const testIdRef = useRef(null);

  const hydrateInitial = useCallback(async () => {
    try {
      const [liveRes, diagRes, aiRes] = await Promise.all([
        apiFetch('/api/obd/live'),
        apiFetch('/api/obd/diagnostics'),
        apiFetch('/api/ai/diagnosis').catch(() => null)
      ]);
      if (aiRes?.data) setAiState(aiRes.data);
      if (liveRes.vehicle) setActiveVehicle(liveRes.vehicle);
      if (liveRes.live) setLiveData(liveRes.live);
      if (Array.isArray(liveRes.stream)) setStreamData(liveRes.stream);
      if (liveRes.simulator) setSimState(liveRes.simulator);
      if (liveRes.bridge) setBridgeState(liveRes.bridge);
      if (liveRes.test) {
        testIdRef.current = liveRes.test.id;
        setTestState(liveRes.test);
      }
      if (liveRes.clear) setClearState(liveRes.clear);
      if (Array.isArray(diagRes.data)) setDiagnostics(diagRes.data);
    } catch {
      // Backend might still be waking up; WS reconnect handles retry
    }
  }, []);

  const connect = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState <= 1) {
      wsRef.current.close();
    }

    setWsState('connecting');
    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      retriesRef.current = 0;
      setWsState('connected');
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        switch (msg.type) {
          case 'init':
            if (msg.live) setLiveData(msg.live);
            if (Array.isArray(msg.stream)) setStreamData(msg.stream);
            if (msg.vehicle) setActiveVehicle(msg.vehicle);
            if (Array.isArray(msg.diagnostics)) setDiagnostics(msg.diagnostics);
            if (msg.simulator) setSimState(msg.simulator);
            if (msg.bridge) setBridgeState(msg.bridge);
            if (msg.stats) setStats(msg.stats);
            if (msg.ai) setAiState(msg.ai);
            if (msg.test) {
              testIdRef.current = msg.test.id;
              setTestState(msg.test);
            }
            if (msg.clear) setClearState(msg.clear);
            break;

          case 'test_started':
            if (msg.test) {
              // Nouvelle voiture / nouveau test : les courbes repartent de zéro
              if (testIdRef.current && testIdRef.current !== msg.test.id) setStreamData([]);
              testIdRef.current = msg.test.id;
              setTestState({ ...msg.test, _saved: msg.saved || null, _reason: msg.reason || '', _previous: msg.previous || null });
            }
            break;

          case 'clear_state':
            if (msg.clear) setClearState(msg.clear);
            break;

          case 'ai_diagnosis':
            if (msg.ai) setAiState(msg.ai);
            break;

          case 'weather':
            setServerWeather(msg.weather);
            break;

          case 'road':
            setServerRoad(msg.road);
            break;

          case 'telemetry':
            if (msg.data) {
              // _rx : heure de réception sur cet écran (vitesse actuelle comparée aux panneaux, roadInfo.carSpeed)
              setLiveData({ ...msg.data, _rx: Date.now() });
              setStreamData((prev) => {
                const next = [...prev, toStreamPoint(msg.data)];
                return next.length > MAX_STREAM ? next.slice(next.length - MAX_STREAM) : next;
              });
            }
            if (msg.stats) {
              setStats(msg.stats);
              if (msg.stats.simActive !== undefined) {
                setSimState({ active: msg.stats.simActive, scenario: msg.stats.simScenario || 'normal' });
              }
              if (msg.stats.bridgeActive !== undefined) {
                setBridgeState((b) => ({ ...b, active: msg.stats.bridgeActive }));
              }
            }
            break;

          case 'diagnostics_updated':
            if (Array.isArray(msg.diagnostics)) setDiagnostics(msg.diagnostics);
            break;

          case 'vehicle_updated':
            if (msg.vehicle) setActiveVehicle(msg.vehicle);
            break;

          case 'simulator_status':
            if (msg.simulator) setSimState(msg.simulator);
            break;

          case 'bridge_status':
            if (msg.bridge) setBridgeState(msg.bridge);
            break;

          default:
            break;
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      setWsState('disconnected');
      if (retriesRef.current < 20) {
        retriesRef.current += 1;
        const delay = Math.min(retriesRef.current * 1500, 10000);
        timerRef.current = setTimeout(connect, delay);
      }
    };

    ws.onerror = () => {};
  }, []);

  useEffect(() => {
    hydrateInitial();
    connect();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [connect, hydrateInitial]);

  return {
    wsState,
    liveData,
    streamData,
    activeVehicle,
    setActiveVehicle,
    diagnostics,
    setDiagnostics,
    simState,
    bridgeState,
    stats,
    aiState,
    setAiState,
    testState,
    setTestState,
    clearState,
    setClearState,
    reconnect: connect,
    refreshHistory: hydrateInitial
  };
}
