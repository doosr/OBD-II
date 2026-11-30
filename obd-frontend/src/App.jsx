import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './api';
import { useObdSocket } from './hooks/useObdSocket';
import Topbar from './components/Topbar';
import Sidebar from './components/Sidebar';
import Toast from './components/Toast';
import DashboardSection from './components/DashboardSection';
import GaugesSection from './components/GaugesSection';
import DtcSection from './components/DtcSection';
import SystemsSection from './components/SystemsSection';
import HistorySection from './components/HistorySection';
import ReportsSection from './components/ReportsSection';
import VehicleSection from './components/VehicleSection';
import VinSection from './components/VinSection';
import CatalogueSection from './components/CatalogueSection';
import ControlsSection from './components/ControlsSection';

export default function App() {
  const [section, setSection] = useState('dashboard');
  const [brands, setBrands] = useState([]);
  const [lastVinData, setLastVinData] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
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
    reconnect,
    refreshHistory
  } = useObdSocket();

  const notify = useCallback((text, type = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 2800);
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
    } catch (e) {
      notify(e.message || 'Erreur envoi commande', 'error');
    }
  }

  async function handleCaptureSnapshot() {
    const note = window.prompt('Notes technicien pour ce bilan (optionnel) :', 'Contrôle atelier complet');
    if (note === null) return;
    try {
      await apiFetch('/api/obd/diagnostics', {
        method: 'POST',
        body: JSON.stringify({ notes: note || 'Bilan atelier manuel' })
      });
      notify('Bilan véhicule enregistré ✓', 'ok');
      refreshHistory();
    } catch (e) {
      notify(e.message || 'Erreur enregistrement', 'error');
    }
  }

  function openReport(params) {
    setReportTarget({ ...params, _ts: Date.now() });
    setSection('reports');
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
        onCaptureSnapshot={handleCaptureSnapshot}
      />

      <div className="app-container">
        <Sidebar activeSection={section} onSelect={setSection} dtcCount={dtcCount} />

        <main className="main-content">
          {section === 'dashboard' && (
            <DashboardSection
              liveData={liveData}
              streamData={streamData}
              onOpenActiveReport={openActiveReport}
            />
          )}

          {section === 'gauges' && <GaugesSection liveData={liveData} />}

          {section === 'dtc' && (
            <DtcSection
              liveData={liveData}
              activeVehicle={activeVehicle}
              onSendCommand={handleSendCommand}
              onCaptureSnapshot={handleCaptureSnapshot}
            />
          )}

          {section === 'systems' && <SystemsSection liveData={liveData} />}

          {section === 'history' && (
            <HistorySection
              diagnostics={diagnostics}
              onRefresh={refreshHistory}
              onCaptureSnapshot={handleCaptureSnapshot}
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
              notify={notify}
            />
          )}

          {section === 'vehicle' && (
            <VehicleSection
              brands={brands}
              activeVehicle={activeVehicle}
              onVehicleSaved={(v) => setActiveVehicle(v)}
              onOpenReport={openReport}
              notify={notify}
            />
          )}

          {section === 'vin' && (
            <VinSection
              activeVehicle={activeVehicle}
              liveData={liveData}
              lastVinData={lastVinData}
              setLastVinData={setLastVinData}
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
                setSection('vehicle');
              }}
            />
          )}

          {section === 'controls' && (
            <ControlsSection
              simState={simState}
              bridgeState={bridgeState}
              stats={stats}
              onSendCommand={handleSendCommand}
              notify={notify}
            />
          )}
        </main>
      </div>

      <Toast toast={toast} />
    </div>
  );
}
