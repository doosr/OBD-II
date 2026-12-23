import React from 'react';
import { Cable } from 'lucide-react';

// Liaison boîtier Diaginov ↔ voiture : câble seul (carte SparkFun OBD-II UART).
// Le boîtier ne garde rien : il envoie tout au serveur, qui lui renvoie ses réglages.
export default function ConnectionStatusCard({ liveData }) {
  const fromEsp = Boolean(liveData && liveData.source !== 'simulator');

  let status;
  if (!liveData) {
    status = 'Aucune donnée reçue du serveur.';
  } else if (!fromEsp) {
    status = 'Données du simulateur : le boîtier Diaginov n’envoie rien au serveur pour l’instant. Allumez-le et vérifiez son Wi-Fi.';
  } else {
    status = liveData.obd_ready ? 'Voiture connectée par le câble.' : 'Recherche de la voiture… (mettez le contact)';
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Cable size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          Connexion à la voiture : câble
        </div>
        {fromEsp && (
          <span className={`card-badge ${liveData.obd_ready ? 'ok' : 'warn'}`}>
            {liveData.obd_ready ? 'Voiture connectée' : 'Non connectée'}
          </span>
        )}
      </div>

      <div style={{ fontSize: '0.78rem', color: 'var(--text2)' }}>{status}</div>
      {fromEsp && liveData.obd_ready && liveData.proto && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
          Protocole : <span className="mono">{liveData.proto}</span>
          {liveData.elm ? <> · Interface : <span className="mono">{liveData.elm}</span></> : null}
        </div>
      )}
      {fromEsp && !liveData.obd_ready && liveData.obd_hint && (
        <div className="conn-warning">⚠️ {liveData.obd_hint}</div>
      )}
      {fromEsp && liveData.ip && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
          Page locale du boîtier Diaginov (même réseau Wi-Fi) : <span className="mono">http://{liveData.ip}</span>
        </div>
      )}
      <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
        Rien n’est enregistré dans le boîtier : l’historique, les réglages du véhicule et des pédales sont gardés sur
        le serveur et renvoyés au boîtier quand il se connecte.
      </div>
    </div>
  );
}
