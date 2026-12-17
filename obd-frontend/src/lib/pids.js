// Catalogue des PID affichables dans les graphiques et l'export CSV.
export const PIDS = [
  { key: 'rpm', label: 'Régime', unit: 'tr/min', decimals: 0, color: '#00e5ff' },
  { key: 'speed', label: 'Vitesse', unit: 'km/h', decimals: 0, color: '#8c5cff' },
  { key: 'temp', label: 'Temp. liquide', unit: '°C', decimals: 0, color: '#ff9100', warn: 97, crit: 105 },
  { key: 'oil_temp', label: 'Temp. huile', unit: '°C', decimals: 0, color: '#ffb74d', warn: 120, crit: 140 },
  { key: 'volt', label: 'Batterie', unit: 'V', decimals: 2, color: '#00e676', warnLow: 12.4, critLow: 11.8 },
  { key: 'load', label: 'Charge moteur', unit: '%', decimals: 0, color: '#b388ff' },
  { key: 'map', label: 'Pression admission', unit: 'kPa', decimals: 0, color: '#4dd0e1' },
  { key: 'tps', label: 'Papillon', unit: '%', decimals: 0, color: '#ce93d8' },
  { key: 'maf', label: 'Débit air MAF', unit: 'g/s', decimals: 1, color: '#80deea' },
  { key: 'o2', label: 'Sonde O₂ B1S1', unit: 'V', decimals: 3, color: '#ffd600' },
  { key: 'stft', label: 'STFT B1', unit: '%', decimals: 1, color: '#69f0ae' },
  { key: 'ltft', label: 'LTFT B1', unit: '%', decimals: 1, color: '#b9f6ca' },
  { key: 'frp', label: 'Pression rail', unit: 'bar', decimals: 0, color: '#ff6e40' },
  { key: 'ign', label: 'Avance allumage', unit: '°', decimals: 0, color: '#ea80fc' },
  { key: 'fuel_level', label: 'Niveau carburant', unit: '%', decimals: 0, color: '#18ffff' },
  { key: 'amb_temp', label: 'Temp. ambiante', unit: '°C', decimals: 0, color: '#90a4ae' },
  // Calculé par le boîtier d'après la vitesse (> 0 = ralentit) ; freinage brusque dès 3,5 m/s²
  { key: 'decel', label: 'Ralentissement', unit: 'm/s²', decimals: 1, color: '#ff5252', warn: 3.5 }
];

export const PID_KEYS = PIDS.map((p) => p.key);
export const PID_BY_KEY = Object.fromEntries(PIDS.map((p) => [p.key, p]));

// Valeur capteur présente ? null = non lue par le boîtier (jamais affichée comme 0)
export function hasNum(value) {
  return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));
}

// Nombre formaté, ou « — » si la valeur n'a pas été lue
export function fmtNum(value, decimals = 0) {
  return hasNum(value) ? Number(value).toFixed(decimals) : '—';
}

// Kilométrage lu dans la voiture (km entiers, comme le compteur) : « 123 456 », ou « — »
export function fmtKm(value) {
  return hasNum(value) ? Math.floor(Number(value)).toLocaleString('fr-FR') : '—';
}

export function formatPid(key, value) {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return '—';
  const def = PID_BY_KEY[key];
  return Number(value).toFixed(def ? def.decimals : 1);
}
