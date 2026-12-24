#pragma once
#include <Arduino.h>
#include <math.h>
#include <vector>

// ═══════════════════════════════════════════════════════════════
//  obd_data.h — Structures de données OBD-II
//
//  Toute mesure est un float qui vaut NAN tant qu'elle n'a pas été lue,
//  ou quand la dernière lecture a échoué (NO DATA, délai dépassé, PID non
//  supporté). NAN part en JSON sous la forme null : jamais 0, jamais une
//  ancienne valeur.
// ═══════════════════════════════════════════════════════════════

struct LiveData {
  // Groupe rapide (chaque seconde)
  float  rpm          = NAN;  // tr/min   (010C)
  float  speed        = NAN;  // km/h     (010D)
  float  throttle     = NAN;  // %        (0111)
  float  engineLoad   = NAN;  // %        (0104)
  float  mafGrams     = NAN;  // g/s      (0110)
  float  torquePct    = NAN;  // %        (0162 : couple réel, en % du couple de référence)
  uint32_t gearA4     = 0;    // 01A4 brut (octets A B C D) : rapport engagé, 0 = non lu
  // Groupe lent (toutes les 10 s)
  float  refTorque    = NAN;  // N·m      (0163 : couple de référence du moteur)
  float  coolantTemp  = NAN;  // °C       (0105)
  float  battVolt     = NAN;  // V        (ATRV)
  float  mapKpa       = NAN;  // kPa      (010B)
  float  ignTiming    = NAN;  // °        (010E)
  float  stft         = NAN;  // %        (0106)
  float  ltft         = NAN;  // %        (0107)
  float  o2Voltage    = NAN;  // V        (0114)
  float  fuelLevel    = NAN;  // %        (012F)
  float  oilTemp      = NAN;  // °C       (015C)
  float  ambientTemp  = NAN;  // °C       (0146)
  float  fuelRailPres = NAN;  // kPa      (0123, sinon 0122)
  float  odometerKm   = NAN;  // km       (01A6 : compteur kilométrique, voitures récentes)
  float  evapPurge    = NAN;  // %
  // Levier de boîte automatique (lecture constructeur réglée par le backend, « lsig ») : réponse
  // brute en hexadécimal, décodée par le backend. leverSt : 0 non lu, 1 lu, 2 refusé, 3 pas de
  // réponse, 4 impossible (K-Line, adaptateur sans ATCRA, en-tête d'un autre bus CAN)
  uint8_t leverSt     = 0;
  String  leverData;
};

struct FreezeFrame {
  float  rpm   = NAN;
  float  speed = NAN;
  float  temp  = NAN;
  float  load  = NAN;
  String dtc;        // code qui a déclenché l'enregistrement (mode 02 PID 02)
  bool   valid = false;
};

// Nombre JSON, ou null si la valeur n'a pas été lue (pages locales, historique)
inline String jsonNum(float v, unsigned int decimals = 0) {
  if (isnan(v) || isinf(v)) return "null";
  return String(v, decimals);
}

// Tension ATRV : en dessous de 6 V, la mesure n'a pas de sens (adaptateur mal alimenté)
inline float voltOrNan(float v) {
  return (v >= 6.0f) ? v : NAN;
}

struct SystemStatus {
  bool misfireOk  = true;
  bool catalystOk = true;
  bool o2Ok       = true;
  bool egrOk      = true;
  bool evapOk     = true;
  bool airOk      = true;
  bool diesel     = false;  // allumage par compression : les moniteurs n'ont pas le même sens
};

// Défaut lu sur le véhicule, avec son origine
struct DtcDetail {
  String  code;          // "P0133"
  String  status;        // "confirmed" | "pending" | "permanent"
  String  ecu;           // "7E8", "18DAF110", "10"
  String  ecuName;       // "Moteur", "Boîte de vitesses", "Calculateur 7EA"
  String  origin;        // "OBD" (modes 03/07/0A) | "UDS" (service 0x19)
  uint8_t ftb = 0;       // UDS Failure Type Byte (0 si OBD)
};

struct DtcEntry {
  String code;
  String description;
  String severity;   // "critical", "warning", "info"
  String system;     // "engine", "transmission", "emissions", etc.
};

struct VehicleProfile {
  String vin;        // Numéro de châssis VIN (17 caractères)
  String make;       // "Peugeot", "Opel", etc.
  String model;      // "Partner", "Astra H", etc.
  String year;       // "2008"
  String country;    // "France", "Allemagne", etc.
  String plant;      // Usine d'assemblage
  String engine;     // "1.6 HDi", "Z14XEP", etc.
  String fuelType;   // "diesel" | "gasoline" | "hybrid"
  int    cylinderCount = 4;
  bool   automatic = false;   // boîte automatique (choisie dans l'application : "gearbox":"auto")
  uint8_t gears = 0;          // boîte manuelle : nombre de rapports (4 à 7) ; 0 = non renseigné
};

// Mode 06 : résultat d'un autotest de surveillance (CAN). Valeurs brutes : le backend
// applique l'unité (UAS) ; la comparaison aux limites se fait ici sur les valeurs brutes.
struct Mode06Test {
  uint8_t  mid = 0;    // moniteur (01 = sonde O2 B1S1, 21 = catalyseur B1, A2 = ratés cyl. 1…)
  uint8_t  tid = 0;    // test
  uint8_t  uas = 0;    // unité et échelle ; 0x80 et plus = valeur signée
  uint16_t value = 0, min = 0, max = 0;
  bool pass() const {
    if (uas & 0x80) return (int16_t)value >= (int16_t)min && (int16_t)value <= (int16_t)max;
    return value >= min && value <= max;
  }
};

// Lecture des calculateurs (modules Ford : ABS, airbags, BCM…) en UDS sur CAN 11 bits.
// Jamais envoyé à Warsha : application web (backend), page locale et port série seulement.
struct ModuleDtc {
  String  code;          // "B1317"
  uint8_t ftb = 0;       // Failure Type Byte (précision constructeur, "B1317-1C")
  uint8_t status = 0;    // octet de statut UDS (0x08 confirmé, 0x04 en attente…)
};

struct ModuleResult {
  String      id;        // "ABS" : table de la marque envoyée par le site, sinon table Ford (kModules)
  uint16_t    tx = 0;    // adresse de requête (0x760)
  uint16_t    rx = 0;    // adresse de réponse (Ford 0x768 = tx + 8, VW 0x77D = 0x713 + 0x6A…)
  uint8_t     st = 0;    // 0 pas de réponse | 1 défauts lus | 2 répond mais refuse la lecture des défauts
  String      part;      // référence du module (DID F113, sinon F111), vide si non lue
  std::vector<ModuleDtc> dtcs;
  String      raw;       // réponse brute de l'adaptateur au 19 02 (« NO DATA », « 7E8 03 7F 19 11 »…)
  uint16_t    ms = 0;    // durée de la lecture du module
};

// Effacement ciblé demandé par le site (UDS 14) : un code, ou tous les codes d'un calculateur
struct ClearTarget {
  uint32_t tx  = 0;          // adresse de requête (0x760, 0x7E0, 0x18DA10F1) ; 0 = tout (mode 04)
  uint32_t dtc = 0xFFFFFF;   // code UDS sur 3 octets (code + sous-code) ; 0xFFFFFF = tous ses codes
  uint32_t rx  = 0;          // adresse de réponse du calculateur (CAN 11 bits) ; 0 = tx + 8
  int8_t   res = -1;         // 1 effacé | 0 refusé (nrc) | -1 pas de réponse | -2 impossible (bus, adaptateur)
  uint8_t  nrc = 0;          // motif du refus (0x31 : code seul non effaçable, 0x22 : conditions…)
};

// Lecture constructeur réglée par le site (contacteur de frein, d'embrayage) : réponse brute
// décodée par le backend. st : 0 non lu, 1 lu, 2 refusé, 3 pas de réponse (ou message pas
// entendu sur le bus), 4 impossible.
struct DidSignal {
  String   sig;                 // « 7E0:221940 », « 241/641:1A90 », « CAN:0C9 » ; vide = aucune lecture
  uint32_t tx = 0;              // en-tête CAN du calculateur
  uint32_t rx = 0;              // adresse de réponse (CAN 11 bits) ; 0 = tx + 8
  std::vector<uint8_t> req;     // requête (services 1A, 21, 22 seulement)
  bool     bus = false;         // message écouté sur le bus CAN (rien n'est envoyé) au lieu d'une requête
  uint16_t canId = 0;           // identifiant 11 bits de ce message
  // Octet, masque et valeur « appuyé » du site (« …:04:01:01 ») : le boîtier décode l'état lui-même
  // pour compter les appuis à chaque lecture et prévenir le backend dès que l'état change
  int16_t  bitByte = -1;        // -1 = réglage sans ces valeurs : pas décodé ici
  uint8_t  bitMask = 0, bitOn = 0;
  int8_t   pressed = -1;        // dernier état lu : 1 appuyé, 0 relâché, -1 inconnu
  uint32_t presses = 0;         // appuis depuis le contact (passage relâché → appuyé)
  uint8_t  st = 0;
  String   data;                // octets après l'écho de la requête (ou du message), en hexadécimal
  uint32_t readAt = 0;          // millis() de la dernière lecture, 0 = jamais
};

// Recherche d'adresse (commande SCAN_IDS du site) : une plage d'identifiants lue sur un calculateur,
// par petits morceaux entre les autres lectures. Le site compare deux passes (pédale relâchée,
// pédale enfoncée) pour trouver l'octet qui change. Lecture seule (services 1A, 21, 22).
struct IdScan {
  uint16_t seq = 0;             // +1 à chaque recherche : le backend enregistre le résultat
  String   req;                 // « 7E0/7E8:22:1900:256 » (rappel de la demande)
  String   tag;                 // étiquette du site (« off » pédale relâchée, « on » enfoncée…)
  uint32_t tx = 0, rx = 0;
  uint8_t  svc = 0;
  uint16_t from = 0, count = 0, done = 0;
  uint16_t ok = 0, refused = 0, silent = 0;   // réponses positives, refus (7F), sans réponse
  bool     running = false;
  bool     more = false;        // résultats tronqués (trop de réponses) : plage à réduire
  String   results;             // « 1900=0A01,1905=FF… » : identifiants qui ont répondu
  String   err;                 // recherche impossible ou arrêtée, vide sinon
  unsigned long doneAt = 0;     // fin de la recherche (résultats effacés 60 s plus tard)
};

// Écoute du bus CAN (commande SCAN_CAN du site) : messages que les calculateurs s'envoient entre eux,
// entendus sur la prise OBD sans rien envoyer. Par identifiant : dernier message de la passe et bits qui
// ont bougé pendant la passe (compteurs, sommes de contrôle), que le site écarte de la comparaison.
struct CanSeen {
  uint16_t id = 0;
  uint8_t  len = 0;             // octets de données (0 à 8)
  uint8_t  last[8] = {0};       // dernier message entendu
  uint8_t  mov[8] = {0};        // bits qui ont changé d'un message à l'autre pendant la passe
  uint16_t n = 0;               // messages entendus
};

struct CanScan {
  uint16_t seq = 0;             // +1 à chaque passe : le backend enregistre le résultat
  String   tag;                 // étiquette du site (« off » pédale relâchée, « on » enfoncée…)
  uint16_t windowMs = 0;        // durée d'écoute de chaque groupe d'identifiants
  bool     running = false;
  uint16_t group = 0;           // prochain groupe de 16 identifiants (0 à 127 : 000-00F … 7F0-7FF)
  std::vector<uint8_t> busy;    // groupes débordés, réécoutés identifiant par identifiant
  uint16_t probe = 0;           // identifiants déjà réécoutés (groupe busy[probe / 16], identifiant probe % 16)
  uint16_t done = 0, total = 128;   // écoutes faites / prévues (128 groupes + 16 par groupe débordé)
  uint16_t full = 0;            // écoutes débordées (BUFFER FULL)
  uint16_t ids = 0;             // identifiants entendus (gardé après la fin, quand seen est vidé)
  std::vector<CanSeen> seen;    // pendant la passe seulement
  bool     more = false;        // trop d'identifiants : résultats tronqués
  String   results;             // « 0C9:0011223344556677:000000000000000F,… » (bits qui bougent si non nuls)
  String   err;                 // écoute impossible ou arrêtée, vide sinon
  unsigned long doneAt = 0;     // fin de la passe (résultats effacés 60 s plus tard)
};

struct OBDState {
  LiveData      live;
  FreezeFrame   freeze;
  SystemStatus  systems;
  VehicleProfile vehicle;
  // Codes de la dernière lecture réussie, sans doublon : ["P0300","P1351"].
  // Une lecture ratée garde la liste précédente (vide avant la première).
  std::vector<String> dtcCodes;
  std::vector<DtcDetail> dtcDetails; // détail par code : statut, calculateur, source
  String        ecuVin;              // VIN lu dans la voiture (09 02), vide sinon — seul envoyé à Warsha
  std::vector<Mode06Test> mode06;    // autotests (mode 06), lus à la connexion et au rescan
  uint16_t      diagSeq = 0;         // +1 à chaque diagnostic complet (connexion, rescan) : le backend lance l'analyse IA
  std::vector<ModuleResult> modules; // dernière lecture des calculateurs (vide = pas encore lue)
  uint16_t      modSeq = 0;          // +1 à chaque lecture des calculateurs : le backend l'enregistre
  String        modError;            // lecture impossible (bus, adaptateur, pas de réponse), vide sinon
  String        modEcus;             // calculateurs OBD qui répondent au 0100 (« 7E8,7E9 ») lors de la lecture
  uint32_t      modMs = 0;           // durée de la lecture des calculateurs
  std::vector<ClearTarget> clearRes; // résultat du dernier effacement demandé par le site
  uint16_t      clearSeq = 0;        // +1 à chaque effacement : le site affiche le résultat
  String        clearMsg;            // message de l'effacement complet (mode 04), vide sinon
  int           protoNum   = 0;      // ATDPN : 1…9 (6 = CAN 11b/500k, 5 = KWP2000 fast…)
  uint64_t      fastReadAtMs = 0;    // heure Unix (ms) de la dernière lecture rapide, 0 si horloge non synchronisée
  bool          milOn      = false;  // voyant moteur allumé (mode 01 PID 01)
  int           ecuDtcCount = 0;     // nb de DTC annoncés par le calculateur (PID 01)
  int           ecuCount   = 0;      // nb de calculateurs OBD qui répondent
  String        obdHint;            // pourquoi la voiture ne répond pas (ex. ligne K occupée)
  bool          readinessKnown = false;
  bool          obdReady   = false;    // la voiture répond (contact mis)
  bool          engineRunning = false; // moteur tournant : lecture rapide + envoi Warsha chaque seconde
  uint8_t       ecoShift = 0;          // conseil de rapport (ShiftAdvice, eco_drive.h) ; 0 = aucun
  uint8_t       ecoGear  = 0;          // rapport le plus bas conseillé à la vitesse actuelle ; 0 = aucun
  String        protocol   = "—";
  int           baud       = 0;
  String        elmVersion = "—";
  String        connMode   = "UART";           // liaison avec la voiture : câble seul
  // Levier de boîte à lire (SET_VEHICLE « lsig » : « 7E1:223815 », vide = aucun). Pas gardé au
  // redémarrage : le backend le renvoie quand le boîtier annonce un lsig différent.
  String        leverSig;
  uint32_t      leverTx = 0;                   // en-tête CAN du calculateur de boîte
  std::vector<uint8_t> leverReq;               // requête de lecture (services 21, 22 seulement)
  // Contacteurs de frein et d'embrayage (SET_VEHICLE « bsig » / « csig », réglés sur le site).
  // En RAM seulement (rien n'est enregistré dans l'ESP32), avec le VIN de la voiture (pedalVin) :
  // tant que le boîtier n'a pas redémarré, le backend les reprend s'il les a perdus (données du
  // site effacées à chaque déploiement Render) ; le site les renvoie après un redémarrage du boîtier.
  DidSignal     brakeSig;
  DidSignal     clutchSig;
  String        pedalVin;
  uint16_t      pedalSid = 0;                  // change à chaque contact : compteurs d'appuis repartis de 0
  IdScan        idScan;                        // recherche d'adresse demandée par le site (SCAN_IDS)
  CanScan       canScan;                       // écoute du bus CAN demandée par le site (SCAN_CAN)
};

// Règle une lecture de contacteur : « 7E0:221940:00:01:01 » ou « 241/641:1A90 » = en-tête (3 ou 8
// chiffres hexadécimaux), adresse de réponse facultative (3 chiffres, CAN 11 bits), requête de 2 à
// 8 octets, lecture seule (services 1A, 21, 22), puis octet, masque et valeur « appuyé » du site
// (le boîtier en décode l'état pour compter les appuis ; le site décode aussi la réponse brute,
// avec les mêmes valeurs). « CAN:0C9:04:01:01 » = message du bus
// CAN 11 bits écouté (identifiant 000 à 7FF), rien n'est envoyé dans la voiture.
// Vide ou invalide = plus de lecture. true si le réglage a changé.
inline void setDidBits(DidSignal& d, const String& bb, const String& mm, const String& vv) {
  d.bitByte = (int16_t)strtoul(bb.c_str(), nullptr, 16);
  d.bitMask = (uint8_t)strtoul(mm.c_str(), nullptr, 16);
  d.bitOn   = (uint8_t)strtoul(vv.c_str(), nullptr, 16);
  if (!d.bitMask || (d.bitOn & d.bitMask) != d.bitOn) d.bitByte = -1;   // incohérent : pas décodé ici
}

inline bool setDidSignal(DidSignal& d, const String& s) {
  String sig = s;
  sig.trim();
  sig.toUpperCase();
  if (sig == d.sig) return false;   // inchangé : la dernière lecture reste valable
  d = DidSignal();
  if (sig.startsWith("CAN:")) {
    const String rest = sig.substring(4);   // « 0C9:04:01:01 »
    if (rest.length() != 12 || rest[3] != ':' || rest[6] != ':' || rest[9] != ':') return true;
    for (unsigned i = 0; i < rest.length(); i++) {
      if (i != 3 && i != 6 && i != 9 && !isHexadecimalDigit(rest[i])) return true;
    }
    const uint32_t id = strtoul(rest.substring(0, 3).c_str(), nullptr, 16);
    if (id > 0x7FF) return true;
    d.bus = true;
    d.canId = (uint16_t)id;
    setDidBits(d, rest.substring(4, 6), rest.substring(7, 9), rest.substring(10, 12));
    d.sig = sig;
    return true;
  }
  const int colon = sig.indexOf(':');
  if (colon < 3) return true;
  String head = sig.substring(0, colon), rx;
  String req = sig.substring(colon + 1);
  String tail;
  const int extra = req.indexOf(':');   // « :00:01:01 » : réglage du site, 3 octets hexadécimaux
  if (extra >= 0) {
    tail = req.substring(extra);
    req = req.substring(0, extra);
    if (tail.length() != 9 || tail[3] != ':' || tail[6] != ':') return true;
    for (unsigned i = 0; i < tail.length(); i++) {
      if (i % 3 && !isHexadecimalDigit(tail[i])) return true;
    }
  }
  const int slash = head.indexOf('/');
  if (slash >= 0) {
    rx = head.substring(slash + 1);
    head = head.substring(0, slash);
    if (rx.length() != 3 || head.length() != 3) return true;
  }
  if ((head.length() != 3 && head.length() != 8) || req.length() < 4 || req.length() > 16 || req.length() % 2) return true;
  const String hex = head + rx + req;
  for (unsigned i = 0; i < hex.length(); i++) {
    if (!isHexadecimalDigit(hex[i])) return true;
  }
  std::vector<uint8_t> bytes;
  for (unsigned i = 0; i < req.length(); i += 2) bytes.push_back((uint8_t)strtoul(req.substring(i, i + 2).c_str(), nullptr, 16));
  if (bytes[0] != 0x1A && bytes[0] != 0x21 && bytes[0] != 0x22) return true;   // lecture seule
  d.tx  = strtoul(head.c_str(), nullptr, 16);
  d.rx  = rx.length() ? strtoul(rx.c_str(), nullptr, 16) : 0;
  d.req = bytes;
  if (tail.length() == 9) setDidBits(d, tail.substring(1, 3), tail.substring(4, 6), tail.substring(7, 9));
  d.sig = sig;
  return true;
}

// Règle la lecture du levier : « 7E1:223815 » = en-tête (3 ou 8 chiffres hexadécimaux) et requête
// de 2 à 8 octets, lecture seule (services 21 et 22). Vide ou invalide = plus de lecture.
// Renvoie true si le réglage a changé.
inline bool setLeverSignal(OBDState& st, const String& s) {
  String sig = s;
  sig.trim();
  sig.toUpperCase();
  if (sig == st.leverSig) return false;   // inchangé : la dernière lecture reste valable
  st.leverSig = "";
  st.leverTx = 0;
  st.leverReq.clear();
  st.live.leverSt = 0;
  st.live.leverData = "";
  const int colon = sig.indexOf(':');
  if (colon < 3) return true;
  const String tx = sig.substring(0, colon), req = sig.substring(colon + 1);
  if ((tx.length() != 3 && tx.length() != 8) || req.length() < 4 || req.length() > 16 || req.length() % 2) return true;
  for (unsigned i = 0; i < sig.length(); i++) {
    if ((int)i != colon && !isHexadecimalDigit(sig[i])) return true;
  }
  std::vector<uint8_t> bytes;
  for (unsigned i = 0; i < req.length(); i += 2) bytes.push_back((uint8_t)strtoul(req.substring(i, i + 2).c_str(), nullptr, 16));
  if (bytes[0] != 0x21 && bytes[0] != 0x22) return true;   // lecture seule
  st.leverTx = strtoul(tx.c_str(), nullptr, 16);
  st.leverReq = bytes;
  st.leverSig = sig;
  return true;
}
