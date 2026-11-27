#pragma once
#include <Arduino.h>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  cloud_push.h — Envoi des données vers Supabase
// ═══════════════════════════════════════════════════════════════

class CloudPush {
public:
  void push(const OBDState& state);
  void pushDiagnostic(const OBDState& state, const String& ts);
  void clearDiagnostic(int id);
  String fetchHistory();
};
