import { engagedGear, leverPos } from './gearShifts';

// Réglages du jumeau 3D pour la voiture du moment, et texte du rapport engagé.

export const gearName = (g) => (g === 1 ? '1re' : `${g}e`);

const STATE_TEXT = {
  neutral: ['N', 'Point mort ou embrayage enfoncé'],
  slipping: ['—', 'Changement de rapport / embrayage'],
  stopped: ['—', 'À l’arrêt'],
  learning: ['?', 'Apprentissage de la boîte en cours (page Moteur & Boîte)'],
  single: ['D', 'Électrique : un seul rapport'],
  cvt: ['CVT', 'Boîte à variation continue'],
  unknown: ['—', 'Régime ou vitesse non lus']
};

// { big, label, gear, lever } : « 3e » / « D · 3e » / « N »…
export function gearDisplay(liveData) {
  if (!liveData) return { big: '—', label: 'En attente du boîtier', gear: null, lever: null };
  const gear = engagedGear(liveData);
  const lever = leverPos(liveData);
  const state = liveData.drive?.gear_state || 'unknown';
  if (gear) {
    return { big: lever && lever !== 'M' ? `${lever} · ${gearName(gear)}` : gearName(gear), label: lever === 'M' ? 'Mode manuel (M) · rapport engagé' : 'Rapport engagé', gear, lever };
  }
  const [big, label] = STATE_TEXT[state] || STATE_TEXT.unknown;
  return { big: lever || big, label: lever ? `Levier en ${lever} · ${label.toLowerCase()}` : label, gear: null, lever };
}

// Forme du moteur et pièces à montrer : cylindres (au moins le plus grand numéro en défaut),
// deux bancs (V, ou code banc 2), filtre à particules (diesel), batterie haute tension (hybride)
export function twinSetup(liveData, activeVehicle, faults = {}) {
  const ids = Object.keys(faults);
  const faultCyl = ids.reduce((m, id) => Math.max(m, Number((/^cyl(\d+)$/.exec(id) || [])[1] || 0)), 0);
  const vehCyl = Number(liveData?.cyl || activeVehicle?.cyl) || 4;
  const cyl = Math.min(12, Math.max(2, vehCyl, faultCyl));
  const engineText = `${liveData?.engine || ''} ${activeVehicle?.engine || ''}`;
  const banks = cyl >= 8 || /\bv ?(6|8|10|12)\b/i.test(engineText) || ids.some((id) => /^(o2_2\d|cat2)$/.test(id)) ? 2 : 1;
  const fuel = String(liveData?.fuel || activeVehicle?.fuel || '');
  const gearbox = liveData?.gearbox || activeVehicle?.gearbox || 'manual';
  return {
    cyl,
    banks,
    autoBox: gearbox === 'auto' || gearbox === 'cvt',
    showDpf: Boolean(liveData?.diesel) || /diesel|gazole|gasoil/i.test(fuel) || ids.includes('dpf'),
    showHv: /hybr|electr|élec|phev|\bhev\b|\bev\b/i.test(fuel) || ids.includes('hv'),
    gearsTotal: Number(liveData?.drive?.gears_total) || Number(activeVehicle?.gears) || 5
  };
}

// Valeurs lues passées au dessin 3D
export function twinLive(liveData, gd) {
  return {
    rpm: liveData?.rpm,
    speed: liveData?.speed,
    temp: liveData?.temp,
    volt: liveData?.volt,
    gear: gd.gear,
    gearState: liveData?.drive?.gear_state || '',
    lever: gd.lever,
    gearsTotal: Number(liveData?.drive?.gears_total) || 0,
    gearText: liveData ? gd.big : '',
    // Écran du combiné dans la voiture 3D : « 3 », « N », « D »…
    gearShort: gd.gear ? String(gd.gear) : (gd.lever || (gd.big.length <= 3 ? gd.big : '—'))
  };
}

// Données reçues il y a moins de 15 s : « En direct »
export function liveStatus(liveData) {
  const ts = Number(liveData?.ts) || Date.parse(liveData?.isoTime || '') || 0;
  if (!ts) return { live: false, label: 'En attente du boîtier' };
  const age = Date.now() - ts;
  if (age < 15000) return { live: true, label: 'En direct' };
  return { live: false, label: `Hors ligne · dernière donnée à ${new Date(ts).toLocaleTimeString('fr-FR')}` };
}

// Systèmes de la voiture : pièces du jumeau regroupées, pièce visée au clic
export const SYSTEMS = [
  { id: 'engine', label: 'Moteur & carburant', focus: 'engine', match: (p) => /^(engine|intake|fuel|ecu|egr|tank|cyl\d+)$/.test(p) },
  { id: 'exhaust', label: 'Échappement & dépollution', focus: 'cat1', match: (p) => /^(exhaust|cat\d|o2_\d\d|dpf)$/.test(p) },
  { id: 'cooling', label: 'Refroidissement', focus: 'cooling', match: (p) => p === 'cooling' },
  { id: 'gearbox', label: 'Transmission', focus: 'gearbox', match: (p) => p === 'gearbox' || p === 'pedals' },
  { id: 'brakes', label: 'Freinage / ABS', focus: 'abs', match: (p) => p === 'abs' || p.startsWith('wheel_') },
  { id: 'safety', label: 'Airbags', focus: 'srs', match: (p) => p === 'srs' || p.startsWith('airbag_') },
  { id: 'electric', label: 'Électrique', focus: 'battery', match: (p) => /^(battery|alternator|hv)$/.test(p) },
  { id: 'body', label: 'Carrosserie & confort', focus: 'bcm', match: (p) => /^(bcm|dash|lights_front|lights_rear|adas|parking|steering)$/.test(p) },
  { id: 'network', label: 'Réseau CAN', focus: 'can', match: (p) => p === 'can' }
];

// État de chaque système : nombre de codes, gravité, pièce à viser (la première en défaut)
export function systemStatus(faults = {}) {
  return SYSTEMS.map((s) => {
    const hit = Object.values(faults).filter((f) => s.match(f.part));
    const count = hit.reduce((n, f) => n + f.codes.length, 0);
    const level = hit.some((f) => f.level === 'critical') ? 'critical' : count ? 'warning' : 'ok';
    const worst = hit.find((f) => f.level === 'critical') || hit[0];
    return { ...s, count, level, target: worst ? worst.part : s.focus };
  });
}

// Signature des codes de la trame : recalcul des pièces seulement si les codes changent
export function faultSignature(liveData) {
  return JSON.stringify([
    (liveData?.dtc || []).map((d) => `${d.code}|${d.ecu || ''}|${d.status || ''}|${d.severity || ''}`),
    (liveData?.modules || []).map((m) => `${m.id}:${(m.dtcs || []).map((d) => `${d.code}${d.status}`).join(',')}`)
  ]);
}
