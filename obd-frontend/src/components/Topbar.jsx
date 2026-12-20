import React, { useEffect, useState } from 'react';
import { FileText, RefreshCw, Zap } from 'lucide-react';
import BrandLogo from './BrandLogo';

// Au-delà de ce délai sans nouvelle trame, la source est considérée hors ligne
const STALE_MS = 20000;

function sourceLabel(d, now) {
  if (!d) return { online: false, text: 'Hors ligne' };
  const age = now - (Date.parse(d.isoTime || '') || 0);
  if (age > STALE_MS) {
    const min = Math.max(1, Math.round(age / 60000));
    return { online: false, text: `Hors ligne · dernière donnée il y a ${min} min` };
  }
  if (d.source === 'simulator') return { online: true, text: d.conn_mode || 'Simulateur' };
  const link = d.conn_mode === 'UART' ? 'Câble' : d.conn_mode === 'Bluetooth' ? 'Bluetooth' : d.conn_mode || 'ESP32';
  return { online: true, text: `ESP32 · ${link} · ${d.obd_ready ? 'voiture connectée' : 'recherche voiture…'}` };
}

export default function Topbar({
  wsState,
  liveData,
  activeVehicle,
  onReconnect,
  onOpenActiveReport
}) {
  const vehicle = liveData?.make ? liveData : activeVehicle;
  const vehicleLabel = vehicle
    ? `${vehicle.make || '—'} ${vehicle.model || ''} ${vehicle.year || ''}`.trim()
    : '—';
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const { online, text: statusText } = sourceLabel(liveData, now);

  return (
    <header className="topbar">
      <div className="topbar-logo">
        <Zap size={20} /> INOVARIA OBD II
      </div>
      <div className="topbar-sep" />
      <div className="topbar-status">
        <div className={`topbar-dot ${online ? 'online' : ''}`} />
        <span>{statusText}</span>
      </div>
      <div className="topbar-sep" />
      <div className="topbar-status">
        <BrandLogo make={vehicle?.make} size={26} className="small" fallback={<span>🚗</span>} />
        <span>{vehicleLabel}</span>
      </div>
      <div className="topbar-right">
        <button className="topbar-btn" onClick={onOpenActiveReport}>
          <FileText size={15} /> Rapport Voiture
        </button>
        <span className="topbar-ws">
          WS: {wsState === 'connected' ? 'connecté ✓' : wsState === 'connecting' ? 'connexion…' : 'déconnecté'}
        </span>
        <button
          className={`topbar-btn ${wsState === 'connected' ? 'active' : ''}`}
          onClick={onReconnect}
        >
          <RefreshCw size={14} /> Reconnecter
        </button>
      </div>
    </header>
  );
}
