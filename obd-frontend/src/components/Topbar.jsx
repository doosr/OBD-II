import React from 'react';
import { Camera, FileText, RefreshCw, Zap } from 'lucide-react';

export default function Topbar({
  wsState,
  liveData,
  activeVehicle,
  onReconnect,
  onOpenActiveReport,
  onCaptureSnapshot
}) {
  const vehicle = liveData?.make ? liveData : activeVehicle;
  const vehicleLabel = vehicle
    ? `${vehicle.make || '—'} ${vehicle.model || ''} ${vehicle.year || ''}`.trim()
    : '—';
  const online = Boolean(liveData);

  return (
    <header className="topbar">
      <div className="topbar-logo">
        <Zap size={20} /> INOVARIA OBD II
      </div>
      <div className="topbar-sep" />
      <div className="topbar-status">
        <div className={`topbar-dot ${online ? 'online' : ''}`} />
        <span>{online ? (liveData.conn_mode || 'Connecté') : 'Hors ligne'}</span>
      </div>
      <div className="topbar-sep" />
      <div className="topbar-status">
        <span>🚗</span>
        <span>{vehicleLabel}</span>
      </div>
      <div className="topbar-right">
        <button className="topbar-btn" onClick={onOpenActiveReport}>
          <FileText size={15} /> Rapport Voiture
        </button>
        <button className="topbar-btn" onClick={onCaptureSnapshot}>
          <Camera size={15} /> Capturer Bilan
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
