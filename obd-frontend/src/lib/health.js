// Score santé temps réel calculé côté client.
// Les seuils et pénalités reprennent evaluateVehicleChecks() du backend
// (obd-backend/server.js) pour que le score live et celui du rapport concordent.

export const MONITOR_KEYS = ['sys_mis', 'sys_cat', 'sys_o2', 'sys_egr', 'sys_evap', 'sys_air'];

export const MONITOR_LABELS = {
  sys_mis: 'Allumage',
  sys_cat: 'Catalyseur',
  sys_o2: 'Sonde O₂',
  sys_egr: 'EGR',
  sys_evap: 'EVAP',
  sys_air: 'Air secondaire'
};

// Diesel (allumage par compression) : les mêmes bits PID 01 désignent d'autres moniteurs
export const MONITOR_LABELS_DIESEL = {
  sys_mis: 'Allumage',
  sys_cat: 'Catalyseur / SCR',
  sys_o2: 'Capteur gaz échappement',
  sys_egr: 'EGR / VVT',
  sys_evap: 'Filtre à particules',
  sys_air: 'Suralimentation'
};

export function monitorLabels(d) {
  return d?.diesel ? MONITOR_LABELS_DIESEL : MONITOR_LABELS;
}

export function evaluateLiveHealth(d) {
  if (!d) return null;

  const checks = [];
  let score = 100;

  const dtcs = Array.isArray(d.dtc) ? d.dtc : [];
  const critical = dtcs.filter((x) => x.severity === 'critical');
  const warning = dtcs.filter((x) => x.severity !== 'critical');

  if (critical.length > 0) {
    const pen = Math.min(50, critical.length * 25);
    score -= pen;
    checks.push({
      system: 'Codes défauts',
      status: 'critical',
      value: `${critical.length} critique(s), ${warning.length} alerte(s)`,
      detail: critical.map((x) => x.code).join(', '),
      penalty: pen
    });
  } else if (warning.length > 0) {
    const pen = Math.min(30, warning.length * 10);
    score -= pen;
    checks.push({
      system: 'Codes défauts',
      status: 'warn',
      value: `${warning.length} alerte(s)`,
      detail: warning.map((x) => x.code).join(', '),
      penalty: pen
    });
  } else {
    checks.push({ system: 'Codes défauts', status: 'ok', value: 'Aucun', detail: 'Aucun DTC actif', penalty: 0 });
  }

  const volt = Number(d.volt || 0);
  if (volt > 0) {
    if (volt < 11.8 || volt > 15.2) {
      score -= 15;
      checks.push({
        system: 'Batterie / charge',
        status: 'critical',
        value: `${volt.toFixed(2)} V`,
        detail: volt < 11.8 ? 'Batterie déchargée ou alternateur défaillant' : 'Surtension du régulateur',
        penalty: 15
      });
    } else if (volt < 12.4) {
      score -= 8;
      checks.push({ system: 'Batterie / charge', status: 'warn', value: `${volt.toFixed(2)} V`, detail: 'Tension faible : tester la batterie', penalty: 8 });
    } else {
      checks.push({
        system: 'Batterie / charge',
        status: 'ok',
        value: `${volt.toFixed(2)} V`,
        detail: volt >= 13.4 ? 'Alternateur charge correctement' : 'Tension au repos correcte',
        penalty: 0
      });
    }
  }

  const temp = Number(d.temp || 0);
  if (temp > 0) {
    if (temp >= 105) {
      score -= 20;
      checks.push({ system: 'Refroidissement', status: 'critical', value: `${Math.round(temp)} °C`, detail: 'Surchauffe : ventilateur, pompe à eau, thermostat', penalty: 20 });
    } else if (temp >= 97) {
      score -= 8;
      checks.push({ system: 'Refroidissement', status: 'warn', value: `${Math.round(temp)} °C`, detail: 'Température élevée, surveiller le circuit', penalty: 8 });
    } else {
      checks.push({ system: 'Refroidissement', status: 'ok', value: `${Math.round(temp)} °C`, detail: 'Température normale', penalty: 0 });
    }
  }

  if (d.stft != null && d.ltft != null) {   // null = non lu : pas de verdict
    const total = Number(d.stft) + Number(d.ltft);
    const abs = Math.abs(total);
    const value = `${Number(d.stft).toFixed(1)}% / ${Number(d.ltft).toFixed(1)}%`;
    if (abs > 15) {
      score -= 12;
      checks.push({
        system: 'Mélange air/carburant',
        status: 'critical',
        value,
        detail: total > 0 ? 'Moteur pauvre : prise d’air ou pression carburant faible' : 'Moteur riche : injecteur fuyard ou MAF',
        penalty: 12
      });
    } else if (abs > 8) {
      score -= 5;
      checks.push({ system: 'Mélange air/carburant', status: 'warn', value, detail: 'Dérive modérée des corrections', penalty: 5 });
    } else {
      checks.push({ system: 'Mélange air/carburant', status: 'ok', value, detail: 'Corrections dans les tolérances (±8 %)', penalty: 0 });
    }
  }

  const incomplete = MONITOR_KEYS.filter((k) => d[k] === false);
  if (incomplete.length > 0) {
    const pen = Math.min(12, incomplete.length * 4);
    score -= pen;
    checks.push({
      system: 'Moniteurs OBD',
      status: 'warn',
      value: `${6 - incomplete.length}/6 prêts`,
      detail: `Incomplets : ${incomplete.map((k) => monitorLabels(d)[k]).join(', ')}`,
      penalty: pen
    });
  } else {
    checks.push({ system: 'Moniteurs OBD', status: 'ok', value: '6/6 prêts', detail: 'Prêt pour le contrôle technique', penalty: 0 });
  }

  score = Math.max(5, Math.min(100, Math.round(score)));
  const verdict =
    score >= 85
      ? { code: 'ok', label: 'Véhicule sain', summary: 'Aucune anomalie critique en cours.' }
      : score >= 60
      ? { code: 'warn', label: 'À surveiller', summary: 'Des alertes demandent une vérification.' }
      : { code: 'critical', label: 'Intervention requise', summary: 'Défaut critique ou anomalie moteur détecté.' };

  return { score, verdict, checks };
}

export function statusColor(status) {
  if (status === 'critical') return 'var(--red)';
  if (status === 'warn') return 'var(--orange)';
  return 'var(--green)';
}
