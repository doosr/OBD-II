#pragma once
#include <Arduino.h>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  vehicle_dtc.h — Codes P1xxx spécifiques par constructeur
//  + Accès à tous les codes supportés par un véhicule donné
// ═══════════════════════════════════════════════════════════════

struct MfrDtcRecord {
  const char* code;
  const char* desc;
  const char* severity;
  const char* system;
};

// Retourne la description d'un code P1 selon le constructeur
String getMfrDtcDescription(const String& make, const String& code);
String getMfrDtcSeverity(const String& make, const String& code);
String getMfrDtcSystem(const String& make, const String& code);

// Retourne le nombre de codes P1 connus pour ce constructeur
int    getMfrDtcCount(const String& make);

// Retourne tous les codes P1 connus pour ce constructeur (JSON array)
String getAllMfrDtcJson(const String& make);
