// Où se trouve un code défaut sur la voiture : pièce du jumeau numérique 3D (CarTwin3D.jsx).
//
//  1. Codes génériques (P0, P2, C0, B0, U0…) : familles de la norme SAE J2012 (P0302 =
//     cylindre 2, P0136 = sonde O2 aval banc 1, P0420 = catalyseur banc 1, P0731 = 1re…).
//  2. Codes constructeur (P1, B1, C1, U1…) : mots de la description (« avant gauche »,
//     « cylindre 3 », « B1S2 », « airbag passager »…), sinon la famille du code (approximatif).
//  3. Sinon le calculateur qui a donné le code (ABS, SRS, boîte…), sinon le système du catalogue.
// Le dessin est générique : la vraie voiture peut placer ses pièces autrement.

export const PARTS = {
  engine: 'Moteur (bloc, distribution, capteurs)',
  intake: 'Admission (filtre, débitmètre, papillon, turbo)',
  fuel: 'Injection / rampe de carburant',
  cooling: 'Refroidissement (radiateur, thermostat, ventilateur)',
  ecu: 'Calculateur moteur',
  battery: 'Batterie / alimentation 12 V',
  alternator: 'Alternateur / charge',
  gearbox: 'Boîte de vitesses',
  egr: 'Vanne EGR (recirculation des gaz)',
  o2_11: 'Sonde O2 amont (avant catalyseur), banc 1',
  o2_12: 'Sonde O2 aval (après catalyseur), banc 1',
  o2_21: 'Sonde O2 amont (avant catalyseur), banc 2',
  o2_22: 'Sonde O2 aval (après catalyseur), banc 2',
  cat1: 'Catalyseur, banc 1',
  cat2: 'Catalyseur, banc 2',
  dpf: 'Filtre à particules / SCR (AdBlue) / capteurs NOx',
  exhaust: 'Échappement (ligne, silencieux, pression, température)',
  tank: 'Réservoir / pompe / EVAP (canister, jauge)',
  wheel_FL: 'Roue avant gauche (capteur ABS, frein)',
  wheel_FR: 'Roue avant droite (capteur ABS, frein)',
  wheel_RL: 'Roue arrière gauche (capteur ABS, frein)',
  wheel_RR: 'Roue arrière droite (capteur ABS, frein)',
  abs: 'Bloc ABS / ESP (freinage)',
  steering: 'Direction (colonne, assistance, commodos)',
  pedals: 'Pédalier (contacteurs frein / embrayage, pédale d’accélérateur)',
  airbag_driver: 'Airbag conducteur (volant)',
  airbag_pass: 'Airbag passager / siège passager',
  airbag_left: 'Airbags latéraux / rideau gauche',
  airbag_right: 'Airbags latéraux / rideau droit',
  srs: 'Calculateur airbags (SRS) / prétensionneurs',
  dash: 'Tableau de bord, multimédia, climatisation',
  bcm: 'Électronique carrosserie (BCM : portes, vitres, clés, confort)',
  lights_front: 'Éclairage avant',
  lights_rear: 'Éclairage arrière',
  adas: 'Caméra / radar avant (aides à la conduite)',
  parking: 'Aide au stationnement / attelage (arrière)',
  hv: 'Batterie haute tension / moteur électrique (hybride)',
  can: 'Réseau CAN (communication entre calculateurs)'
};

export function partLabel(part) {
  const cyl = /^cyl(\d+)$/.exec(part || '');
  if (cyl) return `Cylindre ${cyl[1]} (allumage, injecteur, compression)`;
  return PARTS[part] || 'Voiture';
}

// Calculateurs lus par le boîtier (ModulesCard) → pièce
const MODULE_PART = {
  ECM: 'ecu', TCM: 'gearbox', TCCM: 'gearbox', ABS: 'abs', SRS: 'srs', OCSM: 'airbag_pass',
  BCM: 'bcm', UCH: 'bcm', BSI: 'bcm', DDM: 'bcm', PDM: 'bcm', DSM: 'bcm', RTM: 'bcm', SMK: 'bcm',
  ACM: 'dash', APIM: 'dash', DSP: 'dash', FCIM: 'dash', GPSM: 'dash', IPC: 'dash', HVAC: 'dash', INFO: 'dash',
  PSCM: 'steering', EPS: 'steering', SCCM: 'steering',
  'BECM-B': 'hv', DCDC: 'hv', HV: 'hv',
  GWM: 'can', PAM: 'parking', TRM: 'parking', 'IPM-A': 'adas', 'IPM-B': 'adas', 'C-CM': 'adas'
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const hex = (s) => parseInt(s, 16);
const inRange = (n, a, b) => n >= hex(a) && n <= hex(b);

// Côté et essieu dans la description (« avant gauche », « Left Front », « RF »…)
function corner(t, abbreviations) {
  if (/avant gauche|\bav\.? ?g\b|left front|front left|\bavg\b/.test(t)) return 'FL';
  if (/avant droit|\bav\.? ?d\b|right front|front right|\bavd\b/.test(t)) return 'FR';
  if (/arriere gauche|\bar\.? ?g\b|left rear|rear left|\barg\b/.test(t)) return 'RL';
  if (/arriere droit|\bar\.? ?d\b|right rear|rear right|\bard\b/.test(t)) return 'RR';
  if (abbreviations) {
    if (/\blf\b/.test(t)) return 'FL';
    if (/\brf\b/.test(t)) return 'FR';
    if (/\blr\b/.test(t)) return 'RL';
    if (/\brr\b/.test(t)) return 'RR';
  }
  return '';
}
const side = (t) => (/gauche|\bleft\b|\bl\/h\b/.test(t) ? 'left' : /droit|\bright\b|\br\/h\b/.test(t) ? 'right' : '');
const bankOf = (t) => {
  const m = /(?:banc|banque|bank)\s*(\d)|\bb(\d)(?=\s*s\d|\b)/.exec(t);
  return m ? Number(m[1] || m[2]) : 0;
};
const isO2 = (t) => /sonde|lambda|\bo2\b|oxyg|ho2s|a\/f|air.?fuel|wide.?band/.test(t);

// Mots de la description seuls (codes constructeur, ou précision d'un code générique).
// t : description sans accents, en minuscules.
function fromWords(t, letter) {
  const cyl = /(?:cylindre|cylinder|\bcyl\.?)\s*(?:n[°o]\s*)?(\d{1,2})\b/.exec(t);
  if (cyl && Number(cyl[1]) >= 1 && Number(cyl[1]) <= 12) return `cyl${Number(cyl[1])}`;
  const coil = /(?:ignition coil|bobine(?: d.allumage)?)\s+([a-l])\b/.exec(t);
  if (coil) return `cyl${coil[1].charCodeAt(0) - 96}`;
  const bs = /\bb(\d)\s*-?\s*s(\d)\b|bank\s*(\d)\s*sensor\s*(\d)|banc\s*(\d)\s*sonde\s*(\d)/.exec(t);
  if (bs && isO2(t)) {
    const b = Number(bs[1] || bs[3] || bs[5]) === 2 ? 2 : 1;
    const s = Number(bs[2] || bs[4] || bs[6]) >= 2 ? 2 : 1;
    return `o2_${b}${s}`;
  }
  if (/catalys/.test(t)) return bankOf(t) === 2 ? 'cat2' : 'cat1';
  if (/airbag|gonfl|pretension|rideau|curtain|restraint|\bsrs\b|occupant|ceinture|seat ?belt/.test(t)) {
    if (/conducteur|driver/.test(t)) return 'airbag_driver';
    if (/passag|passenger|occupant/.test(t)) return 'airbag_pass';
    const s = side(t);
    if (s && /rideau|curtain|later|side|siege|seat/.test(t)) return s === 'left' ? 'airbag_left' : 'airbag_right';
    return 'srs';
  }
  if (/phare|\bfeux?\b|lamp|light|clignot|turn signal|eclairage|antibrouill|\bfog\b/.test(t)) {
    return /arriere|rear|\bstop\b|recul|reverse|tail/.test(t) ? 'lights_rear' : 'lights_front';
  }
  const c = corner(t, letter === 'C');
  if (c && (letter === 'C' || /roue|wheel|frein|brake|pneu|\btire|\btyre|\babs\b|suspens|amortis/.test(t))) return `wheel_${c}`;
  if (/porte|door|vitre|window|retro|mirror|siege|\bseat|verrou|serrure|door lock|central lock|lock actuator|body control|\bbcm\b|carrosserie|\bcle\b|\bkey|toit|sunroof|essuie|wiper|alarme|antidemarr|immobil/.test(t)) return 'bcm';
  if (/climat|hvac|chauffage|heater core|ventilation habitacle|radio|audio|ecran|display|navig|\bgps\b|tableau de bord|instrument|cluster|combine/.test(t)) return 'dash';
  if (/direction|steering|volant|colonne|commodo/.test(t)) return 'steering';
  if (/pedale|pedal|contacteur (de )?(frein|embrayage)|brake (pedal )?switch|clutch (pedal )?switch/.test(t)) return 'pedals';
  if (/\babs\b|\besp\b|\besc\b|antiblocage|stabilit|frein|brake/.test(t)) return 'abs';
  if (/boite|transmission|rapport (de )?(boite|vitesse|engage)|rapport \d|\bgear|embray|clutch|convertisseur|torque converter|\bshift|selecteur|\bdsg\b|\btcm\b/.test(t)) return 'gearbox';
  if (/filtre a particules|\bfap\b|\bdpf\b|particul|adblue|\bscr\b|\bnox\b|uree|urea|reductant/.test(t)) return 'dpf';
  if (/\begr\b|recircul/.test(t)) return 'egr';
  if (/evap|canister|purge|reservoir|fuel tank|jauge|fuel level|bouchon|pompe (a )?carburant|fuel pump/.test(t)) return 'tank';
  if (isO2(t)) return bankOf(t) === 2 ? 'o2_21' : 'o2_11';
  if (/echappement|exhaust|silencieux|\begt\b/.test(t)) return 'exhaust';
  if (/radiat|thermostat|refroid|coolant|ventilat|\bfan\b|pompe a eau|water pump|\ba\/c\b/.test(t)) return 'cooling';
  if (/alternat|generat|charge system|charging|regulat(eur|ion) de tension/.test(t)) return 'alternator';
  if (/hybrid|hybride|haute tension|high voltage|traction motor|moteur electrique|onduleur|inverter/.test(t)) return 'hv';
  if (/batter|voltage|tension (faible|elevee|haute|basse|systeme|batterie|d.alimentation)|alimentation (electrique|systeme)/.test(t)) return 'battery';
  if (/turbo|suralim|boost|papillon|throttle|debitm|\bmaf\b|\bmap\b|admission|intake|collecteur|air flow|ralenti|\bidle/.test(t)) return 'intake';
  if (/injecteur|injector|\brail\b|carburant|\bfuel|injection/.test(t)) return 'fuel';
  if (/calculateur|module de gestion|\becu\b|\becm\b|\bpcm\b|memoire|checksum|processeur/.test(t)) return 'ecu';
  if (/communication|\bcan\b|\bbus\b|reseau|lost comm/.test(t)) return 'can';
  if (/rate d.allumage|misfire|cliquetis|knock|vilebrequin|crank|arbre a cames|camshaft|allumage|ignition|huile|\boil\b|distribution|timing|bougie|glow|prechauff/.test(t)) return 'engine';
  return '';
}

// Codes P génériques (P0xxx, P2xxx) : familles SAE J2012
function fromPowertrain(code) {
  const n = hex(code.slice(1));
  const P = (a, b) => inRange(n, a, b);
  // Cylindre n : ratés, injecteurs, bobines, bougies de préchauffage
  if (P('0301', '030C')) return { part: `cyl${n - hex('0300')}` };
  if (P('0201', '020C')) return { part: `cyl${n - hex('0200')}` };
  if (P('0261', '0296')) return { part: `cyl${Math.floor((n - hex('0261')) / 3) + 1}` };
  if (P('0351', '035C')) return { part: `cyl${n - hex('0350')}` };
  if (P('0671', '067C')) return { part: `cyl${n - hex('0670')}` };
  if (P('2300', '2337')) return { part: `cyl${Math.floor((n - hex('2300')) / 3) + 1}` };
  if (P('0731', '0736')) return { part: 'gearbox', gear: n === hex('0736') ? 'R' : n - hex('0730') };
  // Sondes O2 : banc / position (S3 = après catalyseur)
  if (P('0130', '0135') || P('0030', '0032') || P('2195', '2196') || P('2237', '2239')) return { part: 'o2_11' };
  if (P('0136', '0147') || P('0036', '0038') || P('2270', '2271')) return { part: 'o2_12' };
  if (P('0150', '0155') || P('0050', '0052') || P('2197', '2198') || P('2240', '2242')) return { part: 'o2_21' };
  if (P('0156', '0167') || P('0056', '0058') || P('2272', '2273')) return { part: 'o2_22' };
  if (P('0420', '0429') || P('2096', '2097')) return { part: 'cat1' };
  if (P('0430', '0439') || P('2098', '2099')) return { part: 'cat2' };
  if (P('0115', '0119') || P('0125', '0128') || P('0217', '0217') || P('0480', '0485') || P('0530', '0534')
    || P('0597', '0599') || P('2181', '2186') || P('2560', '2569') || P('2600', '2608')) return { part: 'cooling' };
  if (P('0087', '0093') || P('0168', '0169') || P('0176', '0194') || P('0200', '0200') || P('0213', '0216')
    || P('0251', '0260') || P('2263', '2269') || P('2290', '2295')) return { part: 'fuel' };
  if (P('0230', '0233') || P('0440', '0469') || P('0627', '0629') || P('2400', '2421') || P('2450', '2451')) return { part: 'tank' };
  if (P('0400', '0409') || P('0486', '0489') || P('2413', '2415') || P('2422', '2429')) return { part: 'egr' };
  if (P('0470', '0479') || P('0544', '0549') || P('2031', '2039') || P('2080', '2085')) return { part: 'exhaust' };
  if (P('2002', '2003') || P('2040', '20FF') || P('2200', '2214') || P('2452', '2499')) return { part: 'dpf' };
  if (P('0500', '0503') || P('0700', '09FF') || P('2700', '27FF') || P('0218', '0218')) return { part: 'gearbox' };
  if (P('0504', '0504') || P('0571', '0573') || P('0830', '0834') || P('2120', '2139')) return { part: 'pedals' };
  if (P('0550', '0554') || P('0564', '0581')) return { part: 'steering' };
  if (P('0560', '0563') || P('2510', '2539')) return { part: 'battery' };
  if (P('0620', '0626') || P('2500', '2505')) return { part: 'alternator' };
  if (P('0600', '0619') || P('0630', '0670') || P('0683', '06FF') || P('2610', '2629') || P('2227', '2231')) return { part: 'ecu' };
  if (P('0A00', '0FFF')) return { part: 'hv' };
  if (P('0010', '0029') || P('0520', '0529')) return { part: 'engine' };   // calage arbre à cames, pression d'huile
  if (P('0000', '00FF') || P('0100', '0114') || P('0120', '0124') || P('0220', '0229') || P('0234', '0250')
    || P('0299', '0299') || P('0505', '0519') || P('2004', '2030') || P('2100', '2119') || P('2140', '2180')
    || P('2279', '2279')) return { part: 'intake' };
  return { part: 'engine' };
}

// Familles des codes P constructeur (P1xxx, P3xxx) : approximatif
function fromPowertrainFamily(code) {
  const g = code[2];
  const part = { 0: 'intake', 1: 'intake', 2: 'fuel', 3: 'engine', 4: 'exhaust', 5: 'engine', 6: 'ecu', 7: 'gearbox', 8: 'gearbox', 9: 'gearbox' }[g];
  return part || 'engine';
}

// Communication perdue avec le module X (U01xx, U02xx)
function fromNetwork(code) {
  const n = hex(code.slice(1));
  const U = (a, b) => n >= hex(a) && n <= hex(b);
  if (U('0000', '00FF')) return 'can';
  if (U('0101', '0103')) return 'gearbox';
  if (U('0104', '0104')) return 'steering';
  if (U('0105', '0105') || U('0108', '0108')) return 'fuel';
  if (U('0107', '0107')) return 'intake';
  if (U('0109', '0109')) return 'tank';
  if (U('0100', '010F')) return 'ecu';
  if (U('0110', '011F')) return 'hv';
  if (U('0126', '0126')) return 'steering';
  if (U('0120', '012F')) return 'abs';
  if (U('0130', '013F')) return 'steering';
  if (U('0140', '014F')) return 'bcm';
  if (U('0150', '0154')) return 'srs';
  if (U('0159', '0159')) return 'parking';
  if (U('0167', '0168')) return 'bcm';
  if (U('0150', '019F')) return 'dash';
  if (U('01A0', '02FF')) return 'bcm';
  return 'can';
}

function fromSystem(system) {
  const t = norm(system);
  if (/abs|chassis|frein/.test(t)) return 'abs';
  if (/airbag|securite/.test(t)) return 'srs';
  if (/transmission|boite/.test(t)) return 'gearbox';
  if (/refroid/.test(t)) return 'cooling';
  if (/batter|electri/.test(t)) return 'battery';
  if (/reseau|can|communication/.test(t)) return 'can';
  if (/echappement|emission|depollution/.test(t)) return 'exhaust';
  if (/carburant|injection/.test(t)) return 'fuel';
  if (/carrosserie|confort/.test(t)) return 'bcm';
  return '';
}

/**
 * Pièce de la voiture pour un code défaut.
 * d : { code, desc, system, ecu, ecu_name, module } (liveData.dtc ou modules[].dtcs)
 * → { part, label, exact (emplacement donné par le code ou sa description), gear (P0731…), how }
 */
export function locateDtc(d) {
  const code = String(d?.code || '').toUpperCase().trim();
  const letter = code[0];
  const t = norm(`${d?.desc || ''}`);
  const generic = /^(P0|P2|P34|P35|P36|P37|P38|P39|C0|B0|U0|U3)/.test(code);
  let part = '';
  let gear = null;
  let how = 'code';

  if (/^[PCBU][0-9A-F]{4}$/.test(code)) {
    if (letter === 'P' && generic && !/^P3/.test(code)) {
      const r = fromPowertrain(code);
      part = r.part;
      gear = r.gear ?? null;
      // Précision par la description (mélange « banc 2 », injecteur « cylindre 3 »…)
      const w = fromWords(t, letter);
      if (part === 'engine' && /^cyl\d+$/.test(w)) { part = w; how = 'desc'; }
      if (part.startsWith('o2_') && w.startsWith('o2_')) part = w;
    } else if (letter === 'U' && generic) {
      // U04xx « données invalides reçues de … » : le module est dans la description
      part = /^U04/.test(code) ? (fromWords(t, letter) || 'can') : fromNetwork(code);
    } else if (letter === 'B' && /^B00/.test(code)) {
      part = fromWords(t, letter) || 'srs';
      if (!/^(airbag_|srs)/.test(part)) part = 'srs';
    } else if (letter === 'B' && /^B0[12]/.test(code)) {
      part = fromWords(t, letter) || 'dash';
    } else if (letter === 'C' && generic) {
      part = fromWords(t, letter) || 'abs';
    } else {
      // Code constructeur : la description d'abord
      part = fromWords(t, letter);
      how = 'desc';
      if (!part) {
        how = 'family';
        if (letter === 'P') part = fromPowertrainFamily(code);
        else if (letter === 'C') part = 'abs';
        else if (letter === 'B') part = 'bcm';
        else if (letter === 'U') part = 'can';
      }
    }
  }

  // Calculateur qui a donné le code : précise un emplacement trop vague
  const fromModule = MODULE_PART[d?.module] || '';
  const ecuText = norm(`${d?.ecu_name || ''} ${d?.ecu || ''}`);
  const fromEcu = /boite|trans|tcm|7e9/.test(ecuText) ? 'gearbox' : '';
  if (!part || how === 'family') {
    const alt = fromModule || fromEcu || fromSystem(d?.system);
    if (alt) { part = alt; how = fromModule || fromEcu ? 'module' : 'system'; }
  }
  if (!part) { part = 'engine'; how = 'default'; }

  const exact = how === 'code' || how === 'desc';
  let label = partLabel(part);
  if (gear) label = gear === 'R' ? 'Boîte : rapport de marche arrière incorrect' : `Boîte : rapport ${gear} incorrect`;
  return { part, label, exact, gear, how };
}

// Tous les codes de la trame (calculateurs OBD + modules lus) groupés par pièce
export function faultsByPart(liveData) {
  const all = [];
  (liveData?.dtc || []).forEach((d) => all.push({ ...d, source: d.ecu_name || d.ecu || 'OBD' }));
  (liveData?.modules || []).forEach((m) => {
    (m.dtcs || []).forEach((d) => all.push({ ...d, module: m.id, ecu_name: m.name, source: m.id }));
  });
  const seen = new Set();
  const parts = {};
  all.forEach((d) => {
    const key = `${d.code}|${d.module || d.ecu || ''}`;
    if (!d.code || seen.has(key)) return;
    seen.add(key);
    const loc = locateDtc(d);
    const p = parts[loc.part] || (parts[loc.part] = { part: loc.part, label: partLabel(loc.part), codes: [], level: 'warning' });
    p.codes.push({ ...d, loc });
    if (d.severity === 'critical' || (d.module && ['ABS', 'SRS', 'OCSM'].includes(d.module) && d.status === 'confirmed')) p.level = 'critical';
  });
  return parts;
}
