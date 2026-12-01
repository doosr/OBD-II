#include "backend_push.h"
#include "config.h"
#include <ArduinoJson.h>
#include <WiFi.h>

// ═══════════════════════════════════════════════════════════════
//  backend_push.cpp — Envoi direct ESP32 → backend Node
// ═══════════════════════════════════════════════════════════════

void BackendPush::release() {
  _http.end();
  _tls.stop();
  _plain.stop();
}

bool BackendPush::enabled() const {
  return strlen(BACKEND_URL) > 0;
}

bool BackendPush::due(bool force, unsigned long intervalMs) {
  if (!enabled() || WiFi.status() != WL_CONNECTED) return false;
  const unsigned long now = millis();
  if (_retryAt != 0 && (long)(now - _retryAt) < 0) return false;   // en pause après un échec
  if (force) return true;
  return _last == 0 || now - _last >= intervalMs;
}

bool BackendPush::push(const String& stateJson, std::vector<BackendCommand>& commands) {
  commands.clear();
  if (!enabled() || WiFi.status() != WL_CONNECTED) return false;

  const String url = String(BACKEND_URL) + "/api/obd/ingest";
  const bool https = url.startsWith("https://");

  _http.setReuse(true);                  // garde la connexion (TLS coûteux sur ESP32)
  _http.setConnectTimeout(3000);
  _http.setTimeout(4000);
  bool began;
  if (https) {
    if (!_tlsReady) {
      // Pas de vérification du certificat (simple). Pour la production : _tls.setCACert(...)
      _tls.setInsecure();
      _tlsReady = true;
    }
    began = _http.begin(_tls, url);
  } else {
    began = _http.begin(_plain, url);
  }
  if (!began) return false;

  _http.addHeader("Content-Type", "application/json");
  _http.addHeader("x-device-secret", DEVICE_SECRET);

  // Ajoute "source":"esp32" au JSON d'état
  String body = stateJson;
  int end = body.lastIndexOf('}');
  if (end > 0) body = body.substring(0, end) + ",\"source\":\"esp32\"}";

  const int code = _http.POST(body);
  _last = millis();

  if (code == 200) {
    JsonDocument doc;
    if (deserializeJson(doc, _http.getString()) == DeserializationError::Ok) {
      for (JsonObject c : doc["commands"].as<JsonArray>()) {
        BackendCommand cmd;
        cmd.action = c["action"] | "";
        if (!c["payload"].isNull()) serializeJson(c["payload"], cmd.payload);
        if (cmd.action.length()) commands.push_back(cmd);
      }
    }
    if (_failures > 0) Serial.println("[BACKEND] ✓ Connexion rétablie");
    _failures = 0;
    _retryAt = 0;
    _http.end();
    return true;
  }

  _failures++;
  const unsigned long pause = min(60000UL, 5000UL * (unsigned long)_failures);
  _retryAt = millis() + pause;
  // Mémoire libre affichée : Bluetooth + HTTPS peuvent manquer de RAM sur ESP32
  Serial.printf("[BACKEND] ✗ HTTP %d (%s) — nouvel essai dans %lu s (RAM libre %u o, bloc max %u o)\n", code,
                code < 0 ? _http.errorToString(code).c_str() : "réponse serveur", pause / 1000,
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
  _http.end();
  return false;
}
