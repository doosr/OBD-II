import React, { useEffect, useState } from 'react';
import { Bluetooth, Cable, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';

const MODES = [
  { id: 'uart', label: 'Câble', sub: 'Carte SparkFun OBD-II UART', Icon: Cable },
  { id: 'bt', label: 'Bluetooth', sub: 'Dongle ELM327', Icon: Bluetooth },
  { id: 'auto', label: 'Auto', sub: 'Bluetooth, sinon câble', Icon: RefreshCw }
];

const NAMES = { uart: 'câble', bt: 'Bluetooth', auto: 'auto' };

// Choix de la liaison ESP32 ↔ voiture. La commande passe par le backend,
// l'ESP32 la reçoit à son prochain envoi (≈ 2 s), la mémorise et se reconnecte.
export default function ConnectionModeCard({ liveData, notify }) {
  const [pending, setPending] = useState(null);
  const [sending, setSending] = useState(false);

  const fromEsp = Boolean(liveData && liveData.source !== 'simulator' && liveData.obd_mode);
  const current = fromEsp ? liveData.obd_mode : null;

  // La demande est terminée quand l'ESP32 annonce le nouveau mode (ou après 90 s)
  useEffect(() => {
    if (!pending) return undefined;
    if (current === pending.mode) {
      setPending(null);
      return undefined;
    }
    const left = 90000 - (Date.now() - pending.at);
    const t = setTimeout(() => setPending(null), Math.max(0, left));
    return () => clearTimeout(t);
  }, [pending, current]);

  async function choose(mode) {
    if (sending || mode === current) return;
    setSending(true);
    try {
      await apiFetch('/api/obd/commands', {
        method: 'POST',
        body: JSON.stringify({ action: 'SET_CONN_MODE', payload: { mode } })
      });
      setPending({ mode, at: Date.now() });
      notify(`Demande envoyée : connexion ${NAMES[mode]} (reconnexion 10 à 40 s)`, 'ok');
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setSending(false);
    }
  }

  const selected = pending?.mode || current;

  let status;
  if (!liveData) {
    status = 'Aucune donnée reçue du serveur.';
  } else if (!fromEsp) {
    status =
      liveData.source === 'simulator'
        ? 'Données du simulateur : l’ESP32 n’envoie rien au serveur pour l’instant. Allumez-le et vérifiez son Wi-Fi avant de changer de mode.'
        : 'Le boîtier connecté n’indique pas son mode (ancien firmware).';
  } else if (pending) {
    status = `Changement vers ${NAMES[pending.mode]} en cours… l’ESP32 se reconnecte à la voiture.`;
  } else {
    status = `Liaison actuelle : ${liveData.conn_mode || '—'} · ${liveData.obd_ready ? 'voiture connectée' : 'recherche de la voiture…'}`;
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🔌 Connexion à la voiture</div>
        {fromEsp && (
          <span className={`card-badge ${liveData.obd_ready ? 'ok' : 'warn'}`}>
            {liveData.obd_ready ? 'Voiture connectée' : 'Non connectée'}
          </span>
        )}
      </div>

      <div className="conn-options" role="radiogroup" aria-label="Mode de connexion">
        {MODES.map(({ id, label, sub, Icon }) => (
          <button
            key={id}
            role="radio"
            aria-checked={selected === id}
            className={`conn-option ${selected === id ? 'active' : ''}`}
            onClick={() => choose(id)}
            disabled={sending}
          >
            <Icon size={20} />
            <span className="conn-option-label">{label}</span>
            <span className="conn-option-sub">{sub}</span>
            {pending?.mode === id && <span className="conn-option-sub">en cours…</span>}
          </button>
        ))}
      </div>

      <div style={{ fontSize: '0.78rem', color: 'var(--text2)', marginTop: 12 }}>{status}</div>
      {fromEsp && !pending && (liveData.bt_error || (!liveData.obd_ready && liveData.obd_hint)) && (
        <div className="conn-warning">⚠️ {liveData.bt_error || liveData.obd_hint}</div>
      )}
      {fromEsp && liveData.ip && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
          Page locale de l’ESP32 (même réseau Wi-Fi) : <span className="mono">http://{liveData.ip}</span>
        </div>
      )}
      <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 6 }}>
        Le choix est mémorisé dans l’ESP32 et conservé après redémarrage. Bluetooth : éteignez le Bluetooth du
        téléphone, qui bloque souvent le dongle.
      </div>
    </div>
  );
}
