#include "cloud_push.h"
#include "config.h"
#include <ArduinoJson.h>
#include <WiFi.h>

// ═══════════════════════════════════════════════════════════════
//  cloud_push.cpp — Envoi vers Warsha (Supabase rpc/push_obd_data)
// ═══════════════════════════════════════════════════════════════

// Arrondi à la résolution du capteur (ex. papillon : 18.039215 → 18.0)
static double rounded(float v, int decimals) {
  double p = 1.0;
  for (int i = 0; i < decimals; i++) p *= 10.0;
  return round((double)v * p) / p;
}

// Nom court du protocole (ATDPN), comme le simulateur Warsha : "CAN 11b/500k", "KWP2000 fast"
static String protocolLabel(const OBDState& s) {
  switch (s.protoNum) {
    case 1:   return "J1850 PWM";
    case 2:   return "J1850 VPW";
    case 3:   return "ISO 9141-2";
    case 4:   return "KWP2000 slow";
    case 5:   return "KWP2000 fast";
    case 6:   return "CAN 11b/500k";
    case 7:   return "CAN 29b/500k";
    case 8:   return "CAN 11b/250k";
    case 9:   return "CAN 29b/250k";
    case 0xA: return "SAE J1939";
    default: break;
  }
  // Nom de config.h sans la précision entre parenthèses : "CAN 11b/500k (Récent)" → "CAN 11b/500k"
  String p = s.protocol;
  const int paren = p.indexOf(" (");
  if (paren > 0) p = p.substring(0, paren);
  return (p.length() == 0 || p == "—") ? String() : p;
}

// Saisie sur le boîtier ; vide ou "—" devient "Inconnu", que Warsha ignore
static String typed(const String& v) {
  return (v.length() == 0 || v == "—") ? String("Inconnu") : v;
}

String CloudPush::buildBody(const OBDState& s, bool obdReady) {
  JsonDocument doc;
  doc["p_secret"] = DEVICE_SECRET;
  JsonObject d = doc["p_data"].to<JsonObject>();

  auto put = [&](const char* k, float v, int decimals) {
    if (isnan(v) || isinf(v)) d[k] = nullptr;
    else                      d[k] = rounded(v, decimals);
  };
  // Groupe rapide (lu juste avant cet envoi)
  put("rpm",   s.live.rpm,        0);
  put("speed", s.live.speed,      0);
  put("tps",   s.live.throttle,   1);
  put("load",  s.live.engineLoad, 1);
  put("maf",   s.live.mafGrams,   2);
  // Groupe lent (dernière lecture lente, null si elle a échoué)
  put("temp",         s.live.coolantTemp,  0);
  put("volt",         s.live.battVolt,     2);
  put("map",          s.live.mapKpa,       0);
  put("ign",          s.live.ignTiming,    1);
  put("stft",         s.live.stft,         1);
  put("ltft",         s.live.ltft,         1);
  put("o2",           s.live.o2Voltage,    3);
  put("fuel_level",   s.live.fuelLevel,    1);
  put("oil_temp",     s.live.oilTemp,      0);
  put("ambient_temp", s.live.ambientTemp,  0);
  put("fuel_rail",    s.live.fuelRailPres, 1);
  // Freeze frame (mode 02, trame 00)
  put("ff_rpm",  s.freeze.rpm,   0);
  put("ff_spd",  s.freeze.speed, 0);
  put("ff_tmp",  s.freeze.temp,  0);
  put("ff_load", s.freeze.load,  1);

  // Moniteurs : true = OK, false = défaut
  d["sys_mis"]   = s.systems.misfireOk;
  d["sys_cat"]   = s.systems.catalystOk;
  d["sys_o2"]    = s.systems.o2Ok;
  d["sys_egr"]   = s.systems.egrOk;
  d["obd_ready"] = obdReady;

  // Toujours un tableau, même vide : "dtc": null ferait refuser tout l'envoi
  JsonArray dtc = d["dtc"].to<JsonArray>();
  for (const auto& c : s.dtcCodes) dtc.add(c);

  // VIN lu dans la voiture uniquement (un VIN saisi à la main ne prouve pas le véhicule)
  if (s.ecuVin.length() == 17) d["vin"] = s.ecuVin;
  else                         d["vin"] = nullptr;

  const String proto = protocolLabel(s);
  if (proto.length()) d["protocol"] = proto;
  else                d["protocol"] = nullptr;

  d["make"]   = typed(s.vehicle.make);
  d["model"]  = typed(s.vehicle.model);
  d["year"]   = typed(s.vehicle.year);
  d["engine"] = typed(s.vehicle.engine);

  // Heure Unix (ms) de la lecture rapide ; null tant que l'horloge NTP n'est pas réglée
  if (s.fastReadAtMs > 0) d["ts"] = s.fastReadAtMs;
  else                    d["ts"] = nullptr;

  String body;
  serializeJson(doc, body);
  return body;
}

void CloudPush::closeConnection() {
  _http.end();
  _tls.stop();
}

void CloudPush::send(const String& body) {
  const unsigned long now = millis();
  const bool logErr = (now - _lastErrLogAt >= 30000UL);   // même erreur : au plus une fois par 30 s

  if (strlen(DEVICE_SECRET) == 0) {
    if (logErr) { Serial.println("[PUSH] ✗ DEVICE_SECRET vide dans include/secrets.h — rien n'est envoyé"); _lastErrLogAt = now; }
    return;
  }
  if (WiFi.status() != WL_CONNECTED) {
    // Lecture abandonnée : jamais mise en file
    if (logErr) { Serial.println("[PUSH] ✗ Wi-Fi Internet absent — lectures abandonnées"); _lastErrLogAt = now; }
    _lastCode = -1;
    return;
  }

  if (!_tlsReady) {
    // Pas de vérification du certificat (comme l'envoi d'origine). Production : _tls.setCACert(...)
    _tls.setInsecure();
    _tls.setHandshakeTimeout(PUSH_TLS_HANDSHAKE_S);
    _tlsReady = true;
  }
  _http.setReuse(true);                         // garde la connexion : la poignée TLS coûte ~1 s
  _http.setConnectTimeout(PUSH_HTTP_TIMEOUT_MS);
  _http.setTimeout(PUSH_HTTP_TIMEOUT_MS);

  const unsigned long t0 = millis();
  if (!_http.begin(_tls, String(SUPABASE_URL) + "/rest/v1/rpc/push_obd_data")) {
    Serial.println("[PUSH] ✗ URL Supabase invalide");
    return;
  }
  _http.addHeader("apikey", SUPABASE_ANON);
  _http.addHeader("Authorization", String("Bearer ") + SUPABASE_ANON);
  _http.addHeader("Content-Type", "application/json");

  const int code = _http.POST((uint8_t*)body.c_str(), body.length());
  const unsigned long ms = millis() - t0;
  const uint32_t replaced = takeReplacedCount();

  if (code == 200 || code == 204) {
    // Lire la réponse jusqu'au bout : la connexion gardée ouverte doit rester propre
    // (WiFiClientSecure::flush() ne vide rien)
    if (code == 200) _http.getString();
    if (_lastCode != code && _lastCode != 0 && _lastCode != 200 && _lastCode != 204) {
      Serial.println("[PUSH] ✓ Envois Warsha rétablis");
    }
    Serial.printf("[PUSH] ✓ HTTP %d en %lu ms%s\n", code, ms,
                  replaced ? (String(" — ") + replaced + " lecture(s) remplacée(s), réseau lent").c_str() : "");
    _lastCode = code;
    _http.end();                                 // connexion gardée ouverte (setReuse)
    return;
  }

  if (code > 0) {
    const String resp = _http.getString();
    _http.end();
    if (logErr || code != _lastCode) {
      if (resp.indexOf("Unknown device secret") >= 0) {
        Serial.println("[PUSH] ✗ HTTP 400 : DEVICE_SECRET inconnu de Warsha (include/secrets.h)");
      } else {
        Serial.printf("[PUSH] ✗ HTTP %d — corps refusé : %s\n", code, resp.c_str());
        Serial.println("[PUSH]   Corps envoyé : " + body);
      }
      _lastErrLogAt = now;
    }
    _lastCode = code;
    return;
  }

  // Erreur réseau : lecture abandonnée, connexion refaite au prochain envoi
  if (logErr || code != _lastCode) {
    Serial.printf("[PUSH] ✗ Réseau : %s (%lu ms) — lecture abandonnée (RAM libre %u o, bloc max %u o)\n",
                  _http.errorToString(code).c_str(), ms,
                  (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
    _lastErrLogAt = now;
  }
  _lastCode = code;
  closeConnection();
}
