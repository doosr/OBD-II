import { useEffect, useState } from 'react';

// Clients de l'atelier : nom du titulaire de la carte grise et immatriculation, reliés au VIN.
// Données personnelles : gardées seulement dans le navigateur de cet appareil (localStorage),
// jamais envoyées au serveur, à Warsha ni à l'IA. L'application sur Render est publique, et
// son fichier de données repart à zéro à chaque redémarrage du service gratuit.

const KEY = 'obd_clients_v1';
const EVENT = 'obd-clients-changed';
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function normalizePlate(plate) {
  return String(plate || '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 20);
}

export function normalizeName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

// Client de la voiture qui a ce VIN, ou null
export function getClient(clients, vin) {
  const k = String(vin || '').toUpperCase();
  return (VIN_RE.test(k) && clients[k]) || null;
}

// Enregistre (ou efface, si les deux champs sont vides) le client d'un VIN.
// false = VIN invalide, ou stockage du navigateur indisponible (navigation privée…)
export function saveClient(vin, { name, plate }) {
  const k = String(vin || '').toUpperCase();
  if (!VIN_RE.test(k)) return false;
  const all = readAll();
  const n = normalizeName(name);
  const p = normalizePlate(plate);
  if (n || p) all[k] = { name: n, plate: p, updated_at: new Date().toISOString() };
  else delete all[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(EVENT));
  return true;
}

// Tous les clients de cet appareil, mis à jour à chaque enregistrement (ici ou dans un autre onglet)
export function useClients() {
  const [clients, setClients] = useState(readAll);
  useEffect(() => {
    const refresh = () => setClients(readAll());
    window.addEventListener(EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  return clients;
}
