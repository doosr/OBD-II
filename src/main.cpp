#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <HardwareSerial.h>
#include <Preferences.h>

#include "config.h"
#include "obd_data.h"
#include "history.h"
#include "elm327.h"
#include "obd_reader.h"
#include "dtc_scanner.h"
#include "web_server.h"
#include "cloud_push.h"
#include "backend_push.h"
#include <ArduinoJson.h>

// ═══════════════════════════════════════════════════════════════
//  main.cpp — ESP32 + SparkFun OBD-II UART (STN1110) / ELM327
//
//  1. Connexion à la voiture (UART SparkFun ou dongle Bluetooth)
//  2. Lecture des défauts sur tous les calculateurs (OBD + UDS)
//  3. Données live, moniteurs, freeze frame, VIN
//  4. Envoi : page web locale, WebSocket :81, backend Node, Supabase
// ═══════════════════════════════════════════════════════════════

HardwareSerial obdSerial(OBD_UART_NUM);
ELM327         elm(obdSerial);
OBDState       state;
DiagHistory    history;
CloudPush      cloud;
BackendPush    backend;
OBDReader      reader(elm);
DtcScanner     scanner(elm);
OBDWebServer   webServer(state, history, cloud);

unsigned long lastPush     = 0;
unsigned long lastRead     = 0;
unsigned long lastObdRetry = 0;
unsigned long lastDtcScan  = 0;
unsigned long lastWifiTry  = 0;
unsigned long obdRetryDelay = 5000;   // pause entre deux tentatives de connexion à la voiture
bool          dtcChanged   = false;   // force un envoi immédiat au backend
Preferences   prefs;                  // mémoire permanente (mode de connexion choisi)
int           pendingMode  = -1;      // changement de mode demandé par le site

static String uptimeStamp() {
  unsigned long s = millis() / 1000;
  char buf[32];
  snprintf(buf, sizeof(buf), "Uptime %02lu:%02lu:%02lu", (s / 3600) % 24, (s / 60) % 60, s % 60);
  return String(buf);
}

// ─── WiFi : client (box / téléphone) + point d'accès direct ──
static void connectWiFi() {
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("ESP32-OBD2", "12345678");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("\n[WiFi] Connexion à %s ", WIFI_SSID);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    delay(400);
    Serial.print('.');
  }
  if (MDNS.begin("esp32-obd")) MDNS.addService("http", "tcp", 80);

  Serial.println();
  if (WiFi.status() == WL_CONNECTED) Serial.printf("[WiFi] ✓ Réseau : http://%s\n", WiFi.localIP().toString().c_str());
  else                               Serial.println("[WiFi] ✗ Réseau distant indisponible");
  Serial.printf("[WiFi] ✓ Accès direct : Wi-Fi \"ESP32-OBD2\" (12345678) → http://%s\n",
                WiFi.softAPIP().toString().c_str());
  Serial.println("[WiFi] ✓ Nom d'hôte : http://esp32-obd.local");
  Serial.printf("[BACKEND] %s\n", backend.enabled() ? BACKEND_URL : "désactivé (BACKEND_URL vide dans config.h)");
}

// ─── Communication perdue (contact coupé, prise débranchée) ──
static void onObdLost() {
  Serial.println("[OBD] ✗ Communication perdue — reconnexion automatique");
  state.obdReady = false;
  state.ecuCount = 0;
  lastObdRetry = millis();
  dtcChanged = true;
}

// ─── Lecture complète des défauts + moniteurs ────────────────
static void runDiagnosticScan(const char* reason) {
  std::vector<DtcDetail> list;
  if (!scanner.scan(list)) {
    onObdLost();
    return;
  }

  const String codes = DtcScanner::codesJson(list);
  const bool changed = (codes != state.dtcJson);
  state.dtcDetails = list;
  state.dtcJson    = codes;

  state.readinessKnown = reader.readReadiness(state.systems, state.milOn, state.ecuDtcCount);
  if (!state.readinessKnown) reader.readSystemStatus(state.systems, state.dtcJson);

  if (changed) {
    dtcChanged = true;
    if (list.empty()) {
      state.freeze = FreezeFrame();
    } else {
      reader.readFreezeFrame(state.freeze);
      history.record(state, String(reason) + " — " + uptimeStamp());
      cloud.pushDiagnostic(state, reason);
    }
  }
  webServer.broadcastState(state);
}

// ─── Première connexion à la voiture ─────────────────────────
static void onObdConnected() {
  state.protocol   = elm.status().protocol;
  state.baud       = elm.status().baud;
  state.elmVersion = elm.status().elmVersion;
  state.connMode   = elm.getConnTypeName();
  state.live.battVolt = elm.status().voltage;

  state.ecuCount = scanner.discoverEcus();
  reader.detectSupportedPids();
  reader.readVIN(state.vehicle.vin);
  state.dtcJson = "";                  // force la détection de "nouveaux défauts"
  runDiagnosticScan("Connexion");
  if (!state.obdReady) return;
  lastDtcScan = millis();
  if (state.dtcDetails.empty()) {
    history.record(state, "Connexion — " + uptimeStamp());
    cloud.pushDiagnostic(state, "Connexion");
  }
}

// ─── Effacement réel (mode 04), appelé par la page web ou le backend ──
static bool clearDtcs(String& message) {
  if (!state.obdReady) {
    message = "Véhicule non connecté";
    return false;
  }
  // Trace avant effacement : les codes et le freeze frame vont disparaître
  history.record(state, "Avant effacement — " + uptimeStamp());
  cloud.pushDiagnostic(state, "Avant effacement");

  const bool ok = scanner.clear(message);
  if (ok) {
    history.markCleared();
    delay(500);
    runDiagnosticScan("Après effacement");
    lastDtcScan = millis();
  }
  return ok;
}

static void applyVehicle(const String& json) {
  JsonDocument doc;
  if (deserializeJson(doc, json) != DeserializationError::Ok) return;
  if (doc["make"].is<const char*>())   state.vehicle.make     = doc["make"].as<String>();
  if (doc["model"].is<const char*>())  state.vehicle.model    = doc["model"].as<String>();
  if (doc["year"].is<const char*>())   state.vehicle.year     = doc["year"].as<String>();
  if (doc["engine"].is<const char*>()) state.vehicle.engine   = doc["engine"].as<String>();
  if (doc["fuel"].is<const char*>())   state.vehicle.fuelType = doc["fuel"].as<String>();
  if (doc["cyl"].is<int>())            state.vehicle.cylinderCount = doc["cyl"].as<int>();
  // Le VIN lu dans la voiture reste prioritaire sur celui saisi dans l'application
  if (state.vehicle.vin.length() != 17 && doc["vin"].is<const char*>()) state.vehicle.vin = doc["vin"].as<String>();
  Serial.printf("[VEH] %s %s %s\n", state.vehicle.make.c_str(), state.vehicle.model.c_str(), state.vehicle.year.c_str());
}

// ─── Changement câble / Bluetooth / auto ─────────────────────
static void requestConnMode(int mode) {
  pendingMode = mode;   // exécuté dans loop(), hors du gestionnaire HTTP
}

static void applyConnMode(int mode) {
  Serial.printf("\n[OBD] ═══ Changement de connexion → %s ═══\n", ELM327::modeKey(mode));
  state.connSetting = mode;
  prefs.putUChar("mode", (uint8_t)mode);
  elm.setMode(mode);     // avant disconnect() : arrête le Bluetooth si on passe au câble
  elm.disconnect();
  state.obdReady = false;
  state.ecuCount = 0;
  state.connMode = (mode == OBD_MODE_UART) ? "UART" : "Bluetooth";
  webServer.broadcastState(state);

  if (mode != OBD_MODE_UART) backend.release();   // RAM pour le Bluetooth
  state.btError = "";
  state.obdReady = elm.begin(mode);
  state.obdHint = elm.status().hint;
  if (elm.lastBtError().length()) state.btError = elm.lastBtError();
  state.connMode = elm.getConnTypeName();
  state.live.battVolt = elm.status().voltage;
  if (state.obdReady) onObdConnected();
  lastObdRetry = millis();
  obdRetryDelay = 5000;
  dtcChanged = true;   // envoi immédiat du nouvel état au backend
  webServer.broadcastState(state);
}

static void runBackendCommands(const std::vector<BackendCommand>& commands) {
  for (const auto& c : commands) {
    const String& cmd = c.action;
    Serial.printf("[BACKEND] Commande reçue : %s\n", cmd.c_str());
    if (cmd == "SET_VEHICLE") {
      applyVehicle(c.payload);
    } else if (cmd == "SET_CONN_MODE") {
      JsonDocument doc;
      if (deserializeJson(doc, c.payload) == DeserializationError::Ok) {
        const int m = ELM327::modeFromKey(doc["mode"] | "");
        if (m >= 0) requestConnMode(m);
      }
    } else if (cmd == "CLEAR_DTC") {
      String msg;
      clearDtcs(msg);
    } else if (cmd == "RESCAN_DTC") {
      if (state.obdReady) {
        runDiagnosticScan("Rescan demandé");
        lastDtcScan = millis();
      }
    } else if (cmd == "REBOOT") {
      delay(200);
      ESP.restart();
    }
  }
}

// ─── SETUP ───────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== ESP32 OBD-II — SparkFun OBD-II UART / ELM327 ===");

  state.vehicle.make   = "Inconnu";
  state.vehicle.model  = "Inconnu";
  state.vehicle.year   = "—";
  state.vehicle.engine = "—";

  // WiFi + page web d'abord : l'interface répond pendant la recherche de la voiture
  connectWiFi();
  webServer.setClearHandler(clearDtcs);
  webServer.setModeHandler(requestConnMode);

  // Mode de connexion mémorisé (choisi sur le site), sinon celui de config.h
  prefs.begin("obd", false);
  int savedMode = prefs.getUChar("mode", OBD_ACTIVE_MODE);
  if (savedMode < OBD_MODE_UART || savedMode > OBD_MODE_AUTO) savedMode = OBD_ACTIVE_MODE;
  // Plantage pendant le démarrage du Bluetooth au démarrage précédent : retour au câble
  if (prefs.getBool("bt_try", false)) {
    prefs.putBool("bt_try", false);
    savedMode = OBD_MODE_UART;
    prefs.putUChar("mode", OBD_MODE_UART);
    state.btError = "Le Bluetooth a fait redémarrer l'ESP32 (mémoire) : retour automatique au câble";
    Serial.println("[OBD] ⚠ " + state.btError);
  }
  Serial.printf("[RAM] Libre au démarrage : %u o\n", (unsigned)ESP.getFreeHeap());
  state.connSetting = savedMode;
  scanner.setUdsEnabled(OBD_UDS_SCAN != 0);
  webServer.begin();

  obdSerial.begin(9600, SERIAL_8N1, OBD_RX_PIN, OBD_TX_PIN);
  delay(300);
  // La recherche de la voiture peut durer longtemps (Bluetooth, vitesses UART) :
  // elle se fait dans loop(), après un premier envoi de l'état vers Render.
  elm.setMode(state.connSetting);
  state.obdReady = false;
  state.connMode = (state.connSetting == OBD_MODE_UART) ? "UART" : "Bluetooth";
  obdRetryDelay = 3000;
  lastObdRetry = millis();
}

// ─── LOOP ────────────────────────────────────────────────────
void loop() {
  webServer.handle();

  if (pendingMode >= 0) {
    const int m = pendingMode;
    pendingMode = -1;
    applyConnMode(m);
  }
  const unsigned long now = millis();

  // Envoi au backend Node (+ commandes en retour) — avant la reconnexion, qui peut bloquer
  const unsigned long interval = state.obdReady ? BACKEND_PUSH_MS : BACKEND_IDLE_PUSH_MS;
  if (backend.due(dtcChanged, interval)) {
    std::vector<BackendCommand> commands;
    if (backend.push(webServer.stateJson(), commands)) {
      dtcChanged = false;
      runBackendCommands(commands);
    }
  }

  // Reconnexion (contact mis après le démarrage de l'ESP32, prise rebranchée…).
  // Un essai peut bloquer longtemps (recherche Bluetooth, balayage des vitesses UART) :
  // la pause entre deux essais grandit de 5 s à 30 s pour laisser vivre la page web
  // et l'envoi vers Render quand aucune voiture n'est branchée.
  if (!state.obdReady && pendingMode < 0 && millis() - lastObdRetry >= obdRetryDelay) {
    if (state.connSetting != OBD_MODE_UART) backend.release();   // RAM pour le Bluetooth
    state.obdReady = elm.retryConnection();
    state.obdHint = elm.status().hint;
    if (state.connSetting != OBD_MODE_UART) state.btError = elm.lastBtError();
    state.connMode = elm.getConnTypeName();
    state.live.battVolt = elm.status().voltage;
    if (state.obdReady) {
      obdRetryDelay = 5000;
      onObdConnected();
    } else {
      // Bluetooth : une recherche bloque ~15 s, on espace davantage les essais
      const bool bt = state.connSetting != OBD_MODE_UART;
      obdRetryDelay = min(bt ? 60000UL : 30000UL, obdRetryDelay + (bt ? 15000UL : 5000UL));
      Serial.printf("[OBD] Voiture non détectée — nouvel essai dans %lu s\n", obdRetryDelay / 1000);
    }
    lastObdRetry = millis();
    webServer.broadcastState(state);
  }

  // Données live
  if (state.obdReady && now - lastRead >= LIVE_REFRESH_MS) {
    lastRead = now;
    reader.readLiveData(state.live);
    webServer.broadcastState(state);
  }

  // Relecture complète des défauts
  if (state.obdReady && now - lastDtcScan >= DTC_RESCAN_MS) {
    lastDtcScan = now;
    runDiagnosticScan("Nouveaux défauts");
  }

  // Wi-Fi Internet perdu ou absent au démarrage (partage de connexion activé plus tard)
  if (WiFi.status() != WL_CONNECTED && now - lastWifiTry >= 30000) {
    lastWifiTry = now;
    Serial.printf("[WiFi] Nouvel essai de connexion à %s…\n", WIFI_SSID);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }

  // Supabase (historique cloud direct)
  if (now - lastPush >= PUSH_INTERVAL_MS) {
    lastPush = now;
    cloud.push(state);
  }

  delay(2);
}
