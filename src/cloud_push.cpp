#include "cloud_push.h"
#include "config.h"
#include <WiFi.h>
#include <HTTPClient.h>

// ═══════════════════════════════════════════════════════════════
//  cloud_push.cpp — Envoi des données vers Supabase
// ═══════════════════════════════════════════════════════════════

void CloudPush::push(const OBDState& state) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[PUSH] WiFi non connecté — push ignoré");
    return;
  }

  String body = "{\"p_secret\":\"" + String(DEVICE_SECRET) + "\",\"p_data\":{";
  body += "\"rpm\":"    + String(state.live.rpm)              + ",";
  body += "\"speed\":"  + String(state.live.speed)            + ",";
  body += "\"temp\":"   + String(state.live.coolantTemp)      + ",";
  body += "\"volt\":"   + String(state.live.battVolt, 2)      + ",";
  body += "\"load\":"   + String(state.live.engineLoad)       + ",";
  body += "\"map\":"    + String(state.live.mapKpa)           + ",";
  body += "\"stft\":"   + String(state.live.stft, 1)         + ",";
  body += "\"ltft\":"   + String(state.live.ltft, 1)         + ",";
  body += "\"o2\":"     + String(state.live.o2Voltage, 3)    + ",";
  body += "\"maf\":"    + String(state.live.mafGrams, 1)     + ",";
  body += "\"fuel_level\":" + String(state.live.fuelLevel)   + ",";
  body += "\"make\":\""     + state.vehicle.make  + "\",";
  body += "\"model\":\""    + state.vehicle.model + "\",";
  body += "\"year\":\""     + state.vehicle.year  + "\",";
  body += "\"engine\":\""   + state.vehicle.engine + "\",";
  body += "\"protocol\":\"" + state.protocol + "\",";
  body += "\"dtc\":"    + state.dtcJson;
  body += "}}";

  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/rpc/push_obd_data";
  http.begin(url);
  http.addHeader("apikey",       SUPABASE_ANON);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  Serial.printf("[PUSH] Supabase → HTTP %d\n", code);
  if (code < 0) Serial.printf("[PUSH] Erreur: %s\n", http.errorToString(code).c_str());
  http.end();
}

// ─── POST /rest/v1/obd_diagnostics ───────────────────────────
void CloudPush::pushDiagnostic(const OBDState& state, const String& ts) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[DIAG] WiFi non connecté — pushDiagnostic ignoré");
    return;
  }

  String body = "{";
  body += "\"vin\":\""    + state.vehicle.vin    + "\",";
  body += "\"make\":\""   + state.vehicle.make   + "\",";
  body += "\"model\":\""  + state.vehicle.model  + "\",";
  body += "\"year\":\""   + state.vehicle.year   + "\",";
  body += "\"engine\":\"" + state.vehicle.engine + "\",";
  body += "\"dtc_codes\":" + state.dtcJson       + ",";
  body += "\"rpm\":"      + String(state.live.rpm)          + ",";
  body += "\"speed\":"    + String(state.live.speed)        + ",";
  body += "\"temp\":"     + String(state.live.coolantTemp)  + ",";
  body += "\"volt\":"     + String(state.live.battVolt, 2)  + ",";
  body += "\"cleared\":false,";
  body += "\"ts\":\"" + ts + "\"";
  body += "}";

  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/obd_diagnostics";
  http.begin(url);
  http.addHeader("apikey",       SUPABASE_ANON);
  http.addHeader("Authorization","Bearer " + String(SUPABASE_ANON));
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer",       "return=minimal");
  int code = http.POST(body);
  Serial.printf("[DIAG] pushDiagnostic → HTTP %d\n", code);
  if (code < 0) Serial.printf("[DIAG] Erreur: %s\n", http.errorToString(code).c_str());
  http.end();
}

// ─── PATCH /rest/v1/obd_diagnostics?id=eq.X ──────────────────
void CloudPush::clearDiagnostic(int id) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[DIAG] WiFi non connecté — clearDiagnostic ignoré");
    return;
  }

  String body = "{\"cleared\":true,\"cleared_at\":\"now()\"}";

  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/obd_diagnostics?id=eq." + String(id);
  http.begin(url);
  http.addHeader("apikey",       SUPABASE_ANON);
  http.addHeader("Authorization","Bearer " + String(SUPABASE_ANON));
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer",       "return=minimal");
  int code = http.PATCH(body);
  Serial.printf("[DIAG] clearDiagnostic(%d) → HTTP %d\n", id, code);
  if (code < 0) Serial.printf("[DIAG] Erreur: %s\n", http.errorToString(code).c_str());
  http.end();
}

// ─── GET /rest/v1/obd_diagnostics (50 derniers) ──────────────
String CloudPush::fetchHistory() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[DIAG] WiFi non connecté — fetchHistory ignoré");
    return "[]";
  }

  HTTPClient http;
  String url = String(SUPABASE_URL)
             + "/rest/v1/obd_diagnostics?select=*&order=created_at.desc&limit=50";
  http.begin(url);
  http.addHeader("apikey",       SUPABASE_ANON);
  http.addHeader("Authorization","Bearer " + String(SUPABASE_ANON));
  http.addHeader("Accept",       "application/json");
  int code = http.GET();
  Serial.printf("[DIAG] fetchHistory → HTTP %d\n", code);
  String payload = "[]";
  if (code == 200) {
    payload = http.getString();
  } else if (code < 0) {
    Serial.printf("[DIAG] Erreur: %s\n", http.errorToString(code).c_str());
  }
  http.end();
  return payload;
}
