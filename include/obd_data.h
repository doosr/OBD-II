#pragma once
#include <Arduino.h>
#include <vector>

// ═══════════════════════════════════════════════════════════════
//  obd_data.h — Structures de données OBD-II
// ═══════════════════════════════════════════════════════════════

struct LiveData {
  int    rpm         = 0;
  int    speed       = 0;    // km/h
  int    coolantTemp = 0;    // °C
  float  battVolt    = 0.0;  // V
  int    engineLoad  = 0;    // %
  int    throttle    = 0;    // %
  int    mapKpa      = 0;    // kPa
  float  stft        = 0.0;  // %
  float  ltft        = 0.0;  // %
  float  o2Voltage   = 0.0;  // V
  int    ignTiming   = 0;    // °
  float  mafGrams    = 0.0;  // g/s
  int    fuelLevel   = 0;    // %
  int    ambientTemp = 0;    // °C
  int    oilTemp     = 0;    // °C
  int    fuelRailPres = 0;   // kPa
  float  evapPurge   = 0.0;  // %
};

struct FreezeFrame {
  int    rpm   = 0;
  int    speed = 0;
  int    temp  = 0;
  int    load  = 0;
  String dtc;        // code qui a déclenché l'enregistrement (mode 02 PID 02)
  bool   valid = false;
};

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
};

struct OBDState {
  LiveData      live;
  FreezeFrame   freeze;
  SystemStatus  systems;
  VehicleProfile vehicle;
  String        dtcJson    = "[]";   // JSON array des codes bruts (historique, cloud)
  std::vector<DtcDetail> dtcDetails; // détail par code : statut, calculateur, source
  bool          milOn      = false;  // voyant moteur allumé (mode 01 PID 01)
  int           ecuDtcCount = 0;     // nb de DTC annoncés par le calculateur (PID 01)
  int           ecuCount   = 0;      // nb de calculateurs OBD qui répondent
  String        btError;             // problème Bluetooth à signaler au site (mémoire, plantage)
  String        obdHint;             // pourquoi la voiture ne répond pas (ex. ligne K occupée)
  bool          readinessKnown = false;
  bool          obdReady   = false;
  String        protocol   = "—";
  int           baud       = 0;
  String        elmVersion = "—";
  String        connMode   = "Bluetooth";
  int           connSetting = 2;               // mode choisi : 0 câble, 1 Bluetooth, 2 auto
};
