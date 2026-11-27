#pragma once
#include <Arduino.h>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  dtc_lookup.h — Base de données DTC universelle (SAE J2012)
//  Couvre : P0xxx, P1xxx, P2xxx, P3xxx
//           C0xxx, B0xxx, U0xxx
// ═══════════════════════════════════════════════════════════════

String getDtcDescription(const String& code);
String getDtcSeverity(const String& code);
String getDtcSystem(const String& code);

// parseDtcEntry avec connaissance du constructeur (pour P1xxx)
DtcEntry parseDtcEntry(const String& code, const String& make = "");
