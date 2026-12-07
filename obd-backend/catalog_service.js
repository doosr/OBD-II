const fs = require('fs');
const path = require('path');
const vm = require('vm');

function resolveDataFile(filename) {
  const candidates = [
    path.join(__dirname, 'public', filename),
    path.join(__dirname, 'data', filename),
    path.join(__dirname, '..', filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function loadCatalogContext() {
  const sandbox = {
    window: {},
    globalThis: {},
    console
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const vehFile = resolveDataFile('vehicles_db.js');
  if (vehFile) {
    const code = fs.readFileSync(vehFile, 'utf8');
    vm.runInNewContext(code, sandbox, { filename: vehFile });
  }

  const dtcFile = resolveDataFile('dtc_db.js');
  if (dtcFile) {
    const code = fs.readFileSync(dtcFile, 'utf8');
    vm.runInNewContext(code, sandbox, { filename: dtcFile });
  }

  return sandbox;
}

const ctx = loadCatalogContext();

const SPECIFIC_DTC = {
  'HAVAL_P0335': { desc: 'Capteur PMH vilebrequin — Signal absent [Haval 1.5T/2.0T/2.4L]', severity: 'critical', system: 'Allumage & Démarrage GWM', causes: ['Connecteur 2 broches PMH corrodé', 'Limaille fer sur pôle magnétique', 'Capteur HS à chaud'], symptoms: ['Démarreur tourne sans démarrage', 'Coupure brutale à chaud'], solutions: ['Nettoyer pôle magnétique', 'Mesurer résistance (500-1200 Ohms)', 'Remplacer capteur PMH'] },
  'HAVAL_P0087': { desc: 'Pression rail carburant insuffisante — Pompe HP ou injecteurs [GDI Turbo]', severity: 'critical', system: 'Injection Directe Turbo GDI', causes: ['Filtre carburant colmaté', 'Pompe HP GDI usée', 'Régulateur pression rampe HS'], symptoms: ['Ratés sous forte charge', 'Mode dégradé'], solutions: ['Remplacer filtre carburant', 'Mesurer pression rail (50-200 bars HP)'] },
  'HAVAL_P0D00': { desc: 'Batterie haute tension HV — Anomalie charge ou isolation [PHEV/HEV]', severity: 'critical', system: 'Système Hybride DHT / Batterie HV', causes: ['Fuite isolation 400V', 'Module BMS alerte thermique', 'Contacteur principal HV défaillant'], symptoms: ['Voyant READY éteint', 'Mode EV indisponible'], solutions: ['Diagnostic BMS/BMU Haval obligatoire (risque HT 400V)'] },
  'PSA_P0087': { desc: 'Pression rail Common Rail insuffisante [PSA HDi]', severity: 'critical', system: 'Injection Diesel Bosch', causes: ['Régulateur HP pompe CP1/CP3 grippé', 'Filtre gasoil colmaté', 'Retour injecteur excessif'], symptoms: ['Coupure moteur en côte', 'Mode dégradé 2500 tr/min'], solutions: ['Remplacer filtre gasoil + contrôle limaille', 'Test retours injecteurs'] },
  'RENAULT_P0335': { desc: 'Capteur PMH vilebrequin — Signal absent [DF017 Renault]', severity: 'critical', system: 'Allumage & Démarrage Renault', causes: ['Faux contact connecteur bleu PMH', 'Limaille embrayage sur aimant'], symptoms: ['Démarreur tourne sans démarrer'], solutions: ['Nettoyer aimant PMH', 'Souder faisceau réparateur 8200772182'] },
  'OPEL_P0171': { desc: 'Mélange trop pauvre banc 1 [Opel Twinport Z14XEP]', severity: 'warning', system: 'Admission Twinport', causes: ['Membrane PCV couvre-culasse fissurée', 'Volets Twinport déboîtés'], symptoms: ['Sifflement bouchon huile', 'Ralenti instable'], solutions: ['Test succion bouchon huile', 'Remplacer couvre-culasse / nettoyer MAF'] }
};

const GENERIC_DTC = {
  'P0128': { desc: 'Température liquide de refroidissement inférieure au seuil thermostat', severity: 'warning', system: 'Refroidissement', causes: ['Thermostat bloqué ouvert', 'Sonde ECT défaillante'], symptoms: ['Montée en température très lente', 'Surconsommation'], solutions: ['Remplacer calorstat/thermostat', 'Purger circuit LDR'] },
  'P0171': { desc: 'Mélange air/carburant trop pauvre (Banc 1)', severity: 'warning', system: 'Injection & Admission', causes: ['Prise d\'air durite admission', 'Débitmètre MAF encrassé', 'Pression carburant faible'], symptoms: ['À-coups accélération', 'Ralenti instable'], solutions: ['Contrôler étanchéité admission', 'Nettoyer MAF'] },
  'P0300': { desc: 'Ratés d\'allumage aléatoires / multiples cylindres', severity: 'critical', system: 'Allumage & Combustion', causes: ['Bougies usées', 'Bobine(s) défaillantes', 'Injecteur colmaté'], symptoms: ['Moteur tremble fortement', 'Voyant moteur clignotant'], solutions: ['Remplacer bougies & bobines défaillantes'] },
  'P0400': { desc: 'Débit recirculation gaz d\'échappement (EGR) anormal', severity: 'warning', system: 'Dépollution EGR', causes: ['Vanne EGR calaminée', 'Conduit obstrué'], symptoms: ['Fumée noire', 'Perte puissance bas régime'], solutions: ['Nettoyer ou remplacer vanne EGR'] },
  'P0420': { desc: 'Efficacité catalyseur sous le seuil (Banc 1)', severity: 'warning', system: 'Échappement & Dépollution', causes: ['Catalyseur vieillissant', 'Sonde lambda aval B1S2'], symptoms: ['Voyant moteur fixe', 'Rejet contrôle pollution'], solutions: ['Contrôler fuites échappement', 'Tester sonde aval'] },
  'U0100': { desc: 'Perte communication bus CAN avec calculateur moteur (ECM/PCM)', severity: 'critical', system: 'Réseau Multiplexé CAN', causes: ['Fusible ECU/CAN grillé', 'Coupure fil CAN-H / CAN-L'], symptoms: ['Non-démarrage', 'Défauts multiples simultanés'], solutions: ['Vérifier fusibles et résistance 60 Ohms broches 6-14 OBD'] }
};

// Descriptions en français reprises du boîtier (tools/import_box_dtc.js) : 322 codes génériques et
// 937 codes P1xxx par constructeur. Le boîtier ne les a plus depuis le 2026-12-07 (flash plein).
const BOX_DTC = (() => {
  try { return require('./box_dtc_fr.json'); } catch (e) { return { generic: {}, mfr: {} }; }
})();
const BOX_SYSTEM_FR = {
  fuel: 'Alimentation carburant', engine: 'Moteur', air: 'Admission d\x27air', cooling: 'Refroidissement',
  throttle: 'Papillon / accélérateur', sensors: 'Capteurs', emissions: 'Émissions / dépollution',
  ignition: 'Allumage', brakes: 'Freinage / ABS', electrical: 'Circuit électrique',
  network: 'Réseau CAN / Communication', boost: 'Suralimentation', transmission: 'Transmission / boîte',
  chassis: 'Châssis / ABS / ESP', steering: 'Direction', safety: 'Sécurité / airbags', body: 'Carrosserie',
  ecu: 'Calculateur', security: 'Antidémarrage / sécurité', hvac: 'Climatisation / chauffage', turbo: 'Turbocompresseur'
};
// Même choix de table que le boîtier (vehicle_dtc.cpp, getMfrTable)
function boxMfrGroup(make) {
  const m = String(make || '').toLowerCase();
  const has = (...w) => w.some((x) => m.includes(x));
  if (has('opel', 'vauxhall')) return 'OPEL';
  if (has('volkswagen', 'vw', 'audi', 'skoda', 'seat')) return 'VAG';
  if (has('bmw', 'mini')) return 'BMW';
  if (has('renault', 'dacia', 'symbol')) return 'RENAULT';
  if (has('peugeot', 'citro', 'ds ')) return 'PSA';
  if (has('toyota', 'lexus')) return 'TOYOTA';
  if (has('ford')) return 'FORD';
  if (has('fiat', 'alfa', 'lancia', 'abarth')) return 'FIAT';
  if (has('hyundai', 'kia')) return 'HKG';
  if (has('honda', 'acura')) return 'HONDA';
  if (has('nissan', 'infiniti')) return 'NISSAN';
  if (has('mercedes', 'smart', 'benz')) return 'MERCEDES';
  if (has('volvo')) return 'VOLVO';
  if (has('mazda')) return 'MAZDA';
  if (has('mitsubishi')) return 'MITSUBISHI';
  if (has('subaru')) return 'SUBARU';
  if (has('suzuki')) return 'SUZUKI';
  if (has('land rover', 'landrover', 'jaguar', 'range rover')) return 'LANDROVER';
  if (has('jeep', 'chrysler', 'dodge', 'ram')) return 'CHRYSLER';
  return '';
}

function getAllBrands() {
  return ctx.VEHICLES_CATALOG || [];
}

function getBrandByIdOrName(q) {
  return ctx.findVehicleBrand ? ctx.findVehicleBrand(q) : null;
}

function resolveDtc(code, make) {
  const c = String(code || '').toUpperCase().trim();
  const mk = String(make || '').toUpperCase();
  let prefix = '';
  if (mk.includes('HAVAL') || mk.includes('GWM') || mk.includes('GREAT WALL')) prefix = 'HAVAL_';
  else if (mk.includes('PEUGEOT') || mk.includes('CITRO') || mk.includes('DS') || mk.includes('PSA')) prefix = 'PSA_';
  else if (mk.includes('RENAULT') || mk.includes('DACIA')) prefix = 'RENAULT_';
  else if (mk.includes('OPEL') || mk.includes('VAUXHALL')) prefix = 'OPEL_';

  if (prefix && SPECIFIC_DTC[prefix + c]) return { code: c, ...SPECIFIC_DTC[prefix + c], source: 'Constructeur' };
  if (GENERIC_DTC[c]) return { code: c, ...GENERIC_DTC[c], source: 'Diagnostic Avancé' };

  // Base française du boîtier : P1xxx du constructeur, puis codes génériques
  const boxHit = (c.startsWith('P1') && (BOX_DTC.mfr[boxMfrGroup(make)] || {})[c]) || BOX_DTC.generic[c];
  if (boxHit) {
    return {
      code: c,
      desc: boxHit.desc,
      severity: ['critical', 'warning', 'info'].includes(boxHit.severity) ? boxHit.severity : 'warning',
      system: BOX_SYSTEM_FR[boxHit.system] || boxHit.system,
      causes: [boxHit.desc, 'Défaillance capteur, faisceau ou connectique associée'],
      symptoms: ['Allumage témoin MIL / alerte tableau de bord'],
      solutions: ['Vérifier connecteurs et faisceau', 'Tester composant au multimètre', 'Effacer DTC après réparation'],
      source: 'Base française (boîtier)'
    };
  }

  const globalDb = ctx.DTC_GLOBAL_DATABASE || {};
  if (globalDb[c]) {
    const raw = globalDb[c];
    const desc = typeof raw === 'string' ? raw : (raw.g || (raw.m && Object.values(raw.m)[0]) || `Code ${c}`);
    const sev = (c.startsWith('P03') || c.startsWith('P008') || c.startsWith('P0D') || c.startsWith('P0C') || c.startsWith('U01')) ? 'critical' : 'warning';
    return {
      code: c,
      desc,
      severity: sev,
      system: c.startsWith('U') ? 'Réseau CAN / Communication' : c.startsWith('B') ? 'Carrosserie / Sécurité' : c.startsWith('C') ? 'Châssis / ABS / ESP' : 'Groupe Motopropulseur',
      causes: [desc, 'Défaillance capteur, faisceau ou connectique associée'],
      symptoms: ['Allumage témoin MIL / alerte tableau de bord'],
      solutions: ['Vérifier connecteurs et faisceau', 'Tester composant au multimètre', 'Effacer DTC après réparation'],
      source: 'Base Universelle (18 805+ codes)'
    };
  }

  return {
    code: c,
    desc: `Code défaut ${c} signalé par le calculateur`,
    severity: 'warning',
    system: 'Calculateur OBD-II',
    causes: [`Anomalie sur le circuit ${c}`, 'Faux contact connecteur ou capteur hors tolérance'],
    symptoms: ['Voyant Check Engine allumé'],
    solutions: ['Contrôler le faisceau et les paramètres live associés'],
    source: 'Générique'
  };
}

function decodeVinServer(vinInput) {
  const vin = String(vinInput || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  if (vin.length < 11) return null;

  const wmi = vin.substring(0, 3);
  const vds = vin.substring(3, 9);
  const yMap = {
    Y: '2000', 1: '2001', 2: '2002', 3: '2003', 4: '2004', 5: '2005', 6: '2006', 7: '2007', 8: '2008', 9: '2009',
    A: '2010', B: '2011', C: '2012', D: '2013', E: '2014', F: '2015', G: '2016', H: '2017', J: '2018', K: '2019',
    L: '2020', M: '2021', N: '2022', P: '2023', R: '2024', S: '2025', T: '2026'
  };
  const year = yMap[vin.charAt(9)] || '';

  const havalWMI = {
    LB9: { model: 'H9', engine: '2.0T GW4C20 Essence', fuel: 'gasoline', country: 'Chine (Baoding, GWM)' },
    LB8: { model: 'H8', engine: '2.0T GW4C20 Essence', fuel: 'gasoline', country: 'Chine (Baoding, GWM)' },
    LB7: { model: 'H7', engine: '2.0T Essence', fuel: 'gasoline', country: 'Chine (Baoding, GWM)' },
    LB6: { model: 'H6 Gen3', engine: '1.5T GW4G15B / 2.0T 7DCT', fuel: 'gasoline', country: 'Chine (Baoding, GWM)' },
    LBE: { model: 'Haval / GWM', engine: '1.5T / 2.0T', fuel: 'gasoline', country: 'Chine (GWM)' },
    LC8: { model: 'ORA Électrique', engine: 'Moteur Électrique', fuel: 'electric', country: 'Chine (ORA / GWM)' },
    LGW: { model: 'Poer Pickup', engine: '2.0T Diesel GW4D20M', fuel: 'diesel', country: 'Chine (GWM)' },
    LHG: { model: 'Jolion / H6', engine: '1.5T GW4G15B DCT', fuel: 'gasoline', country: 'Chine / Thaïlande (GWM)' },
    XUU: { model: 'F7 / Jolion', engine: '1.5T / 2.0T', fuel: 'gasoline', country: 'Russie (Tula, GWM)' },
    AAH: { model: 'H6 / Jolion / H9', engine: '1.5T / 2.0T', fuel: 'gasoline', country: 'Afrique du Sud (GWM)' }
  };

  if (havalWMI[wmi]) {
    const hd = { ...havalWMI[wmi] };
    if (vds.startsWith('JO') || vds.startsWith('J0')) hd.model = 'Jolion';
    else if (vds.startsWith('DA') || vds.startsWith('DG')) hd.model = 'Dargo';
    const ch8 = vin.charAt(7);
    if (ch8 === 'H' || ch8 === 'P') { hd.engine += ' Hybride'; hd.fuel = 'hybrid'; }
    if (ch8 === 'E' || wmi === 'LC8') { hd.engine = 'Moteur Électrique'; hd.fuel = 'electric'; }
    return { vin, make: 'Haval / GWM', ...hd, year, source: `Backend WMI Haval (${wmi})` };
  }

  if (wmi === 'VF3') return { vin, make: 'Peugeot', model: vds.startsWith('2A') ? '206' : vds.startsWith('WA') ? '207' : vds.startsWith('CA') ? '208' : vds.startsWith('3A') ? '307' : vds.startsWith('4A') ? '308' : 'Partner', engine: '1.6 HDi / PureTech', fuel: 'diesel', year, country: 'France (PSA)', source: 'Backend PSA VF3' };
  if (wmi === 'VF7') return { vin, make: 'Citroën', model: vds.startsWith('FC') ? 'C3' : vds.startsWith('LC') ? 'C4' : 'Berlingo', engine: '1.6 HDi', fuel: 'diesel', year, country: 'France (PSA)', source: 'Backend PSA VF7' };
  if (wmi === 'VF1' || wmi === 'UU1') return { vin, make: wmi === 'UU1' ? 'Dacia' : 'Renault', model: wmi === 'UU1' ? 'Duster / Logan' : (vds.startsWith('LU') ? 'Symbol II' : 'Clio / Megane'), engine: '1.5 dCi / TCe', fuel: 'diesel', year, country: wmi === 'UU1' ? 'Roumanie' : 'France', source: `Backend ${wmi}` };

  const globalMatch = ctx.decodeWmiGlobal ? ctx.decodeWmiGlobal(vin) : null;
  if (globalMatch) {
    return {
      vin,
      make: globalMatch.make,
      model: globalMatch.make + ' Standard',
      engine: globalMatch.protocols || 'OBD-II Standard',
      fuel: 'gasoline',
      year,
      country: globalMatch.country || 'International',
      category: globalMatch.category,
      source: `Backend WMI 98 Marques (${globalMatch.wmi})`
    };
  }

  return { vin, make: 'Autre', model: 'Véhicule OBD-II', engine: 'Standard', fuel: 'gasoline', year, country: 'International', source: 'Générique ISO-3779' };
}

module.exports = {
  getAllBrands,
  getBrandByIdOrName,
  resolveDtc,
  decodeVinServer,
  resolveDataFile
};
