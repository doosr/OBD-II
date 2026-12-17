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
  // Freinage (brake.h) : contacteur lu par « bsig » (mêmes états que leverSt) et freinages du
  // trajet, comptés par le boîtier. Remis à zéro au démarrage du moteur. Jamais envoyé à Warsha.
  uint8_t  brakeSt    = 0;
  String   brakeData;           // réponse brute du contacteur (hexadécimal)
  int8_t   brakeOn    = -1;     // pédale : 1 appuyée, 0 relâchée, -1 inconnue (pas d'octet réglé, non lu)
  float    decel      = NAN;    // m/s², > 0 = ralentit (entre les deux dernières lectures de vitesse)
  uint16_t brakeCount = 0;      // freinages du trajet
  uint16_t brakeHard  = 0;      // dont brusques (≥ BRAKE_HARSH)
  float    brakeMax   = NAN;    // m/s² : ralentissement le plus fort du freinage en cours ou du dernier
  uint32_t brakeMs    = 0;      // durée du dernier freinage terminé (ms, à un cycle près)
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
  String        btError;             // problème Bluetooth à signaler au site (mémoire, plantage)
  String        obdHint;             // pourquoi la voiture ne répond pas (ex. ligne K occupée)
  bool          readinessKnown = false;
  bool          obdReady   = false;    // la voiture répond (contact mis)
  bool          engineRunning = false; // moteur tournant : lecture rapide + envoi Warsha chaque seconde
  uint8_t       ecoShift = 0;          // conseil de rapport (ShiftAdvice, eco_drive.h) ; 0 = aucun
  uint8_t       ecoGear  = 0;          // rapport le plus bas conseillé à la vitesse actuelle ; 0 = aucun
  String        protocol   = "—";
  int           baud       = 0;
  String        elmVersion = "—";
  String        connMode   = "Bluetooth";
  int           connSetting = 2;               // mode choisi : 0 câble, 1 Bluetooth, 2 auto
  // Levier de boîte à lire (SET_VEHICLE « lsig » : « 7E1:223815 », vide = aucun). Pas gardé au
  // redémarrage : le backend le renvoie quand le boîtier annonce un lsig différent.
  String        leverSig;
  uint32_t      leverTx = 0;                   // en-tête CAN du calculateur de boîte
  std::vector<uint8_t> leverReq;               // requête de lecture (services 21, 22 seulement)
  // Contacteur de frein à lire (« bsig » : « 7E0:22XXXX:0:01 », vide = aucun), réglé sur la page
  // locale (/setup) ou par le backend. Gardé en mémoire permanente avec le VIN de la voiture.
  String        brakeSig;
  uint32_t      brakeTx = 0;
  std::vector<uint8_t> brakeReq;
  int8_t        brakeByte = -1;   // octet de la réponse (0 = premier après le DID) ; -1 = réponse brute seulement
  uint8_t       brakeMask = 0;
  int16_t       brakeVal  = -1;   // (octet & masque) pédale appuyée ; -1 = résultat non nul
};

// « 7E1 » + « 223815 » : en-tête (3 ou 8 chiffres hexadécimaux) et requête de 2 à 8 octets,
// lecture seule (services 21 et 22). Renvoie false si invalide (tx et req inchangés).
inline bool parseDidRequest(const String& txHex, const String& reqHex, uint32_t& tx, std::vector<uint8_t>& req) {
  if ((txHex.length() != 3 && txHex.length() != 8) || reqHex.length() < 4 || reqHex.length() > 16 || reqHex.length() % 2) return false;
  const String all = txHex + reqHex;
  for (unsigned i = 0; i < all.length(); i++) {
    if (!isHexadecimalDigit(all[i])) return false;
  }
  std::vector<uint8_t> bytes;
  for (unsigned i = 0; i < reqHex.length(); i += 2) bytes.push_back((uint8_t)strtoul(reqHex.substring(i, i + 2).c_str(), nullptr, 16));
  if (bytes[0] != 0x21 && bytes[0] != 0x22) return false;   // lecture seule
  tx = strtoul(txHex.c_str(), nullptr, 16);
  req = bytes;
  return true;
}

// Règle la lecture du levier : « 7E1:223815 » (voir parseDidRequest). Vide ou invalide = plus de
// lecture. Renvoie true si le réglage a changé.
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
  if (parseDidRequest(sig.substring(0, colon), sig.substring(colon + 1), st.leverTx, st.leverReq)) st.leverSig = sig;
  return true;
}

// Règle la lecture du contacteur de frein : « TX:REQ[:OCTET:MASQUE[:VALEUR]] », par exemple
//   « 7E0:22XXXX »         réponse brute seulement (pour trouver l'octet qui suit la pédale) ;
//   « 7E0:22XXXX:0:01 »    pédale appuyée quand le bit 01 du premier octet après le DID est à 1 ;
//   « 7E0:22XXXX:2:10:00 » pédale appuyée quand (3e octet & 10) vaut 00.
// OCTET en décimal (0 à 15), MASQUE et VALEUR en hexadécimal. Vide = plus de lecture.
// Renvoie false si invalide (réglage précédent gardé).
inline bool setBrakeSignal(OBDState& st, const String& s) {
  String sig = s;
  sig.trim();
  sig.toUpperCase();
  if (sig == st.brakeSig) return true;     // inchangé : la dernière lecture reste valable
  String p[5];
  uint8_t n = 0;
  int from = 0;
  while (sig.length()) {
    const int c = sig.indexOf(':', from);
    if (n == 5) return false;               // trop de parties
    p[n++] = sig.substring(from, c < 0 ? sig.length() : c);
    if (c < 0) break;
    from = c + 1;
  }
  uint32_t tx = 0;
  std::vector<uint8_t> req;
  int8_t byteIdx = -1;
  uint8_t mask = 0;
  int16_t val = -1;
  if (n) {
    if (n < 2 || n == 3 || !parseDidRequest(p[0], p[1], tx, req)) return false;
    if (n >= 4) {
      const String& b = p[2];
      if (b.length() < 1 || b.length() > 2 || !isDigit(b[0]) || (b.length() == 2 && !isDigit(b[1]))) return false;
      for (uint8_t k = 3; k < n; k++) {
        if (p[k].length() < 1 || p[k].length() > 2 || !isHexadecimalDigit(p[k][0]) ||
            (p[k].length() == 2 && !isHexadecimalDigit(p[k][1]))) return false;
      }
      byteIdx = (int8_t)b.toInt();
      mask = (uint8_t)strtoul(p[3].c_str(), nullptr, 16);
      if (byteIdx > 15 || mask == 0) return false;
      if (n == 5) val = (int16_t)(strtoul(p[4].c_str(), nullptr, 16) & mask);
    }
  }
  st.brakeSig = sig;
  st.brakeTx = tx;
  st.brakeReq = req;
  st.brakeByte = byteIdx;
  st.brakeMask = mask;
  st.brakeVal = val;
  st.live.brakeSt = 0;
  st.live.brakeData = "";
  st.live.brakeOn = -1;
  return true;
}
