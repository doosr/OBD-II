#pragma once
#include <Arduino.h>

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
  int rpm   = 0;
  int speed = 0;
  int temp  = 0;
  int load  = 0;
};

struct SystemStatus {
  bool misfireOk  = true;
  bool catalystOk = true;
  bool o2Ok       = true;
  bool egrOk      = true;
  bool evapOk     = true;
  bool airOk      = true;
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
  String        dtcJson    = "[]";   // JSON array des codes bruts
  bool          obdReady   = false;
  String        protocol   = "—";
  int           baud       = 0;
  String        elmVersion = "—";
  String        connMode   = "Bluetooth";
};
