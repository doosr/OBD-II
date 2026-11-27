#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <HardwareSerial.h>

#include "config.h"
#include "obd_data.h"
#include "history.h"
#include "elm327.h"
#include "obd_reader.h"
#include "web_server.h"
#include "cloud_push.h"

// ═══════════════════════════════════════════════════════════════
//  main.cpp — Point d'entrée principal
//  Projet : ESP32 + SparkFun OBD-II UART — Dashboard universel
// ═══════════════════════════════════════════════════════════════

// ─── Instances globales ───────────────────────────────────────
HardwareSerial obdSerial(OBD_UART_NUM);
ELM327         elm(obdSerial);
OBDState       state;
DiagHistory    history;
CloudPush      cloud;
OBDReader      reader(elm);
OBDWebServer   webServer(state, history, cloud);

unsigned long lastPush = 0;
unsigned long lastRead = 0;
unsigned long lastObdRetry = 0;
unsigned long lastDtcScan = 0;         // Rescan DTC périodique
#define DTC_RESCAN_MS 60000UL          // 60 secondes entre chaque scan DTC complet

// ─── Connexion WiFi (Mode Hybride : Client STA + Point d'Accès AP) ───
static void connectWiFi() {
  // Mode combiné : se connecte à votre box/téléphone ET crée son propre Wi-Fi direct
  WiFi.mode(WIFI_AP_STA);

  // 1. Création du Point d'accès Wi-Fi direct (IP fixe 192.168.4.1)
  WiFi.softAP("ESP32-OBD2", "12345678");

  // 2. Connexion au réseau distant (téléphone OPPO ou box)
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("\n[WiFi] Connexion au réseau : ");
  Serial.println(WIFI_SSID);

  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 40) {
    delay(400);
    Serial.print("■");
    tries++;
    yield();
  }

  String ipSta = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : "Non connecté";
  String ipAp  = WiFi.softAPIP().toString();

  // 3. Démarrage mDNS pour accès via nom : http://esp32-obd.local
  if (MDNS.begin("esp32-obd")) {
    MDNS.addService("http", "tcp", 80);
  }

  Serial.println("\n");
  Serial.println("╔════════════════════════════════════════════════════════════════════════╗");
  Serial.println("║                ✓ ESP32 DISPONIBLE SUR 2 RESEAUX                        ║");
  Serial.println("╠════════════════════════════════════════════════════════════════════════╣");
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf( "║  [Réseau %s]       : http://%-32s ║\n", WIFI_SSID, ipSta.c_str());
  } else {
    Serial.println("║  [Réseau distant]        : ✗ Échec de connexion (vérifier mot de passe)║");
  }
  Serial.println("║                                                                        ║");
  Serial.printf( "║  ★ ACCÈS DIRECT GARANTI  : http://%-32s ║\n", ipAp.c_str());
  Serial.println("║    1. Connectez votre PC/Tél au Wi-Fi : ESP32-OBD2                     ║");
  Serial.println("║    2. Mot de passe Wi-Fi             : 12345678                        ║");
  Serial.printf( "║    3. Ouvrez dans le navigateur      : http://%-24s ║\n", ipAp.c_str());
  Serial.println("║                                                                        ║");
  Serial.println("║  ★ OU PAR NOM D'HÔTE     : http://esp32-obd.local                      ║");
  Serial.println("╚════════════════════════════════════════════════════════════════════════╝");
  Serial.println();
}

// ─── SETUP ───────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n========================================");
  Serial.println("   ESP32 + SparkFun OBD-II UART");
  Serial.println("   Dashboard diagnostics universel");
  Serial.println("========================================");

  // 1. Initialisation UART OBD
  obdSerial.begin(9600, SERIAL_8N1, OBD_RX_PIN, OBD_TX_PIN);
  delay(300);

  // 2. Init ELM327 (Bluetooth direct vers 01:23:45:67:89:BA avec fallback UART)
  state.connMode = elm.getConnTypeName();
  state.obdReady = elm.begin(OBD_ACTIVE_MODE);
  state.live.battVolt = elm.status().voltage;

  if (state.obdReady) {
    state.protocol   = elm.status().protocol;
    state.baud       = elm.status().baud;
    state.elmVersion = elm.status().elmVersion;
    state.connMode   = elm.getConnTypeName();

    // 3. Lecture DTC initiale
    reader.readDTC(state.dtcJson);
    // 4. Lecture du numéro de châssis VIN (Mode 09)
    reader.readVIN(state.vehicle.vin);
    // 5. Statut systèmes depuis DTC
    reader.readSystemStatus(state.systems, state.dtcJson);
    // 6. Freeze Frame
    reader.readFreezeFrame(state.freeze);
  }

  // Profil véhicule par défaut (peut être modifié via /setup)
  state.vehicle.make  = "Inconnu";
  state.vehicle.model = "Inconnu";
  state.vehicle.year  = "—";
  state.vehicle.engine = "—";

  // 6. WiFi (Hybride STA + AP)
  connectWiFi();

  // 7. Serveur HTTP
  webServer.begin();

  Serial.println("============================================================");
  Serial.printf("[INFO] 🌐 Dashboard (Réseau) : http://%s\n", WiFi.localIP().toString().c_str());
  Serial.printf("[INFO] 🌐 Dashboard (Direct) : http://%s\n", WiFi.softAPIP().toString().c_str());
  Serial.println("[INFO] 🌐 Dashboard (Nom)    : http://esp32-obd.local");
  Serial.println("============================================================");
}

// ─── LOOP ────────────────────────────────────────────────────
void loop() {
  // Serveur HTTP (toujours prioritaire pour répondre vite)
  webServer.handle();

  // Si l'OBD n'est pas encore prêt (ex: contact voiture mis après allumage de l'ESP32)
  if (!state.obdReady && (millis() - lastObdRetry >= 5000)) {
    lastObdRetry = millis();

    state.obdReady = elm.retryConnection();
    state.connMode = elm.getConnTypeName();
    state.live.battVolt = elm.status().voltage;

    if (state.obdReady) {
      state.protocol   = elm.status().protocol;
      state.baud       = elm.status().baud;
      state.elmVersion = elm.status().elmVersion;
      state.connMode   = elm.getConnTypeName();
      state.live.battVolt = elm.status().voltage;
      
      // Lecture immédiate des DTC dès détection de la voiture
      reader.readDTC(state.dtcJson);
      reader.readVIN(state.vehicle.vin);
      reader.readSystemStatus(state.systems, state.dtcJson);
      reader.readFreezeFrame(state.freeze);
      history.record(state, "Connexion");
      cloud.pushDiagnostic(state, "Connexion");
      webServer.broadcastState(state);
    } else {
      webServer.broadcastState(state);
    }
  }

  // Lecture données OBD en direct (cadencée toutes les 1500ms pour ne pas saturer l'UART)
  if (state.obdReady && (millis() - lastRead >= LIVE_REFRESH_MS)) {
    lastRead = millis();
    reader.readLiveData(state.live);
    reader.readSystemStatus(state.systems, state.dtcJson);
    webServer.broadcastState(state);
  }

  // ─── Rescan DTC toutes les 10s (détecte les pannes en temps réel) ───
  if (state.obdReady && (millis() - lastDtcScan >= DTC_RESCAN_MS)) {
    lastDtcScan = millis();
    reader.readDTC(state.dtcJson);
    reader.readSystemStatus(state.systems, state.dtcJson);
    webServer.broadcastState(state);
  }

  // Push cloud Supabase toutes les PUSH_INTERVAL_MS
  if (millis() - lastPush >= PUSH_INTERVAL_MS) {
    lastPush = millis();
    cloud.push(state);
  }

  yield();
  delay(2);
}
