#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <HardwareSerial.h>
#include <sys/time.h>
#include <time.h>

#include "config.h"
#include "obd_data.h"
#include "elm327.h"
#include "obd_reader.h"
#include "dtc_scanner.h"
#include "web_server.h"
#include "cloud_push.h"
#include "backend_push.h"
#include "eco_drive.h"
#include "vin_decode.h"
#include <ArduinoJson.h>
#include <algorithm>

// ═══════════════════════════════════════════════════════════════
//  main.cpp — ESP32 + SparkFun OBD-II UART (STN1110) / ELM327
//
//  1. Connexion à la voiture (câble : carte SparkFun OBD-II UART)
//  2. Lecture des défauts sur tous les calculateurs (OBD + UDS)
//  3. Moteur tournant : groupe rapide lu et envoyé à Warsha chaque seconde,
//     groupe lent relu toutes les 10 s, défauts toutes les 60 s
//  4. Envoi : page web locale, WebSocket :81, backend Node (application web),
//     Warsha (Supabase). Backend et Warsha ont chacun leur tâche réseau.
//     Rien n'est gardé dans l'ESP32 (ni historique, ni mémoire permanente) :
//     les données vont au serveur, qui renvoie les réglages (SET_VEHICLE).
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
CloudPush      cloud;      // Warsha : rpc/push_obd_data (tâche réseau, cœur 0)
#if ENABLE_BACKEND_PUSH
BackendPush    backend;    // backend Node (tâche réseau, cœur 0)
#endif
OBDReader      reader(elm);
EcoDrive       eco;        // conseil de passage de rapport (éco-conduite)
DtcScanner     scanner(elm);
OBDWebServer   webServer(state);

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

// Lectures de pédales oubliées (voiture perdue ou rebranchée) : pas d'ancien état affiché
static void forgetPedalReads() {
  for (DidSignal* d : {&state.brakeSig, &state.clutchSig}) {
    d->st = 0;
    d->data = "";
    d->readAt = 0;
    d->pressed = -1;
  }
}

// ─── Communication perdue (contact coupé, prise débranchée) ──
static void onObdLost() {
  Serial.println("[OBD] ✗ Communication perdue — reconnexion automatique");
  if (state.engineRunning) stopEngineSession(false);
  state.obdReady = false;
  state.engineRunning = false;
  state.ecuCount = 0;
  state.live = LiveData();
  forgetPedalReads();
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
    Serial.printf("[DTC] %s : %u code(s)\n", reason, (unsigned)codes.size());
    dtcChanged = true;
    if (list.empty()) {
      state.freeze = FreezeFrame();
    } else {
      reader.readFreezeFrame(state.freeze);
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

// Octets en hexadécimal (au plus max octets)
static String bytesHex(const std::vector<uint8_t>& data, size_t max) {
  String s;
  char h[3];
  for (size_t i = 0; i < data.size() && i < max; i++) {
    snprintf(h, sizeof(h), "%02X", data[i]);
    s += h;
  }
  return s;
}

// ─── Recherche d'adresse (contacteurs de pédales) ────────────
// Le site demande une plage d'identifiants d'un calculateur : {"tx":"7E0","rx":"7E8","svc":"22",
// "from":"1900","n":256,"tag":"off"}. Lecture seule (services 1A, 21, 22), au plus 256 identifiants,
// par morceaux dans loop() (idScanSlice) : la page, le backend et Warsha continuent de vivre.
// Le site compare deux passes (pédale relâchée, pédale enfoncée). Jamais envoyé à Warsha.
static void finishIdScan(const String& err) {
  IdScan& s = state.idScan;
  s.running = false;
  s.err = err;
  s.doneAt = millis();
  if (!s.doneAt) s.doneAt = 1;
  Serial.printf("[IDS] Recherche n°%u terminée : %u/%u lus, %u réponses, %u refus, %u sans réponse%s%s\n",
                (unsigned)s.seq, (unsigned)s.done, (unsigned)s.count, (unsigned)s.ok, (unsigned)s.refused,
                (unsigned)s.silent, err.length() ? " — " : "", err.c_str());
  dtcChanged = true;   // résultat envoyé tout de suite au backend
}

static void finishCanScan(const String& err);

static void startIdScan(const String& payload) {
  if (state.canScan.running) finishCanScan("Arrêtée : recherche d'identifiants demandée");
  IdScan& s = state.idScan;
  const uint16_t seq = s.seq + 1;
  s = IdScan();        // libère les résultats précédents
  s.seq = seq;
  JsonDocument doc;
  if (deserializeJson(doc, payload) != DeserializationError::Ok) return finishIdScan("Demande illisible");
  for (const char* p = doc["tag"] | ""; *p && s.tag.length() < 8; p++) {
    if (isalnum((unsigned char)*p)) s.tag += *p;   // texte sûr pour le JSON
  }
  String tx = doc["tx"] | "", rx = doc["rx"] | "", from = doc["from"] | "";
  tx.toUpperCase();
  rx.toUpperCase();
  from.toUpperCase();
  const String hex = tx + rx + from;
  bool ok = (tx.length() == 3 || tx.length() == 8) && (rx.length() == 0 || (rx.length() == 3 && tx.length() == 3)) &&
            from.length() >= 1 && from.length() <= 4;
  for (unsigned i = 0; ok && i < hex.length(); i++) ok = isHexadecimalDigit(hex[i]);
  s.svc   = (uint8_t)strtoul(doc["svc"] | "0", nullptr, 16);
  s.tx    = strtoul(tx.c_str(), nullptr, 16);
  s.rx    = rx.length() ? strtoul(rx.c_str(), nullptr, 16) : 0;
  s.from  = (uint16_t)strtoul(from.c_str(), nullptr, 16);
  const long n = doc["n"] | 0L;
  const long top = (s.svc == 0x22) ? 0x10000L : 0x100L;   // 22 : identifiant sur 2 octets, sinon 1
  ok = ok && (s.svc == 0x1A || s.svc == 0x21 || s.svc == 0x22) && n >= 1 && n <= 256 && (long)s.from + n <= top;
  s.count = ok ? (uint16_t)n : 0;
  char req[48];
  snprintf(req, sizeof(req), "%s%s%s:%02X:%0*X:%u", tx.c_str(), rx.length() ? "/" : "", rx.c_str(),
           (unsigned)s.svc, s.svc == 0x22 ? 4 : 2, (unsigned)s.from, (unsigned)s.count);
  s.req = ok ? String(req) : String();
  if (!ok) return finishIdScan("Demande invalide (calculateur, service 1A/21/22 ou plage)");
  if (!state.obdReady) return finishIdScan("Véhicule non connecté (contact mis ?)");
  s.running = true;
  Serial.printf("[IDS] Recherche n°%u : %s (%s)\n", (unsigned)s.seq, s.req.c_str(), s.tag.c_str());
}

static void idScanSlice() {
  IdScan& s = state.idScan;
  if (!s.running) {
    if (s.doneAt && s.results.length() && millis() - s.doneAt > IDS_KEEP_MS) s.results = String();   // RAM rendue
    return;
  }
  if (!state.obdReady) return finishIdScan("Voiture déconnectée pendant la recherche");
  // Moteur tournant : un seul morceau par cycle rapide, juste après l'envoi Warsha
  static unsigned long sliceFast = 0;
  if (state.engineRunning) {
    if (sliceFast == lastFast) return;
    sliceFast = lastFast;
  }
  if (!scanner.beginRead(s.tx, s.rx)) {
    return finishIdScan("Lecture impossible : bus K-Line, adaptateur sans filtre de réception (ATCRA) "
                        "ou en-tête d'un autre bus CAN");
  }
  String err;
  std::vector<uint8_t> req, data;
  const uint8_t slice = state.engineRunning ? IDS_SLICE_RUN : IDS_SLICE_IDLE;
  for (uint8_t k = 0; k < slice && s.done < s.count; k++) {
    const uint32_t id = (uint32_t)s.from + s.done;
    req.clear();
    req.push_back(s.svc);
    if (s.svc == 0x22) req.push_back((uint8_t)(id >> 8));
    req.push_back((uint8_t)(id & 0xFF));
    uint8_t nrc = 0;
    const uint8_t st = scanner.queryDid(req, data, nrc);
    s.done++;
    if (st == 1) {
      s.ok++;
      char e[8];
      snprintf(e, sizeof(e), "%0*X=", s.svc == 0x22 ? 4 : 2, (unsigned)id);
      const String entry = String(e) + bytesHex(data, 40);
      if (s.results.length() + entry.length() + 1 > IDS_MAX_CHARS) {
        s.more = true;   // trop de réponses : le site demande une plage plus petite
      } else {
        if (s.results.length()) s.results += ',';
        s.results += entry;
      }
    } else if (st == 2) {
      s.refused++;
      // Service inconnu du calculateur (11) ou pas dans cette session (7F) : inutile de continuer
      if (nrc == 0x11 || nrc == 0x7F) {
        char m[96];
        snprintf(m, sizeof(m), "Le calculateur refuse le service %02X (motif %02X) : essayer un autre service", (unsigned)s.svc, (unsigned)nrc);
        err = m;
        break;
      }
    } else {
      s.silent++;
    }
    // Calculateur muet : arrêt après 4 identifiants sans aucune réponse (adresse fausse ?)
    if (s.done >= 4 && s.ok + s.refused == 0) {
      err = "Aucune réponse de ce calculateur (adresse de requête ou de réponse fausse ?)";
      break;
    }
  }
  scanner.endRead();
  if (err.length() || s.done >= s.count) finishIdScan(err);
}

// ─── Écoute du bus CAN (contacteurs de pédales) ──────────────
// Quand le calculateur refuse les lectures 1A / 21 / 22 (Opel…), le contacteur se trouve dans les
// messages que les calculateurs s'envoient en permanence (moteur → ABS / ESP, tableau de bord). Le site
// demande une passe : {"tag":"off","w":150}. Le boîtier écoute la prise OBD (CAN 11 bits) par groupes
// de 16 identifiants (ATCRA 12X) pendant w ms ; un groupe qui déborde (BUFFER FULL : trop de messages
// pour la liaison série) est réécouté identifiant par identifiant. Par identifiant : dernier message
// et bits qui ont bougé pendant la passe (compteurs, sommes de contrôle). Le site compare les passes
// (pédale relâchée, enfoncée, relâchée). Écoute seule : rien n'est envoyé dans la voiture, rien à Warsha.
static void canOnFrame(uint16_t id, const uint8_t* data, uint8_t len, void* ctx) {
  CanScan& s = *(CanScan*)ctx;
  for (auto& e : s.seen) {
    if (e.id != id) continue;
    for (uint8_t k = 0; k < 8; k++) {
      if (k < len && k < e.len) e.mov[k] |= e.last[k] ^ data[k];
      else if (k < len || k < e.len) e.mov[k] = 0xFF;   // longueur différente : octet pas comparable
      if (k < len) e.last[k] = data[k];
    }
    if (len > e.len) e.len = len;
    if (e.n < 0xFFFF) e.n++;
    return;
  }
  if (s.seen.size() >= CAN_MAX_IDS) {
    s.more = true;
    return;
  }
  CanSeen e;
  e.id = id;
  e.len = len;
  memcpy(e.last, data, len);
  e.n = 1;
  s.seen.push_back(e);
}

static void finishCanScan(const String& err) {
  CanScan& s = state.canScan;
  s.running = false;
  s.err = err;
  s.ids = (uint16_t)s.seen.size();
  std::sort(s.seen.begin(), s.seen.end(), [](const CanSeen& a, const CanSeen& b) { return a.id < b.id; });
  String out;
  if (!err.length()) {
    for (const auto& e : s.seen) {
      char buf[48];
      int p = snprintf(buf, sizeof(buf), "%03X:", (unsigned)e.id);
      bool moved = false;
      for (uint8_t k = 0; k < e.len; k++) {
        p += snprintf(buf + p, sizeof(buf) - p, "%02X", e.last[k]);
        moved = moved || e.mov[k];
      }
      if (moved) {
        buf[p++] = ':';
        buf[p] = 0;
        for (uint8_t k = 0; k < e.len; k++) p += snprintf(buf + p, sizeof(buf) - p, "%02X", e.mov[k]);
      }
      if (out.length() + p + 1 > CAN_MAX_CHARS) {
        s.more = true;   // trop d'identifiants : le reste n'est pas envoyé
        break;
      }
      if (out.length()) out += ',';
      out += buf;
    }
  }
  s.results = out;
  s.seen.clear();
  s.seen.shrink_to_fit();   // RAM rendue
  s.busy.clear();
  s.busy.shrink_to_fit();
  s.doneAt = millis();
  if (!s.doneAt) s.doneAt = 1;
  Serial.printf("[CAN] Écoute n°%u terminée : %u identifiant(s) entendus, %u/%u écoutes, %u débordée(s)%s%s\n",
                (unsigned)s.seq, (unsigned)s.ids, (unsigned)s.done, (unsigned)s.total, (unsigned)s.full,
                err.length() ? " — " : "", err.c_str());
  dtcChanged = true;   // résultat envoyé tout de suite au backend
}

static void startCanScan(const String& payload) {
  if (state.idScan.running) finishIdScan("Arrêtée : écoute du bus CAN demandée");
  CanScan& s = state.canScan;
  const uint16_t seq = s.seq + 1;
  s = CanScan();        // libère les résultats précédents
  s.seq = seq;
  s.windowMs = CAN_WINDOW_MS;
  JsonDocument doc;
  if (deserializeJson(doc, payload) != DeserializationError::Ok) return finishCanScan("Demande illisible");
  for (const char* p = doc["tag"] | ""; *p && s.tag.length() < 8; p++) {
    if (isalnum((unsigned char)*p)) s.tag += *p;   // texte sûr pour le JSON
  }
  s.windowMs = (uint16_t)constrain(doc["w"] | (long)CAN_WINDOW_MS, (long)CAN_WINDOW_MIN, (long)CAN_WINDOW_MAX);
  if (!state.obdReady) return finishCanScan("Véhicule non connecté (contact mis ?)");
  if (elm.bus() != obd::Bus::CAN11) return finishCanScan("Écoute possible seulement sur un bus CAN 11 bits");
  s.running = true;
  Serial.printf("[CAN] Écoute n°%u du bus (%s), %u ms par groupe de 16 identifiants\n",
                (unsigned)s.seq, s.tag.c_str(), (unsigned)s.windowMs);
}

static void canScanSlice() {
  CanScan& s = state.canScan;
  if (!s.running) {
    if (s.doneAt && s.results.length() && millis() - s.doneAt > IDS_KEEP_MS) s.results = String();   // RAM rendue
    return;
  }
  if (!state.obdReady) return finishCanScan("Voiture déconnectée pendant l'écoute");
  // Moteur tournant : une seule écoute par cycle rapide, juste après l'envoi Warsha
  static unsigned long sliceFast = 0;
  if (state.engineRunning) {
    if (sliceFast == lastFast) return;
    sliceFast = lastFast;
  }
  if (!elm.monitorBegin()) {
    return finishCanScan("Écoute impossible : adaptateur sans moniteur CAN (ATS0, ATCAF0) ou bus autre que CAN 11 bits");
  }
  String err;
  const unsigned long start = millis();
  do {
    char cra[4];
    const bool probing = s.group >= 128;
    if (!probing) snprintf(cra, sizeof(cra), "%02XX", (unsigned)s.group);          // 00X … 7FX
    else          snprintf(cra, sizeof(cra), "%02X%X", (unsigned)s.busy[s.probe / 16], (unsigned)(s.probe % 16));
    bool full = false;
    if (elm.monitor(cra, s.windowMs, 0, canOnFrame, &s, full) < 0) {
      err = "L'adaptateur refuse l'écoute du bus (filtre ATCRA avec X ou moniteur ATMA)";
      break;
    }
    s.done++;
    if (full) s.full++;
    if (!probing) {
      if (full) {
        s.busy.push_back((uint8_t)s.group);   // réécouté identifiant par identifiant à la fin
        s.total += 16;
      }
      s.group++;
    } else {
      s.probe++;
    }
  } while (s.done < s.total && !state.engineRunning && millis() - start < CAN_SLICE_MS);
  elm.monitorEnd();
  if (err.length() || s.done >= s.total) finishCanScan(err);
}

// ─── VIN lu dans la voiture ──────────────────────────────────
// Autre voiture que la précédente : on oublie sa marque et son modèle. Le backend
// renvoie ceux du nouveau VIN (SET_VEHICLE) après l'avoir décodé.
static void applyEcuVin() {
  if (state.ecuVin.length() != 17) return;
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
  forgetPedalReads();
  // Nouveau contact : compteurs d'appuis repartis de 0, sous un nouveau numéro (le backend additionne)
  state.brakeSig.presses = 0;
  state.clutchSig.presses = 0;
  state.pedalSid = (uint16_t)(esp_random() % 65535) + 1;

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
  const bool ok = scanner.clear(message);
  if (ok) {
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
  bool pedalsChanged = false;
  if (doc["bsig"].is<const char*>() && setDidSignal(state.brakeSig, doc["bsig"].as<String>())) {
    Serial.printf("[PED] Contacteur de frein : %s\n", state.brakeSig.sig.length() ? state.brakeSig.sig.c_str() : "pas de lecture");
    pedalsChanged = true;
  }
  if (doc["csig"].is<const char*>() && setDidSignal(state.clutchSig, doc["csig"].as<String>())) {
    Serial.printf("[PED] Contacteur d'embrayage : %s\n", state.clutchSig.sig.length() ? state.clutchSig.sig.c_str() : "pas de lecture");
    pedalsChanged = true;
  }
  // Gardés en RAM avec le VIN de la voiture, renvoyés au backend : il les reprend s'il les a perdus
  if (pedalsChanged) {
    state.pedalVin = (state.brakeSig.sig.length() || state.clutchSig.sig.length())
                     ? (state.ecuVin.length() == 17 ? state.ecuVin : state.vehicle.vin) : String();
  }
  Serial.printf("[VEH] %s %s %s\n", state.vehicle.make.c_str(), state.vehicle.model.c_str(), state.vehicle.year.c_str());
}
#endif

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
    } else if (cmd == "SCAN_IDS") {
      startIdScan(c.payload);
    } else if (cmd == "SCAN_CAN") {
      startCanScan(c.payload);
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
  l.leverData = "";
  char h[3];
  for (size_t i = 0; i < data.size() && i < 16; i++) {
    snprintf(h, sizeof(h), "%02X", data[i]);
    l.leverData += h;
  }
  static String last;
  const String now = String(l.leverSt) + ":" + l.leverData;
  if (now != last) {
    last = now;
    Serial.printf("[LEV] %s → %s\n", state.leverSig.c_str(),
                  l.leverSt == 1 ? l.leverData.c_str() : l.leverSt == 2 ? "refusé" : l.leverSt == 3 ? "pas de réponse" : "impossible");
  }
}

// ─── Contacteurs de frein et d'embrayage (lectures réglées sur le site) ───
// À chaque cycle (au plus toutes les PEDAL_PERIOD_MS), contact mis ou moteur tournant (après
// l'envoi Warsha) ; refusé ou sans réponse : nouvel essai toutes les LEVER_RETRY_MS. Même requête
// pour les deux pédales (octets différents) : une seule lecture. Réponse brute décodée par le
// backend, jamais envoyée à Warsha. Pas pendant une recherche d'adresse (même calculateur).
static void logPedal(const char* name, const DidSignal& d, String& last) {
  const String now = String(d.st) + ":" + d.data;
  if (now == last) return;
  last = now;
  Serial.printf("[PED] %s %s → %s\n", name, d.sig.c_str(),
                d.st == 1 ? d.data.c_str() : d.st == 2 ? "refusé" : d.st == 3 ? "pas de réponse" : "impossible");
}

static bool pedalDue(const DidSignal& d) {
  if (!d.bus && (!d.tx || d.req.empty())) return false;
  // Message pas entendu sur le bus : nouvel essai plus tôt qu'une requête refusée (rien n'est envoyé)
  const unsigned long wait = (d.st <= 1) ? PEDAL_PERIOD_MS : (d.bus ? CAN_RETRY_MS : LEVER_RETRY_MS);
  return !d.readAt || millis() - d.readAt >= wait;
}

static void markRead(DidSignal& d) {
  d.readAt = millis();
  if (!d.readAt) d.readAt = 1;
}

// État décodé dans le boîtier (octet, masque et valeur « appuyé » du site) : appuis comptés à chaque
// lecture (plusieurs par seconde, rien de perdu entre deux envois), envoi immédiat au backend quand
// l'état change. Lecture ratée : dernier état gardé (relâché → raté → appuyé compte un appui).
static void decodePedal(DidSignal& d) {
  if (d.st != 1 || d.bitByte < 0 || (int)d.data.length() < (d.bitByte + 1) * 2) return;
  const uint8_t v = (uint8_t)strtoul(d.data.substring(d.bitByte * 2, d.bitByte * 2 + 2).c_str(), nullptr, 16);
  const int8_t p = (v & d.bitMask) == d.bitOn ? 1 : 0;
  if (p == d.pressed) return;
  if (p == 1 && d.pressed == 0) d.presses++;
  d.pressed = p;
  dtcChanged = true;   // appuyé / relâché envoyé tout de suite au backend
}

// Contacteur lu sur le bus CAN : premier message de son identifiant entendu en CAN_READ_MS au plus
struct CanGrab {
  uint8_t data[8];
  uint8_t len = 0;
  bool    got = false;
};

static void canGrabFrame(uint16_t, const uint8_t* data, uint8_t len, void* ctx) {
  CanGrab& g = *(CanGrab*)ctx;
  if (g.got) return;
  memcpy(g.data, data, len);
  g.len = len;
  g.got = true;
}

static void readCanSignal(DidSignal& d) {
  CanGrab g;
  bool full = false;
  char cra[4];
  snprintf(cra, sizeof(cra), "%03X", (unsigned)d.canId);
  const int n = elm.monitor(cra, CAN_READ_MS, 1, canGrabFrame, &g, full);
  d.st = n < 0 ? 4 : g.got ? 1 : 3;
  d.data = "";
  char h[3];
  for (uint8_t k = 0; g.got && k < g.len; k++) {
    snprintf(h, sizeof(h), "%02X", g.data[k]);
    d.data += h;
  }
  markRead(d);
}

static void readPedals() {
  static String lastBrake, lastClutch;
  DidSignal& b = state.brakeSig;
  DidSignal& c = state.clutchSig;
  if (state.idScan.running || state.canScan.running) return;
  // Messages du bus CAN : une seule écoute pour les deux pédales (même message : lu une fois)
  const bool bBus = b.bus && pedalDue(b);
  const bool cBus = c.bus && pedalDue(c);
  if (bBus || cBus) {
    if (elm.monitorBegin(false)) {   // un seul message par pédale : espaces gardés
      if (bBus) readCanSignal(b);
      if (cBus && bBus && c.canId == b.canId) {
        c.st = b.st;
        c.data = b.data;
        c.readAt = b.readAt;
      } else if (cBus) {
        readCanSignal(c);
      }
      elm.monitorEnd();
    } else {
      for (DidSignal* d : {&b, &c}) {
        if (!(d == &b ? bBus : cBus)) continue;
        d->st = 4;   // impossible : bus autre que CAN 11 bits ou adaptateur sans écoute
        d->data = "";
        markRead(*d);
      }
    }
  }
  // Requêtes 1A / 21 / 22 (même requête pour les deux pédales : lue une fois)
  std::vector<uint8_t> data;
  if (!b.bus && pedalDue(b)) {
    b.st = scanner.readDid(b.tx, b.req, data, b.rx);
    b.data = bytesHex(data, 40);
    markRead(b);
    if (!c.bus && c.tx == b.tx && c.rx == b.rx && c.req == b.req) {
      c.st = b.st;
      c.data = b.data;
      c.readAt = b.readAt;
    }
  }
  if (!c.bus && pedalDue(c)) {
    c.st = scanner.readDid(c.tx, c.req, data, c.rx);
    c.data = bytesHex(data, 40);
    markRead(c);
  }
  decodePedal(b);
  decodePedal(c);
  if (b.sig.length()) logPedal("Frein", b, lastBrake);
  if (c.sig.length()) logPedal("Embrayage", c, lastClutch);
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
    readPedals();  // contacteurs de frein et d'embrayage (réglés sur le site)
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
  readPedals();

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

  Serial.printf("[RAM] Libre au démarrage : %u o\n", (unsigned)ESP.getFreeHeap());
  scanner.setUdsEnabled(OBD_UDS_SCAN != 0);
  webServer.begin();

  obdSerial.begin(9600, SERIAL_8N1, OBD_RX_PIN, OBD_TX_PIN);
  delay(300);
  // La recherche de la voiture peut durer longtemps (vitesses UART, protocoles) :
  // elle se fait dans loop(), une fois la page web en route.
  state.obdReady = false;
  state.connMode = elm.getConnTypeName();
  obdRetryDelay = 3000;
  lastObdRetry = millis();
}

// ─── LOOP ────────────────────────────────────────────────────
void loop() {
  webServer.handle();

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
  // Un essai peut bloquer longtemps (balayage des vitesses UART et des protocoles) :
  // la pause entre deux essais grandit de 5 s à 30 s pour laisser vivre la page web
  // et l'envoi vers Render quand aucune voiture n'est branchée.
  if (!state.obdReady && millis() - lastObdRetry >= obdRetryDelay) {
    state.obdReady = elm.retryConnection();
    state.obdHint = elm.status().hint;
    state.connMode = elm.getConnTypeName();
    state.live.battVolt = voltOrNan(elm.status().voltage);
    if (state.obdReady) {
      obdRetryDelay = 5000;
      onObdConnected();
      if (state.obdReady) checkEngineAfterConnect();
    } else {
      obdRetryDelay = min(30000UL, obdRetryDelay + 5000UL);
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

  // Contacteurs de pédales : relus aussi entre deux cycles (plusieurs fois par seconde), seulement
  // s'il reste le temps d'une lecture avant le cycle suivant (l'envoi Warsha garde son rythme)
  if (state.obdReady) {
    const unsigned long now = millis();
    const bool room = state.engineRunning ? now - lastFast + PEDAL_READ_MS <= LIVE_REFRESH_MS
                                          : now - lastEnginePoll + PEDAL_READ_MS <= ENGINE_POLL_MS;
    if (room) readPedals();
  }

  // Recherche d'adresse demandée par le site : un morceau de la plage à chaque tour
  if (state.idScan.running || state.idScan.results.length()) idScanSlice();
  // Écoute du bus CAN demandée par le site : quelques groupes d'identifiants à chaque tour
  if (state.canScan.running || state.canScan.results.length()) canScanSlice();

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
