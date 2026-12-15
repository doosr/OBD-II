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
  // Signal de marche arrière (identifiant constructeur réglé par le backend) : réponse brute en
  // hexadécimal, décodée par le backend. revSt : 0 non lu, 1 lu, 2 refusé, 3 pas de réponse, 4 impossible
  uint8_t revSt       = 0;
  String  revData;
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

// Un PID de la boucle « tous les PID » : dernière réponse brute (octets après 41 PID)
struct RawPid {
  uint8_t pid  = 0;
  uint8_t len  = 0;    // 0 = pas encore lu
  uint8_t seq  = 0;    // +1 à chaque lecture réussie : le backend sait si la valeur est nouvelle
  uint8_t miss = 0;    // échecs de suite ; 3 = plus demandé jusqu'à la prochaine connexion
  uint8_t d[16] = {0};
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
  // Signal de marche arrière à lire (SET_VEHICLE "rsig" : « 7E0:221E12 », vide = aucun).
  // Pas gardé au redémarrage : le backend le renvoie quand il voit rsig différent.
  String        revSig;
  uint32_t      revTx = 0;                     // en-tête CAN du calculateur
  std::vector<uint8_t> revReq;                 // requête de lecture (services 01, 1A, 21, 22)
  // Tous les PID annoncés (page « Tous les PID ») : lus en boucle, envoyés bruts au backend seulement
  std::vector<RawPid> allPids;
  String        pidsSup;                       // PID annoncés (OBDReader::supportedHex), vide = inconnus
};
