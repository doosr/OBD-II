#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <HardwareSerial.h>
#include <Preferences.h>
#include <sys/time.h>
#include <time.h>

#include "config.h"
#include "obd_data.h"
#include "history.h"
#include "elm327.h"
#include "obd_reader.h"
#include "dtc_scanner.h"
#include "web_server.h"
#include "cloud_push.h"
#include "backend_push.h"
#include "eco_drive.h"
#include "brake.h"
#include "vin_decode.h"
#include <ArduinoJson.h>

// ═══════════════════════════════════════════════════════════════
//  main.cpp — ESP32 + SparkFun OBD-II UART (STN1110) / ELM327
//
//  1. Connexion à la voiture (UART SparkFun ou dongle Bluetooth)
//  2. Lecture des défauts sur tous les calculateurs (OBD + UDS)
//  3. Moteur tournant : groupe rapide lu et envoyé à Warsha chaque seconde,
//     groupe lent relu toutes les 10 s, défauts toutes les 60 s
//  4. Envoi : page web locale, WebSocket :81, backend Node (application web),
//     Warsha (Supabase). Backend et Warsha ont chacun leur tâche réseau.
//
//  États :
//    obdReady = false               → recherche de la voiture (contact coupé)
//    obdReady, !engineRunning       → contact mis, moteur arrêté : valeurs lues toutes
//                                     les 2 s pour la page locale et le backend ;
//                                     rien n'est envoyé à Warsha
//    obdReady,  engineRunning       → lecture + envoi Warsha chaque seconde
//                                     (backend : toutes les 2 s)
// ═══════════════════════════════════════════════════════════════

HardwareSerial obdSerial(OBD_UART_NUM);
ELM327         elm(obdSerial);
OBDState       state;
DiagHistory    history;
CloudPush      cloud;      // Warsha : rpc/push_obd_data (tâche réseau, cœur 0)
#if ENABLE_BACKEND_PUSH
BackendPush    backend;    // backend Node (tâche réseau, cœur 0)
#endif
OBDReader      reader(elm);
EcoDrive       eco;        // conseil de passage de rapport (éco-conduite)
BrakeTracker   brakes;     // freinages du trajet (contacteur + ralentissement)
DtcScanner     scanner(elm);
OBDWebServer   webServer(state, history);

unsigned long lastFast      = 0;      // début de la dernière lecture rapide
unsigned long lastSlowSweep = 0;      // début du dernier tour du groupe lent
unsigned long lastPushAt    = 0;      // dernier envoi déposé pour Warsha
unsigned long lastEnginePoll = 0;
unsigned long lastObdRetry  = 0;
unsigned long lastDtcScan   = 0;
unsigned long lastWifiTry   = 0;
unsigned long obdRetryDelay = 5000;   // pause entre deux tentatives de connexion à la voiture
uint8_t       rpmMissing    = 0;      // cycles rapides consécutifs sans régime (non lu ou 0)
uint8_t       idleMisses    = 0;      // moteur arrêté : sondages du régime restés sans réponse
uint8_t       vinTries      = 0;      // lectures du VIN depuis la connexion à la voiture
unsigned long lastVinTry    = 0;
bool          bodyLogged    = false;  // premier corps du trajet affiché sur le port série
bool          ntpStarted    = false;
bool          dtcChanged    = false;  // force un envoi immédiat au backend
bool          mode06OnStart = false;  // branché contact mis : mode 06 relu au premier démarrage
Preferences   prefs;                  // mémoire permanente (mode de connexion choisi)
String        brakeVin;               // VIN de la voiture pour laquelle « bsig » a été réglé
int           pendingMode   = -1;     // changement de mode demandé par le site

static String uptimeStamp() {
  unsigned long s = millis() / 1000;
  char buf[32];
  snprintf(buf, sizeof(buf), "Uptime %02lu:%02lu:%02lu", (s / 3600) % 24, (s / 60) % 60, s % 60);
  return String(buf);
}

// ─── Heure Unix (ms) pour le champ "ts" ──────────────────────
// 0 tant que l'horloge n'est pas réglée par NTP (année < 2024)
static uint64_t unixMs() {
  struct timeval tv;
  if (gettimeofday(&tv, nullptr) != 0 || tv.tv_sec < 1704067200L) return 0;
  return (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)(tv.tv_usec / 1000);
}

static void startNtpOnce() {
  if (ntpStarted || WiFi.status() != WL_CONNECTED) return;
  configTime(0, 0, NTP_SERVER);   // l'ESP32 resynchronise ensuite tout seul
  ntpStarted = true;
  Serial.printf("[NTP] Synchronisation de l'horloge (%s)\n", NTP_SERVER);
}

// ─── WiFi : client (box / téléphone) + point d'accès direct ──
static void connectWiFi() {
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("ESP32-OBD2", AP_PASSWORD);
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
  Serial.printf("[WiFi] ✓ Accès direct : Wi-Fi \"ESP32-OBD2\" (mot de passe : AP_PASSWORD de secrets.h) → http://%s\n",
                WiFi.softAPIP().toString().c_str());
  Serial.println("[WiFi] ✓ Nom d'hôte : http://esp32-obd.local");
#if ENABLE_BACKEND_PUSH
  Serial.printf("[BACKEND] %s (en plus de Warsha)\n", backend.enabled() ? BACKEND_URL : "désactivé (BACKEND_URL vide dans config.h)");
#else
  Serial.println("[BACKEND] désactivé (ENABLE_BACKEND_PUSH = 0) — Warsha seul");
#endif
  startNtpOnce();
}

// La pile Bluetooth a besoin de la RAM des connexions TLS gardées ouvertes
static void releaseNetworkForBluetooth() {
#if ENABLE_BACKEND_PUSH
  backend.release();
#endif
  cloud.release();
}

// ─── Envoi Warsha ────────────────────────────────────────────
// Dépose le corps pour la tâche réseau et rend la main aussitôt.
// Renvoie l'écart (ms) avec l'envoi précédent, 0 pour le premier du trajet.
static unsigned long pushToWarsha(bool carAnswers) {
  String body = CloudPush::buildBody(state, carAnswers);
  if (!bodyLogged || PUSH_LOG_EVERY_BODY) {
    Serial.println("[PUSH] Corps : " + body);
    bodyLogged = true;
  }
  const unsigned long now = millis();
  const unsigned long gap = lastPushAt ? now - lastPushAt : 0;
  lastPushAt = now;
  cloud.submit(std::move(body));
  return gap;
}

// ─── Moteur démarré : envois chaque seconde ──────────────────
static void startEngineSession() {
  Serial.println("[MOTEUR] ✓ Moteur tournant — lecture et envoi Warsha chaque seconde");
  state.engineRunning = true;
  const float odometer = state.live.odometerKm;
  state.live = LiveData();     // aucune valeur d'un arrêt précédent…
  state.live.odometerKm = odometer;   // …sauf le compteur, lu voiture arrêtée (relu par le groupe lent)
  rpmMissing = 0;
  lastFast = 0;                // première lecture rapide tout de suite
  lastPushAt = 0;
  bodyLogged = false;
  reader.startSlowSweep();     // groupe lent relu dès les premiers cycles
  lastSlowSweep = millis();
  eco.resetTrip();
  brakes.reset();              // compteurs remis à zéro avec state.live
  state.ecoShift = 0;
  state.ecoGear = 0;
  dtcChanged = true;
}

// ─── Moteur arrêté : un seul envoi rpm 0, puis plus rien ─────
// carAnswers = la voiture répond encore (régime lu à 0) ; false = plus de réponse.
static void stopEngineSession(bool carAnswers) {
  state.live.rpm = 0;
  state.live.speed = 0;
  pushToWarsha(carAnswers);
  state.engineRunning = false;
  state.ecoShift = 0;
  state.ecoGear = 0;
  idleMisses = 0;
  lastEnginePoll = millis();
  dtcChanged = true;
  Serial.printf("[MOTEUR] Arrêt détecté (%s) — envoi final rpm 0, plus d'envoi jusqu'au redémarrage\n",
                carAnswers ? "régime 0" : "plus de réponse");
}

// ─── Communication perdue (contact coupé, prise débranchée) ──
static void onObdLost() {
  Serial.println("[OBD] ✗ Communication perdue — reconnexion automatique");
  if (state.engineRunning) stopEngineSession(false);
  state.obdReady = false;
  state.engineRunning = false;
  state.ecuCount = 0;
  state.live = LiveData();
  lastObdRetry = millis();
  dtcChanged = true;
}

// ─── Lecture complète des défauts + moniteurs ────────────────
// Bloque l'UART jusqu'à ~15 s : aucun envoi Warsha pendant ce temps
// (un trou vaut mieux qu'une lecture répétée).
static void runDiagnosticScan(const char* reason, bool forceChanged = false) {
  std::vector<DtcDetail> list;
  if (!scanner.scan(list)) {
    onObdLost();   // la liste précédente est gardée
    return;
  }

  std::vector<String> codes = DtcScanner::uniqueCodes(list);
  const bool changed = forceChanged || codes != state.dtcCodes;
  state.dtcDetails = list;
  state.dtcCodes   = codes;

  state.readinessKnown = reader.readReadiness(state.systems, state.milOn, state.ecuDtcCount);
  if (!state.readinessKnown) reader.readSystemStatus(state.systems, state.dtcCodes);

  if (changed) {
    dtcChanged = true;
    if (list.empty()) {
      state.freeze = FreezeFrame();
    } else {
      reader.readFreezeFrame(state.freeze);
      history.record(state, String(reason) + " — " + uptimeStamp());
    }
  }
  webServer.broadcastState(state);
}

// Diagnostic complet (connexion, rescan) : autotests du mode 06, puis signal au backend
// ("diag_seq"), qui lance l'analyse IA avec VIN, défauts, freeze frame et mode 06.
static void finishDiagnostic() {
  reader.readMode06(state.mode06);
  state.diagSeq++;
  dtcChanged = true;   // envoi immédiat au backend
  webServer.broadcastState(state);
}

// ─── Lecture des calculateurs (ECM, ABS, SRS, BCM, IPC…) ──
// Adresses de la marque envoyées par le site (d'après le VIN) : {"m":[["ABS","713","77D"],…]}
// (nom, requête, réponse en hexadécimal) ; sans elles, table Ford. Bloque l'UART environ
// 0,7 s par adresse : aucun envoi Warsha pendant ce temps. Le résultat va au backend
// (application web) et au port série, jamais à Warsha.
static void runModuleScan(const String& payload) {
  std::vector<ModuleTarget> list;
  JsonDocument doc;
  if (payload.length() && deserializeJson(doc, payload) == DeserializationError::Ok) {
    for (JsonArrayConst a : doc["m"].as<JsonArrayConst>()) {
      if (list.size() >= 40) break;
      ModuleTarget t;
      for (const char* p = a[0] | ""; *p && t.id.length() < 10; p++) {
        if (isalnum((unsigned char)*p) || *p == '-') t.id += *p;   // texte sûr pour le JSON
      }
      t.tx = (uint16_t)strtoul(a[1] | "0", nullptr, 16);
      t.rx = (uint16_t)strtoul(a[2] | "0", nullptr, 16);
      if (t.id.length() && t.tx && t.tx <= 0x7FF && t.rx <= 0x7FF) list.push_back(t);
    }
  }
  if (state.obdReady) {
    scanner.scanModules(list, state.modules, state.modError);
    state.modEcus = scanner.ecuList();
    state.modMs   = scanner.lastModulesMs();
  } else {
    state.modules.clear();
    state.modError = "Véhicule non connecté (contact mis ?)";
    state.modEcus  = "";
    state.modMs    = 0;
  }
  state.modSeq++;      // le backend enregistre cette lecture, même ratée (message affiché)
  dtcChanged = true;   // envoi immédiat au backend
  webServer.broadcastState(state);
}

// ─── Contacteur de frein : réglage « bsig » (page locale /setup, backend) ───
// Gardé en mémoire permanente avec le VIN de la voiture (une autre voiture l'efface, voir
// applyEcuVin). Renvoie false si le format est invalide (réglage précédent gardé).
static bool applyBrakeSignal(const String& sig) {
  const String before = state.brakeSig;
  if (!setBrakeSignal(state, sig)) return false;
  if (state.brakeSig == before) return true;
  brakeVin = state.brakeSig.length() ? state.ecuVin : "";
  prefs.putString("bsig", state.brakeSig);
  prefs.putString("bsig_vin", brakeVin);
  Serial.printf("[FREIN] Contacteur de frein : %s\n", state.brakeSig.length() ? state.brakeSig.c_str() : "pas de lecture");
  return true;
}

// ─── VIN lu dans la voiture ──────────────────────────────────
// Autre voiture que la précédente : on oublie sa marque et son modèle. Le backend
// renvoie ceux du nouveau VIN (SET_VEHICLE) après l'avoir décodé.
static void applyEcuVin() {
  if (state.ecuVin.length() != 17) return;
  // Contacteur de frein réglé pour une autre voiture : oublié. Réglé avant la lecture du VIN :
  // rattaché à cette voiture.
  if (state.brakeSig.length() && brakeVin != state.ecuVin) {
    if (brakeVin.length() == 17) {
      Serial.println("[FREIN] Autre véhicule — lecture du contacteur de frein oubliée");
      applyBrakeSignal("");
    } else {
      brakeVin = state.ecuVin;
      prefs.putString("bsig_vin", brakeVin);
    }
  }
  if (state.vehicle.vin.length() == 17 && state.vehicle.vin != state.ecuVin) {
    state.vehicle.make   = "Inconnu";
    state.vehicle.model  = "Inconnu";
    state.vehicle.year   = "—";
    state.vehicle.engine = "—";
    Serial.println("[VIN] Autre véhicule — marque et modèle demandés au backend");
  }
  state.vehicle.vin = state.ecuVin;
  dtcChanged = true;   // envoi immédiat au backend, qui décode le VIN
}

// ─── Première connexion à la voiture ─────────────────────────
static void onObdConnected() {
  state.protocol   = elm.status().protocol;
  state.protoNum   = elm.status().protoNum;
  state.baud       = elm.status().baud;
  state.elmVersion = elm.status().elmVersion;
  state.connMode   = elm.getConnTypeName();
  state.engineRunning = false;
  state.live = LiveData();
  state.live.battVolt = voltOrNan(elm.status().voltage);

  state.ecuCount = scanner.discoverEcus();
  reader.detectSupportedPids();
  eco.resetCar();
  state.ecoShift = 0;
  state.ecoGear = 0;
  state.mode06.clear();
  vinTries = 1;
  lastVinTry = millis();
  if (reader.readVIN(state.ecuVin)) applyEcuVin();
  // Compteur kilométrique dès le premier envoi à l'application (puis relu toutes les 10 s)
  state.live.odometerKm = reader.readOdometer();
  if (isnan(state.live.odometerKm)) Serial.println("[KM] Compteur non disponible (01 A6 : voitures récentes)");
  else                              Serial.printf("[KM] ✓ Compteur : %.1f km\n", state.live.odometerKm);
  runDiagnosticScan("Connexion", true);
  if (!state.obdReady) return;
  lastDtcScan = millis();
  finishDiagnostic();
  mode06OnStart = true;   // annulé si le moteur tourne déjà (checkEngineAfterConnect)
  if (state.dtcDetails.empty()) {
    history.record(state, "Connexion — " + uptimeStamp());
  }
  // Calculateurs : lus à la demande du site, qui envoie les adresses de la marque après
  // avoir décodé le VIN (et lance lui-même une lecture quand il découvre une nouvelle voiture)
  state.modules.clear();
  state.modError = "";
}

// ─── La voiture répond : moteur tournant ? ───────────────────
// Les envois Warsha ne commencent que si le régime est > 0 (contact mis
// moteur arrêté : l'ECU répond mais rien n'est envoyé).
static void checkEngineAfterConnect() {
  const float rpm = reader.readRpm();
  state.live.rpm = rpm;
  if (rpm > 0) {
    mode06OnStart = false;   // mode 06 déjà lu moteur tournant
    startEngineSession();
  } else {
    Serial.printf("[MOTEUR] Contact mis, moteur arrêté (régime %s) — attente du démarrage\n",
                  isnan(rpm) ? "non lu" : "0");
    idleMisses = 0;
    lastEnginePoll = millis();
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

  const bool ok = scanner.clear(message);
  if (ok) {
    history.markCleared();
    delay(500);
    runDiagnosticScan("Après effacement");
    lastDtcScan = millis();
  }
  return ok;
}

#if ENABLE_BACKEND_PUSH
static void applyVehicle(const String& json) {
  JsonDocument doc;
  if (deserializeJson(doc, json) != DeserializationError::Ok) return;
  if (doc["make"].is<const char*>())   state.vehicle.make     = doc["make"].as<String>();
  if (doc["model"].is<const char*>())  state.vehicle.model    = doc["model"].as<String>();
  if (doc["year"].is<const char*>())   state.vehicle.year     = doc["year"].as<String>();
  if (doc["engine"].is<const char*>()) state.vehicle.engine   = doc["engine"].as<String>();
  if (doc["fuel"].is<const char*>())   state.vehicle.fuelType = doc["fuel"].as<String>();
  if (doc["cyl"].is<int>())            state.vehicle.cylinderCount = doc["cyl"].as<int>();
  if (doc["gearbox"].is<const char*>()) state.vehicle.automatic = doc["gearbox"] == "auto";
  if (doc["gears"].is<int>())           state.vehicle.gears = constrain(doc["gears"].as<int>(), 0, 7);
  // Le VIN lu dans la voiture reste prioritaire sur celui saisi dans l'application
  if (state.vehicle.vin.length() != 17 && doc["vin"].is<const char*>()) state.vehicle.vin = doc["vin"].as<String>();
  if (doc["lsig"].is<const char*>() && setLeverSignal(state, doc["lsig"].as<String>())) {
    Serial.printf("[LEV] Levier de boîte : %s\n", state.leverSig.length() ? state.leverSig.c_str() : "pas de lecture");
  }
  if (doc["bsig"].is<const char*>() && !applyBrakeSignal(doc["bsig"].as<String>())) {
    Serial.println("[FREIN] Réglage « bsig » du backend invalide — ignoré");
  }
  Serial.printf("[VEH] %s %s %s\n", state.vehicle.make.c_str(), state.vehicle.model.c_str(), state.vehicle.year.c_str());
}
#endif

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
  state.engineRunning = false;   // pas d'envoi "rpm 0" : le moteur tourne peut-être encore
  state.ecuCount = 0;
  state.connMode = (mode == OBD_MODE_UART) ? "UART" : "Bluetooth";
  webServer.broadcastState(state);

  if (mode != OBD_MODE_UART) releaseNetworkForBluetooth();   // RAM pour le Bluetooth
  state.btError = "";
  state.obdReady = elm.begin(mode);
  state.obdHint = elm.status().hint;
  if (elm.lastBtError().length()) state.btError = elm.lastBtError();
  state.connMode = elm.getConnTypeName();
  state.live.battVolt = voltOrNan(elm.status().voltage);
  if (state.obdReady) {
    onObdConnected();
    if (state.obdReady) checkEngineAfterConnect();
  }
  lastObdRetry = millis();
  obdRetryDelay = 5000;
  dtcChanged = true;   // envoi immédiat du nouvel état au backend
  webServer.broadcastState(state);
}

#if ENABLE_BACKEND_PUSH
// ─── Effacement demandé par le site ──────────────────────────
// Sans cible : tout (mode 04, comme avant). Avec {"t":[["760",dtc],…]} : un code précis
// (dtc = code + sous-code sur 3 octets) ou tous les codes d'un calculateur (dtc 0xFFFFFF),
// en UDS 14. Puis relecture des défauts et des modules touchés : le site voit si le code
// est vraiment parti de la voiture (ou revenu tout de suite, panne toujours là).
static void runClear(const String& payload) {
  std::vector<ClearTarget> list;
  JsonDocument doc;
  if (payload.length() && deserializeJson(doc, payload) == DeserializationError::Ok) {
    for (JsonArrayConst a : doc["t"].as<JsonArrayConst>()) {
      ClearTarget t;
      t.tx  = strtoul(a[0] | "0", nullptr, 16);
      t.dtc = a[1] | 0xFFFFFFUL;
      t.rx  = strtoul(a[2] | "0", nullptr, 16);   // adresse de réponse (absente : tx + 8)
      if (t.tx) list.push_back(t);
    }
  }
  state.clearMsg = "";
  if (list.empty()) {
    ClearTarget all;                      // tx 0 = effacement complet (mode 04)
    all.res = clearDtcs(state.clearMsg) ? 1 : 0;
    list.push_back(all);
  } else if (!state.obdReady) {
    state.clearMsg = "Véhicule non connecté";
  } else {
    history.record(state, "Avant effacement — " + uptimeStamp());
    scanner.clearTargets(list);
    delay(500);
    runDiagnosticScan("Après effacement");
    lastDtcScan = millis();
    if (state.obdReady && scanner.refreshModules(state.modules, list)) state.modSeq++;
  }
  state.clearRes = list;
  state.clearSeq++;
  dtcChanged = true;   // résultat envoyé tout de suite au backend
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
      runClear(c.payload);
    } else if (cmd == "RESCAN_DTC") {
      if (state.obdReady) {
        runDiagnosticScan("Rescan demandé");
        lastDtcScan = millis();
        if (state.obdReady) finishDiagnostic();
      }
    } else if (cmd == "SCAN_MODULES") {
      runModuleScan(c.payload);
    } else if (cmd == "REBOOT") {
      delay(200);
      ESP.restart();
    }
  }
}
#endif

// ─── Toutes les valeurs lues, sur le port série ──────────────
static String v2s(float v, unsigned decimals, const char* unit) {
  if (isnan(v) || isinf(v)) return "—";
  return String(v, decimals) + unit;
}

static void logAllValues(const char* when) {
  if (!LOG_ALL_VALUES) return;
  const LiveData& l = state.live;
  Serial.printf("[LECTURE %s] régime %s · vitesse %s · papillon %s · charge %s · MAF %s\n", when,
                v2s(l.rpm, 0, " tr/min").c_str(), v2s(l.speed, 0, " km/h").c_str(),
                v2s(l.throttle, 1, " %").c_str(), v2s(l.engineLoad, 1, " %").c_str(),
                v2s(l.mafGrams, 2, " g/s").c_str());
  Serial.printf("[LECTURE %s] eau %s · batterie %s · MAP %s · avance %s · STFT %s · LTFT %s · O2 %s · "
                "carburant %s · huile %s · air ext. %s · rail %s\n", when,
                v2s(l.coolantTemp, 0, " °C").c_str(), v2s(l.battVolt, 2, " V").c_str(),
                v2s(l.mapKpa, 0, " kPa").c_str(), v2s(l.ignTiming, 1, "°").c_str(),
                v2s(l.stft, 1, " %").c_str(), v2s(l.ltft, 1, " %").c_str(),
                v2s(l.o2Voltage, 3, " V").c_str(), v2s(l.fuelLevel, 0, " %").c_str(),
                v2s(l.oilTemp, 0, " °C").c_str(), v2s(l.ambientTemp, 0, " °C").c_str(),
                v2s(l.fuelRailPres / 100.0f, 1, " bar").c_str());
  String codes;
  for (const auto& c : state.dtcCodes) {
    if (codes.length()) codes += ", ";
    codes += c;
  }
  Serial.printf("[LECTURE %s] défauts : %s · voyant moteur : %s · VIN : %s · compteur : %s\n", when,
                codes.length() ? codes.c_str() : "aucun", state.milOn ? "allumé" : "éteint",
                state.ecuVin.length() == 17 ? state.ecuVin.c_str() : "non lu",
                v2s(l.odometerKm, 1, " km").c_str());
}

// Réponse d'une lecture constructeur (DtcScanner::readDid) : 16 premiers octets en hexadécimal
static String didHex(const std::vector<uint8_t>& data) {
  String s;
  char h[3];
  for (size_t i = 0; i < data.size() && i < 16; i++) {
    snprintf(h, sizeof(h), "%02X", data[i]);
    s += h;
  }
  return s;
}

static const char* didResult(uint8_t st, const String& hex) {
  return st == 1 ? hex.c_str() : st == 2 ? "refusé" : st == 3 ? "pas de réponse" : "impossible";
}

// ─── Levier de boîte automatique (lecture réglée par le backend) ───
// Toutes les LEVER_PERIOD_MS, contact mis ou moteur tournant (après l'envoi Warsha) ; refusé ou
// sans réponse : nouvel essai toutes les LEVER_RETRY_MS. Réponse brute pour le backend seulement,
// jamais envoyée à Warsha.
static void readLever() {
  static unsigned long lastRead = 0;
  LiveData& l = state.live;
  if (!state.leverTx || state.leverReq.empty()) return;
  const unsigned long wait = (l.leverSt <= 1) ? LEVER_PERIOD_MS : LEVER_RETRY_MS;
  if (lastRead && millis() - lastRead < wait) return;
  lastRead = millis();
  std::vector<uint8_t> data;
  l.leverSt = scanner.readDid(state.leverTx, state.leverReq, data);
  l.leverData = didHex(data);
  static String last;
  const String now = String(l.leverSt) + ":" + l.leverData;
  if (now != last) {
    last = now;
    Serial.printf("[LEV] %s → %s\n", state.leverSig.c_str(), didResult(l.leverSt, l.leverData));
  }
}

// ─── Contacteur de frein (lecture réglée par « bsig ») ───────
// À chaque appel : chaque cycle moteur tournant, toutes les ENGINE_POLL_MS contact mis.
// Refusé ou sans réponse : nouvel essai toutes les LEVER_RETRY_MS seulement. Pédale décodée
// avec l'octet et le masque du réglage ; sans eux, réponse brute seulement (pour les trouver).
static void readBrakeSwitch() {
  static unsigned long lastFail = 0;
  LiveData& l = state.live;
  if (!state.brakeTx || state.brakeReq.empty()) return;
  if (l.brakeSt >= 2 && millis() - lastFail < LEVER_RETRY_MS) return;
  std::vector<uint8_t> data;
  l.brakeSt = scanner.readDid(state.brakeTx, state.brakeReq, data);
  if (l.brakeSt >= 2) lastFail = millis();
  l.brakeData = didHex(data);
  const int8_t b = state.brakeByte;
  l.brakeOn = -1;
  if (l.brakeSt == 1 && b >= 0 && (size_t)b < data.size()) {
    const uint8_t v = data[b] & state.brakeMask;
    l.brakeOn = (state.brakeVal < 0 ? v != 0 : v == state.brakeVal) ? 1 : 0;
  }
  static String last;
  const String now = String(l.brakeSt) + ":" + l.brakeData;
  if (now != last) {
    last = now;
    Serial.printf("[FREIN] %s → %s%s\n", state.brakeSig.c_str(), didResult(l.brakeSt, l.brakeData),
                  l.brakeOn == 1 ? " (pédale appuyée)" : l.brakeOn == 0 ? " (pédale relâchée)" : "");
  }
}

// ─── Contact mis, moteur arrêté : lecture sans envoi Warsha ──
// Mêmes valeurs que moteur tournant (groupe rapide, groupe lent toutes les 10 s),
// pour la page locale et le backend. Régime > 0 = démarrage ; deux lectures sans
// régime = contact coupé.
static void runIdleRead() {
  const unsigned long start = millis();
  lastEnginePoll = start;

  reader.readFast(state.live);
  const float rpm = state.live.rpm;
  if (rpm > 0) {
    // Premier démarrage après un branchement contact mis : autotests relus moteur
    // tournant, avant le premier envoi Warsha (retardé de quelques secondes, sans trou
    // au milieu du trajet). Une seule fois par contact : pas à chaque redémarrage du Stop & Start.
    if (mode06OnStart) {
      mode06OnStart = false;
      Serial.println("[MODE 06] Moteur démarré — relecture des autotests");
      finishDiagnostic();
    }
    startEngineSession();
  } else if (isnan(rpm)) {
    if (++idleMisses >= 2) onObdLost();
  } else {
    idleMisses = 0;
    if (!reader.slowSweepPending() && millis() - lastSlowSweep >= SLOW_REFRESH_MS) {
      lastSlowSweep = millis();
      reader.startSlowSweep();
    }
    while (reader.slowSweepPending() && millis() - start < SLOW_BUDGET_MS) {
      reader.readSlowNext(state.live);
    }
    // VIN non lu au branchement (calculateur pas encore prêt…) : nouvel essai moteur
    // arrêté, jamais moteur tournant (pas de trou dans les envois Warsha)
    if (state.ecuVin.length() != 17 && vinTries < VIN_TRIES && millis() - lastVinTry >= VIN_RETRY_MS) {
      vinTries++;
      lastVinTry = millis();
      Serial.printf("[VIN] Nouvel essai %u/%u\n", (unsigned)vinTries, (unsigned)VIN_TRIES);
      if (reader.readVIN(state.ecuVin)) applyEcuVin();
    }
    readLever();   // contact mis, pied sur le frein : levier P, R, N, D, S, M
    readBrakeSwitch();   // contact mis : pédale appuyée / relâchée pour trouver l'octet
    logAllValues("contact");
  }
  webServer.broadcastState(state);
}

// ─── Éco-conduite : conseil de passage de rapport ────────────
// Diesel : moniteurs OBD (allumage par compression) ou carburant du véhicule choisi
static void updateEcoAdvice() {
  const bool diesel = (state.readinessKnown && state.systems.diesel) || state.vehicle.fuelType == "diesel";
  const ShiftAdvice before = (ShiftAdvice)state.ecoShift;
  const uint8_t gearBefore = state.ecoGear;
  const bool automatic = state.vehicle.automatic;
  const ShiftAdvice now = eco.update(state.live, diesel, automatic);
  const LiveData& l = state.live;
  state.ecoShift = (uint8_t)now;
  // Rapport conseillé d'après la vitesse : boîte manuelle seulement
  state.ecoGear = (now == ShiftAdvice::NONE || automatic) ? 0 : EcoDrive::gearForSpeed(l.speed, state.vehicle.gears);
  // Une ligne à chaque changement de conseil ou de rapport conseillé
  if (now != ShiftAdvice::NONE && (now != before || state.ecoGear != gearBefore)) {
    char gear[48] = "boîte automatique";
    if (!automatic) {
      snprintf(gear, sizeof(gear), "%u%s ou plus (boîte %u vitesses%s)",
               (unsigned)state.ecoGear, state.ecoGear == 1 ? "re" : "e",
               (unsigned)EcoDrive::gearsOrDefault(state.vehicle.gears), state.vehicle.gears ? "" : " par défaut");
    }
    Serial.printf("[ÉCO] %s — %s à %.0f km/h (régime %.0f tr/min, charge %.0f %%, %s)\n",
                  EcoDrive::label(now, automatic), gear, l.speed, l.rpm, l.engineLoad, diesel ? "diesel" : "essence");
  }
}

// ─── Cycle rapide : lecture + envoi Warsha, puis groupe lent ─
static void runFastCycle() {
  const unsigned long start = millis();
  lastFast = start;

  state.fastReadAtMs = unixMs();
  reader.readFast(state.live);
  const unsigned long readMs = millis() - start;

  // Moteur arrêté : régime non lu ou à 0 pendant ENGINE_OFF_CYCLES cycles de suite
  const float rpm = state.live.rpm;
  if (rpm > 0) {
    rpmMissing = 0;
  } else if (++rpmMissing >= ENGINE_OFF_CYCLES) {
    stopEngineSession(!isnan(rpm));
    webServer.broadcastState(state);
    return;
  }

#if ECO_MODE
  updateEcoAdvice();
#endif
  const unsigned long gap = pushToWarsha(true);
  reader.readGear(state.live);   // après l’envoi Warsha : ne le retarde pas
  readLever();
  readBrakeSwitch();
  brakes.update(state.live, start);   // vitesse lue au début du cycle

  // Groupe lent : un tour toutes les 10 s (le suivant ne commence qu'une fois le précédent
  // fini), lu dans le temps qui reste avant le cycle suivant. Au moins un élément par cycle
  // tant que le cycle dure moins d'une seconde, pour avancer même sur une K-Line lente.
  // Régime sans réponse : la voiture ne répond sans doute plus, on n'insiste pas.
  int slowReads = 0;
  if (!isnan(rpm)) {
    if (!reader.slowSweepPending() && millis() - lastSlowSweep >= SLOW_REFRESH_MS) {
      lastSlowSweep = millis();
      reader.startSlowSweep();
    }
    while (reader.slowSweepPending()) {
      const unsigned long spent = millis() - start;
      if (spent >= SLOW_BUDGET_MS && (slowReads > 0 || spent >= LIVE_REFRESH_MS)) break;
      reader.readSlowNext(state.live);
      slowReads++;
    }
  }
  webServer.broadcastState(state);
  logAllValues("moteur");

  if (LOG_CYCLES) {
    const LiveData& l = state.live;
    Serial.printf("[CYCLE] rpm=%.0f km/h=%.0f tps=%.1f load=%.1f maf=%.2f | rapide %lu ms, lent %d PID, "
                  "cycle %lu ms | écart entre envois %lu ms%s | RAM %u Ko\n",
                  l.rpm, l.speed, l.throttle, l.engineLoad, l.mafGrams, readMs, slowReads,
                  millis() - start, gap, gap > 2000 ? " ⚠ > 2 s" : "", (unsigned)(ESP.getFreeHeap() / 1024));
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
  cloud.start();                          // tâche d'envoi Warsha (cœur 0)
#if ENABLE_BACKEND_PUSH
  if (backend.enabled()) backend.start(); // tâche d'envoi backend Node (cœur 0)
#endif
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
  // Contacteur de frein réglé avant le redémarrage, et la voiture pour laquelle il l'a été
  setBrakeSignal(state, prefs.getString("bsig", ""));
  brakeVin = prefs.getString("bsig_vin", "");
  if (state.brakeSig.length()) Serial.printf("[FREIN] Contacteur de frein : %s\n", state.brakeSig.c_str());
  webServer.setBrakeHandler(applyBrakeSignal);
  scanner.setUdsEnabled(OBD_UDS_SCAN != 0);
  webServer.begin();

  obdSerial.begin(9600, SERIAL_8N1, OBD_RX_PIN, OBD_TX_PIN);
  delay(300);
  // La recherche de la voiture peut durer longtemps (Bluetooth, vitesses UART) :
  // elle se fait dans loop(), une fois la page web en route.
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
  startNtpOnce();

#if ENABLE_BACKEND_PUSH
  // Commandes de l'application web, reçues par la tâche backend
  std::vector<BackendCommand> commands;
  if (backend.takeCommands(commands)) runBackendCommands(commands);
#endif

#if ENABLE_BACKEND_PUSH

  // État complet vers le backend Node (envoyé par sa tâche, ne bloque pas la boucle)
  const unsigned long interval = state.obdReady ? BACKEND_PUSH_MS : BACKEND_IDLE_PUSH_MS;
  if (backend.due(dtcChanged, interval)) {
    backend.submitState(webServer.stateJson());
    dtcChanged = false;
  }
#endif

  // Reconnexion (contact mis après le démarrage de l'ESP32, prise rebranchée…).
  // Un essai peut bloquer longtemps (recherche Bluetooth, balayage des vitesses UART) :
  // la pause entre deux essais grandit de 5 s à 30 s pour laisser vivre la page web
  // et l'envoi vers Render quand aucune voiture n'est branchée.
  if (!state.obdReady && pendingMode < 0 && millis() - lastObdRetry >= obdRetryDelay) {
    if (state.connSetting != OBD_MODE_UART) releaseNetworkForBluetooth();   // RAM pour le Bluetooth
    state.obdReady = elm.retryConnection();
    state.obdHint = elm.status().hint;
    if (state.connSetting != OBD_MODE_UART) state.btError = elm.lastBtError();
    state.connMode = elm.getConnTypeName();
    state.live.battVolt = voltOrNan(elm.status().voltage);
    if (state.obdReady) {
      obdRetryDelay = 5000;
      onObdConnected();
      if (state.obdReady) checkEngineAfterConnect();
    } else {
      // Bluetooth : une recherche bloque ~15 s, on espace davantage les essais
      const bool bt = state.connSetting != OBD_MODE_UART;
      obdRetryDelay = min(bt ? 60000UL : 30000UL, obdRetryDelay + (bt ? 15000UL : 5000UL));
      Serial.printf("[OBD] Voiture non détectée — nouvel essai dans %lu s\n", obdRetryDelay / 1000);
    }
    lastObdRetry = millis();
    webServer.broadcastState(state);
  }

  // Contact mis, moteur arrêté : valeurs lues pour la page locale et le backend,
  // régime surveillé pour repartir dès le démarrage. Rien n'est envoyé à Warsha.
  if (state.obdReady && !state.engineRunning && millis() - lastEnginePoll >= ENGINE_POLL_MS) {
    runIdleRead();
  }

  // Moteur tournant : groupe rapide lu puis envoyé chaque seconde
  if (state.obdReady && state.engineRunning && millis() - lastFast >= LIVE_REFRESH_MS) {
    runFastCycle();
  }

  // Relecture complète des défauts (bloque jusqu'à ~15 s, aucun envoi pendant ce temps)
  if (state.obdReady && millis() - lastDtcScan >= DTC_RESCAN_MS) {
    lastDtcScan = millis();
    runDiagnosticScan("Nouveaux défauts");
  }

  // Wi-Fi Internet perdu ou absent au démarrage (partage de connexion activé plus tard)
  if (WiFi.status() != WL_CONNECTED && millis() - lastWifiTry >= 30000) {
    lastWifiTry = millis();
    Serial.printf("[WiFi] Nouvel essai de connexion à %s…\n", WIFI_SSID);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }

  delay(2);
}
