import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api';
import { buildPath, parseLocation } from './routes';
import { useObdSocket } from './hooks/useObdSocket';
import { useEcoVoice } from './hooks/useEcoVoice';
import { useRoadGuide } from './hooks/useRoadGuide';
import { usePhoneGpsSender } from './lib/phoneGps';
import { useServerWeather } from './lib/weather';
import { useServerRoad } from './lib/roadInfo';
import Topbar from './components/Topbar';
import Sidebar from './components/Sidebar';
import Toast from './components/Toast';
import AdminTokenDialog from './components/AdminTokenDialog';
import DashboardSection from './components/DashboardSection';
import GaugesSection from './components/GaugesSection';
import ChartsSection from './components/ChartsSection';
import DtcSection from './components/DtcSection';
import SystemsSection from './components/SystemsSection';
import HistorySection from './components/HistorySection';
import ReportsSection from './components/ReportsSection';
import VehicleSection from './components/VehicleSection';
import VinSection from './components/VinSection';
import CatalogueSection from './components/CatalogueSection';
import ControlsSection from './components/ControlsSection';
import TestBanner from './components/TestBanner';
import PerformanceSection from './components/PerformanceSection';
import TwinSection from './components/TwinSection';
import RoadBadge from './components/RoadBadge';

// Carte (Leaflet) chargée seulement à l'ouverture de la page
const MapSection = lazy(() => import('./components/MapSection'));

export default function App() {
  const initialRoute = parseLocation();
  const [section, setSection] = useState(initialRoute.section);
  const [brands, setBrands] = useState([]);
  const [lastVinData, setLastVinData] = useState(null);
  const [urlVinCode, setUrlVinCode] = useState(initialRoute.vinCode);
  const [reportTarget, setReportTarget] = useState(initialRoute.reportParams);
  const [toast, setToast] = useState(null);

  const {
    wsState,
    liveData,
    streamData,
    activeVehicle,
    setActiveVehicle,
    diagnostics,
    simState,
    bridgeState,
    stats,
    aiState,
    setAiState,
    testState,
    clearState,
    reconnect,
    refreshHistory
  } = useObdSocket();

  // Guidage vocal du mode économique (rapport engagé / rapport à prendre), sur toutes les pages
  useEcoVoice(liveData);
  // GPS du téléphone (envoi au serveur) et guidage route : limitation, dépassement, dangers devant
  usePhoneGpsSender();
  useRoadGuide(liveData);
  // Météo à la position de la voiture, aussi sur les écrans qui n'envoient pas de position (PC)
  useServerWeather();
  // Limitation et panneaux du téléphone dans la voiture, pour le jumeau et le badge des autres écrans
  useServerRoad();

  const notify = useCallback((text, type = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 2800);
  }, []);

  // Nouveau test (autre voiture) : la voiture précédente vient d'être enregistrée dans l'historique
  const testIdRef = useRef(null);
  useEffect(() => {
    if (!testState?.id) return;
    const prev = testIdRef.current;
    testIdRef.current = testState.id;
    if (!prev || prev === testState.id) return;
    const car = [testState.make, testState.model].filter(Boolean).join(' ') || 'nouvelle voiture';
    notify(
      testState._saved
        ? `Voiture précédente enregistrée dans l’historique · nouveau test pour ${car}`
        : `Nouveau test pour ${car}`,
      'ok'
    );
  }, [testState?.id]);

  const navigateTo = useCallback((nextSection, queryParams = null, replace = false) => {
    const targetUrl = buildPath(nextSection, queryParams);
    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl !== targetUrl) {
      if (replace) window.history.replaceState({}, '', targetUrl);
      else window.history.pushState({}, '', targetUrl);
    }
    setSection(nextSection);
  }, []);

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/dashboard');
    }
    const onPopState = () => {
      const parsed = parseLocation();
      setSection(parsed.section);
      if (parsed.vinCode) setUrlVinCode(parsed.vinCode);
      if (parsed.reportParams) setReportTarget({ ...parsed.reportParams, _ts: Date.now() });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    apiFetch('/api/vehicles/brands?full=1')
      .then((res) => setBrands(res.data || []))
      .catch(() => {});
  }, []);

  async function handleSendCommand(action) {
    try {
      const json = await apiFetch('/api/obd/commands', {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      notify(`Commande ${action} envoyée ${json.relayedToBridge ? '(relayée au Diaginov)' : '(en file)'}`, 'ok');
      return true;
    } catch (e) {
      notify(e.message || 'Erreur envoi commande', 'error');
      return false;
    }
  }

  function openReport(params) {
    const cleanParams = {};
    ['vin', 'make', 'model', 'year', 'engine', 'fuel'].forEach((k) => {
      if (params?.[k]) cleanParams[k] = params[k];
    });
    setReportTarget({ ...cleanParams, _ts: Date.now() });
    navigateTo('reports', cleanParams);
  }

  function openActiveReport() {
    const v = activeVehicle || liveData || {};
    openReport({
      vin: v.vin,
      make: v.make,
      model: v.model,
      year: v.year,
      engine: v.engine,
      fuel: v.fuel
    });
  }

  const dtcCount = (liveData?.dtc || []).length;

  return (
    <div>
      <Topbar
        wsState={wsState}
        liveData={liveData}
        activeVehicle={activeVehicle}
        onReconnect={reconnect}
        onOpenActiveReport={openActiveReport}
      />

      <div className="app-container">
        <Sidebar activeSection={section} onSelect={(id) => navigateTo(id)} dtcCount={dtcCount} />

        <main className="main-content">
          {['dashboard', 'dtc', 'systems', 'vehicle'].includes(section) && (
            <TestBanner testState={testState} notify={notify} />
          )}

          {section === 'dashboard' && (
            <DashboardSection
              liveData={liveData}
              streamData={streamData}
              activeVehicle={activeVehicle}
              onOpenActiveReport={openActiveReport}
              onOpenCharts={() => navigateTo('charts')}
              onOpenPerformance={() => navigateTo('performance')}
              onOpenTwin={() => navigateTo('twin')}
              aiState={aiState}
              setAiState={setAiState}
              notify={notify}
            />
          )}

          {section === 'gauges' && <GaugesSection liveData={liveData} />}

          {section === 'performance' && <PerformanceSection liveData={liveData} streamData={streamData} notify={notify} />}

          {section === 'twin' && (
            <TwinSection
              liveData={liveData}
              streamData={streamData}
              activeVehicle={activeVehicle}
              onOpenDtc={() => navigateTo('dtc')}
              onOpenMap={() => navigateTo('map')}
            />
          )}

          {section === 'map' && (
            <Suspense fallback={<div className="card">Chargement de la carte…</div>}>
              <MapSection notify={notify} liveData={liveData} />
            </Suspense>
          )}

          {section === 'charts' && (
            <ChartsSection streamData={streamData} activeVehicle={activeVehicle} notify={notify} />
          )}

          {section === 'dtc' && (
            <DtcSection
              liveData={liveData}
              activeVehicle={activeVehicle}
              onSendCommand={handleSendCommand}
              onOpenActiveReport={openActiveReport}
              clearState={clearState}
              notify={notify}
            />
          )}

          {section === 'systems' && (
            <SystemsSection
              liveData={liveData}
              activeVehicle={activeVehicle}
              onSendCommand={handleSendCommand}
              clearState={clearState}
              notify={notify}
            />
          )}

          {section === 'history' && (
            <HistorySection
              diagnostics={diagnostics}
              onRefresh={refreshHistory}
              onOpenReportForEntry={(d) =>
                openReport({ vin: d.vin, make: d.make, model: d.model, year: d.year, engine: d.engine })
              }
              notify={notify}
            />
          )}

          {section === 'reports' && (
            <ReportsSection
              reportTarget={reportTarget}
              activeVin={activeVehicle?.vin || ''}
              lastVinData={lastVinData}
              onReportSelected={(params) => navigateTo('reports', params, true)}
              notify={notify}
            />
          )}

          {section === 'vehicle' && (
            <VehicleSection
              brands={brands}
              activeVehicle={activeVehicle}
              liveData={liveData}
              onVehicleSaved={(v) => setActiveVehicle(v)}
              onOpenReport={openReport}
              notify={notify}
            />
          )}

          {section === 'vin' && (
            <VinSection
              initialVin={urlVinCode}
              activeVehicle={activeVehicle}
              liveData={liveData}
              lastVinData={lastVinData}
              setLastVinData={setLastVinData}
              onVinUrlChange={(code) => navigateTo('vin', code ? { code } : null, true)}
              onVehicleApplied={(v) => setActiveVehicle(v)}
              onOpenReport={openReport}
              notify={notify}
            />
          )}

          {section === 'catalogue' && (
            <CatalogueSection
              brands={brands}
              onSelectBrand={(name) => {
                setActiveVehicle((prev) => ({ ...(prev || {}), make: name }));
                navigateTo('vehicle');
              }}
            />
          )}

          {section === 'controls' && (
            <ControlsSection
              liveData={liveData}
              simState={simState}
              bridgeState={bridgeState}
              stats={stats}
              dtcCount={dtcCount}
              onSendCommand={handleSendCommand}
              notify={notify}
            />
          )}
        </main>
      </div>

      {section !== 'map' && section !== 'twin' && <RoadBadge liveData={liveData} />}
      <Toast toast={toast} />
      <AdminTokenDialog />
    </div>
  );
}
