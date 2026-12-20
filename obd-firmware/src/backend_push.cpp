#include "backend_push.h"

#if ENABLE_BACKEND_PUSH   // sinon : rien n'est compilé (voir config.h)

#include <ArduinoJson.h>
#include <WiFi.h>

// ═══════════════════════════════════════════════════════════════
//  backend_push.cpp — Envoi direct ESP32 → backend Node
// ═══════════════════════════════════════════════════════════════

void BackendPush::closeConnection() {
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
  const unsigned long retryAt = _retryAt;
  if (retryAt != 0 && (long)(now - retryAt) < 0) return false;   // en pause après un échec
  if (force) return true;
  return _last == 0 || now - _last >= intervalMs;
}

void BackendPush::submitState(const String& stateJson) {
  _last = millis();
  // Ajoute "source":"esp32" au JSON d'état
  String body = stateJson;
  const int end = body.lastIndexOf('}');
  if (end > 0) body = body.substring(0, end) + ",\"source\":\"esp32\"}";
  submit(std::move(body));
}

bool BackendPush::takeCommands(std::vector<BackendCommand>& out) {
  out.clear();
  if (!lock()) return false;
  out.swap(_commands);
  unlock();
  return !out.empty();
}

void BackendPush::send(const String& body) {
  if (WiFi.status() != WL_CONNECTED) return;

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
      _tls.setHandshakeTimeout(PUSH_TLS_HANDSHAKE_S);
      _tlsReady = true;
    }
    began = _http.begin(_tls, url);
  } else {
    began = _http.begin(_plain, url);
  }
  if (!began) return;

  _http.addHeader("Content-Type", "application/json");
  _http.addHeader("x-device-secret", BACKEND_DEVICE_SECRET);

  const int code = _http.POST((uint8_t*)body.c_str(), body.length());

  if (code == 200) {
    JsonDocument doc;
    std::vector<BackendCommand> received;
    if (deserializeJson(doc, _http.getString()) == DeserializationError::Ok) {
      for (JsonObject c : doc["commands"].as<JsonArray>()) {
        BackendCommand cmd;
        cmd.action = c["action"] | "";
        if (!c["payload"].isNull()) serializeJson(c["payload"], cmd.payload);
        if (cmd.action.length()) received.push_back(cmd);
      }
    }
    if (!received.empty() && lock()) {
      for (auto& c : received) _commands.push_back(c);
      unlock();
    }
    if (_failures > 0) Serial.println("[BACKEND] ✓ Connexion rétablie");
    _failures = 0;
    _retryAt = 0;
    _http.end();
    return;
  }

  _failures++;
  const unsigned long pause = min(60000UL, 5000UL * (unsigned long)_failures);
  _retryAt = millis() + pause;
  // Mémoire libre affichée : plusieurs connexions HTTPS peuvent manquer de RAM sur ESP32
  Serial.printf("[BACKEND] ✗ HTTP %d (%s) — nouvel essai dans %lu s (RAM libre %u o, bloc max %u o)\n", code,
                code < 0 ? _http.errorToString(code).c_str() : "réponse serveur", pause / 1000,
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
  closeConnection();   // réponse d'erreur non lue : on repart d'une connexion propre
}

#endif  // ENABLE_BACKEND_PUSH
