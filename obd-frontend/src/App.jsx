import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api';
import { buildPath, parseLocation } from './routes';
import { useObdSocket } from './hooks/useObdSocket';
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
import PidsSection from './components/PidsSection';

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

  const notify = useCallback((text, type = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 2800);
  }, []);

  // Alerte de seuil (page « Tous les PID ») qui commence : message sur toutes les pages
  const alertIdsRef = useRef(new Set());
  useEffect(() => {
    const list = liveData?.pid_alerts || [];
    const fresh = list.filter((a) => !alertIdsRef.current.has(a.id));
    alertIdsRef.current = new Set(list.map((a) => a.id));
    if (!fresh.length) return;
    const a = fresh[0];
    const n = (x) => Number(x).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    notify(`⚠ ${a.name} : ${n(a.value)} ${a.unit} (${a.kind === 'max' ? 'maxi' : 'mini'} ${n(a.limit)} ${a.unit})`, 'error');
  }, [liveData?.pid_alerts]);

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
      notify(`Commande ${action} envoyée ${json.relayedToBridge ? '(relayée ESP32)' : '(en file)'}`, 'ok');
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
              onOpenActiveReport={openActiveReport}
              onOpenCharts={() => navigateTo('charts')}
              onOpenPerformance={() => navigateTo('performance')}
              aiState={aiState}
              setAiState={setAiState}
              notify={notify}
            />
          )}

          {section === 'gauges' && <GaugesSection liveData={liveData} />}

          {section === 'performance' && <PerformanceSection liveData={liveData} streamData={streamData} notify={notify} />}

          {section === 'pids' && <PidsSection liveData={liveData} notify={notify} />}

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

      <Toast toast={toast} />
      <AdminTokenDialog />
    </div>
  );
}
