#include "elm327.h"
#include "config.h"
#include <Preferences.h>
#include "esp_bt.h"

// ─── Contrôleur Bluetooth en mode classique seul ─────────────
// Le cœur Arduino démarre le contrôleur en mode double (classique + BLE) et garde
// la mémoire du BLE, inutile pour un dongle ELM327. Comme l'exemple ESP-IDF
// "bt_spp", on rend cette mémoire au tas avant le premier démarrage : il en reste
// alors assez pour l'envoi HTTPS vers Render. BluetoothSerial::begin() trouve
// ensuite le contrôleur déjà actif et l'utilise tel quel.
static bool s_bleMemReleased = false;

static bool startClassicBtController() {
  if (esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_ENABLED) return true;
  if (!s_bleMemReleased) {
    esp_bt_controller_mem_release(ESP_BT_MODE_BLE);   // une seule fois, avant le 1er init
    s_bleMemReleased = true;
  }
  if (esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_IDLE) {
    esp_bt_controller_config_t cfg = BT_CONTROLLER_INIT_CONFIG_DEFAULT();
    cfg.mode = ESP_BT_MODE_CLASSIC_BT;
    if (esp_bt_controller_init(&cfg) != ESP_OK) return false;
    while (esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_IDLE) {}
  }
  if (esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_INITED) {
    if (esp_bt_controller_enable(ESP_BT_MODE_CLASSIC_BT) != ESP_OK) return false;
  }
  return esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_ENABLED;
}

// ═══════════════════════════════════════════════════════════════
//  elm327.cpp — Driver Hybride Bluetooth (Dongle) & UART (SparkFun)
// ═══════════════════════════════════════════════════════════════

ELM327::ELM327(HardwareSerial& serial) : _uart(serial) {
  _stream = &_uart;
}

// ─── Vider le buffer de communication ────────────────────────
void ELM327::_flush() {
  if (!_stream) return;
  delay(10);
  while (_stream->available()) {
    _stream->read();
    delay(1);
  }
}

// ─── Envoyer commande + lire réponse ─────────────────────────
String ELM327::send(const String& cmd, int timeout_ms) {
  if (!_stream) return "";
  _flush();
  _stream->println(cmd);
  String resp = "";
  const unsigned long t = millis();
  bool prompt = false;
  while (millis() - t < (unsigned long)timeout_ms && !prompt) {
    while (_stream->available()) {
      char c = _stream->read();
      if (c == '>') { prompt = true; break; }
      if (c == '\r' || c == '\n') {
        // L'ELM termine chaque ligne par '\r' (ATL0) : on garde un séparateur de ligne,
        // sinon les réponses multi-lignes (plusieurs ECU, trames CAN longues) se collent.
        if (resp.length() > 0 && resp[resp.length() - 1] != '\n') resp += '\n';
      } else if (c >= 32 && c <= 126) {
        resp += c;
      }
    }
    if (!prompt) yield();
  }
  resp.trim();
#if LOG_OBD_RAW
  // Échange brut sur le port série : "[OBD] 010C → 41 0C 1A F8 (42 ms)"
  String shown = resp;
  shown.replace("\n", " | ");
  Serial.printf("[OBD] %s → %s (%lu ms%s)\n", cmd.c_str(), shown.length() ? shown.c_str() : "(vide)",
                millis() - t, prompt ? "" : ", pas de fin de réponse");
#endif
  return resp;
}

// ─── En-têtes ON/OFF (ATH1 / ATH0) ───────────────────────────
void ELM327::setHeaders(bool on) {
  if (_headersOn == on) return;
  send(on ? "ATH1" : "ATH0", 400);
  _headersOn = on;
}

// ─── Requête multi-ECU (en-têtes ON) ─────────────────────────
std::vector<obd::EcuMessage> ELM327::query(const String& cmd, int timeout_ms) {
  setHeaders(true);
  String raw = send(cmd, timeout_ms);
  _lastRaw = raw;
  return obd::parseHeaderedResponse(std::string(raw.c_str()), _status.bus);
}

// ─── Extraction d'octets PID (en-têtes OFF) ──────────────────
bool ELM327::pidBytes(const String& raw, uint8_t respMode, uint8_t pid, uint8_t* out, int n, int skip) {
  // Seuls les jetons hexadécimaux de 2 caractères comptent ("NO DATA", "SEARCHING..." ignorés)
  uint8_t tok[64];
  int cnt = 0;
  int i = 0;
  const int len = raw.length();
  while (i < len && cnt < 64) {
    while (i < len && (raw[i] == ' ' || raw[i] == '\n')) i++;
    int st = i;
    while (i < len && raw[i] != ' ' && raw[i] != '\n') i++;
    if (i - st == 2 && isxdigit(raw[st]) && isxdigit(raw[st + 1])) {
      tok[cnt++] = (uint8_t)strtol(raw.substring(st, i).c_str(), nullptr, 16);
    }
  }
  for (int k = 0; k + 1 < cnt; k++) {
    if (tok[k] == respMode && tok[k + 1] == pid) {
      int base = k + 2 + skip;
      if (base + n > cnt) return false;
      for (int j = 0; j < n; j++) out[j] = tok[base + j];
      return true;
    }
  }
  return false;
}

// ─── Numéro de protocole actif (ATDPN) ───────────────────────
void ELM327::_detectProtocolNumber() {
  String r = send("ATDPN", 600);
  r.trim();
  int num = 0;
  // Réponse "6" ou "A6" (A = choisi automatiquement) : on garde le dernier chiffre hexadécimal
  for (int i = r.length() - 1; i >= 0; i--) {
    char c = r[i];
    if (isxdigit(c)) {
      num = (c <= '9') ? (c - '0') : (toupper(c) - 'A' + 10);
      break;
    }
  }
  _status.protoNum = num;
  _status.bus = obd::busFromProtocolNumber(num);
  Serial.printf("[ELM] Protocole n°%X → bus %s\n", num,
    _status.bus == obd::Bus::CAN11 ? "CAN 11 bits" :
    _status.bus == obd::Bus::CAN29 ? "CAN 29 bits" :
    _status.bus == obd::Bus::KLINE ? "K-Line / J1850" : "inconnu");
}

// ─── Mesure de la tension batterie OBD (ATRV) ────────────────
float ELM327::readVoltage() {
  String r = send("ATRV", 1000);
  float volt = 0.0f;
  int vIdx = r.indexOf('V');
  if (vIdx < 0) vIdx = r.indexOf('v');
  if (vIdx > 0) {
    String numStr = "";
    for (int i = 0; i < vIdx; i++) {
      char c = r.charAt(i);
      if ((c >= '0' && c <= '9') || c == '.') numStr += c;
    }
    if (numStr.length() > 0) volt = numStr.toFloat();
  } else {
    volt = r.toFloat();
  }
  _status.voltage = volt;
  return volt;
}

// ─── Parser un octet de données OBD ──────────────────────────
int ELM327::parseByte(const String& raw, int byteOffset) {
  int idx = raw.indexOf("41");
  if (idx < 0) return -1;
  String s = raw.substring(idx);
  s.trim();

  String tokens[16];
  int cnt = 0;
  String cur = "";
  for (int i = 0; i <= (int)s.length() && cnt < 16; i++) {
    char c = (i < (int)s.length()) ? s[i] : ' ';
    if (c == ' ' || c == '\n' || c == '>') {
      if (cur.length() > 0) { tokens[cnt++] = cur; cur = ""; }
    } else {
      cur += c;
    }
  }
  int dataIdx = byteOffset + 2;
  if (dataIdx >= cnt) return -1;
  return (int)strtol(tokens[dataIdx].c_str(), nullptr, 16);
}

// ─── Lire un PID OBD ─────────────────────────────────────────
String ELM327::readPID(const String& pid, int timeout_ms) {
  setHeaders(false);
  return send(pid, timeout_ms);
}

// ─── Configuration de base de la puce ELM ────────────────────
void ELM327::_configChip() {
  send("ATE0");   // Echo off
  send("ATL0");   // LF off
  send("ATS1");   // Espaces ON
  send("ATH0");   // Headers off
  _headersOn = false;
  send("ATKW0");  // Ignorer validation stricte des keywords ISO/KWP (indispensable Renault)
  send("ATAT1");  // Adaptive Timing ON
  send("ATST96"); // Timeout ~600ms
}

// ─── Libérer le bus OBD entre essais ─────────────────────────
void ELM327::_releaseBus() {
  send("ATPC", 300);   // Protocol Close
  delay(200);
  send("ATE0", 200);
  send("ATH0", 200);
  _headersOn = false;
  _flush();
}

// ─── Tester un baud rate UART (SparkFun) ─────────────────────
bool ELM327::_tryBaud(int baud) {
  Serial.printf("[ELM-UART] Test baud %d...\n", baud);
  _uart.end();
  delay(50);
  _uart.begin(baud, SERIAL_8N1, OBD_RX_PIN, OBD_TX_PIN);
  delay(150);
  _flush();
  _uart.println("ATZ");
  String r = "";
  unsigned long t = millis();
  while (millis() - t < 2000) {
    while (_uart.available()) {
      char c = _uart.read();
      if (c >= 32 && c <= 126) r += c;
    }
    if (r.indexOf('>') >= 0) break;
    yield();
  }
  r.trim();
  Serial.printf("[ELM-UART] ATZ @%d baud -> '%s'\n", baud, r.c_str());
  if (r.length() > 0 && (r.indexOf("ELM") >= 0 || r.indexOf(">") >= 0 || r.indexOf("OK") >= 0)) {
    int v = r.indexOf("ELM");
    if (v >= 0) {
      int len = (int)r.length() - v;
      if (len > 14) len = 14;
      _status.elmVersion = r.substring(v, v + len);
    } else {
      _status.elmVersion = "ELM327 UART v1.4b";
    }
    _status.elmVersion.trim();
    Serial.printf("[ELM-UART] ✓ Baud %d OK — %s\n", baud, _status.elmVersion.c_str());
    return true;
  }
  return false;
}

// ─── Tester un protocole OBD ─────────────────────────────────
bool ELM327::_tryProtocol(const char* proto, const char* name) {
  Serial.printf("[%s] Essai %s (%s)...\n", getConnTypeName().c_str(), name, proto);

  bool isCAN29 = (strncmp(proto, "ATSP7", 5) == 0) || (strncmp(proto, "ATSP9", 5) == 0);
  bool isCAN11 = (strncmp(proto, "ATSP6", 5) == 0) || (strncmp(proto, "ATSP8", 5) == 0);
  bool isKLine = (strncmp(proto, "ATSP3", 5) == 0) ||
                 (strncmp(proto, "ATSP4", 5) == 0) ||
                 (strncmp(proto, "ATSP5", 5) == 0);
  bool isAuto  = (strcmp(proto, "ATSP0") == 0);

  // Un en-tête posé lors d'un essai précédent (ex : K-Line C0 33 F1) fausserait les essais CAN :
  // on repart des valeurs par défaut de l'ELM pour la recherche automatique.
  if (isAuto) {
    send("ATD", 1000);
    _configChip();
  }

  send(proto, 600);
  delay(200);

  if (isCAN11) {
    send("ATSH 7DF", 300);           // requête fonctionnelle OBD 11 bits
  } else if (isCAN29) {
    send("ATCP 18", 300);            // priorité 29 bits
    send("ATSH DB 33 F1", 300);      // requête fonctionnelle OBD 29 bits (18 DB 33 F1)
  }

  // En-tête fonctionnel OBD selon le protocole
  // (ISO 9141-2 = 68 6A F1 ; KWP2000 = C0 33 F1 ; CAN = 7DF par défaut de l'ELM)
  const char* klineHeader = (strncmp(proto, "ATSP3", 5) == 0) ? "ATSH 68 6A F1" : "ATSH C0 33 F1";
  if (isKLine) {
    send(klineHeader, 300);
    delay(100);
  }

  int to = isAuto ? 8000 : (isKLine ? 5000 : 3000);
  String r = send("0100", to);
  Serial.printf("[%s] 0100 -> '%s'\n", getConnTypeName().c_str(), r.c_str());

  // 2e essai utile seulement si la ligne était occupée ou l'init ratée.
  // "CAN ERROR" = pas de bus CAN sur la prise : inutile d'insister. ATSP0 : déjà long.
  const bool retryUseful = !isAuto && r.indexOf("CAN ERROR") < 0 &&
                           (r.indexOf("UNABLE") >= 0 || r.indexOf("ERROR") >= 0 || r.indexOf("BUS BUSY") >= 0);
  if (retryUseful) {
    Serial.printf("[%s] ⚠ Pas de réponse valide — pause 1s et retry...\n", getConnTypeName().c_str());
    _releaseBus();
    delay(500);
    send(proto, 600);
    delay(200);
    if (isKLine) { send(klineHeader, 300); delay(100); }
    r = send("0100", to);
    Serial.printf("[%s] 0100 (retry) -> '%s'\n", getConnTypeName().c_str(), r.c_str());
  }

  _lastProtoResponse = r;
  bool ok = (r.indexOf("41") >= 0 &&
             r.indexOf("NO DATA") < 0 &&
             r.indexOf("ERROR")   < 0 &&
             r.indexOf("UNABLE")  < 0);

  if (ok) {
    _status.protocol = name;
    Serial.printf("[%s] ✓ Protocole connecté : %s\n", getConnTypeName().c_str(), name);
    _detectProtocolNumber();
  } else {
    _releaseBus();
    yield();
  }
  return ok;
}

// ─── Recherche de protocole ──────────────────────────────────
bool ELM327::tryConnectProtocol() {
  _status.ready = false;
  Serial.printf("[%s] Recherche du protocole véhicule (%d protocoles configurés)...\n",
    getConnTypeName().c_str(), OBD_PROTO_COUNT);

  _configChip();

  // Le dernier protocole qui a fonctionné (mémorisé) est essayé en premier
  Preferences p;
  p.begin("obd", false);
  const int preferred = p.getChar("proto_i", -1);
  int order[OBD_PROTO_COUNT];
  int n = 0;
  if (preferred >= 0 && preferred < OBD_PROTO_COUNT) order[n++] = preferred;
  for (int i = 0; i < OBD_PROTO_COUNT; i++) if (i != preferred) order[n++] = i;

  int klineTried = 0, klineBusy = 0;
  for (int k = 0; k < n; k++) {
    const int i = order[k];
    const bool kline = strncmp(OBD_PROTOCOLS[i], "ATSP3", 5) == 0 || strncmp(OBD_PROTOCOLS[i], "ATSP4", 5) == 0 ||
                       strncmp(OBD_PROTOCOLS[i], "ATSP5", 5) == 0;
    if (_tryProtocol(OBD_PROTOCOLS[i], OBD_PROTO_NAMES[i])) {
      _status.ready = true;
      if (i != preferred && strcmp(OBD_PROTOCOLS[i], "ATSP0") != 0) p.putChar("proto_i", (int8_t)i);
      break;
    }
    if (kline) {
      klineTried++;
      if (_lastProtoResponse.indexOf("BUS BUSY") >= 0) klineBusy++;
    }
  }
  p.end();

  if (!_status.ready) {
    // Toutes les tentatives K-Line trouvent la ligne occupée : un autre appareil parle déjà
    if (klineTried > 0 && klineBusy == klineTried) {
      _status.hint = "Ligne K occupée (BUS BUSY) : débranchez l'autre adaptateur OBD (dongle Bluetooth, téléphone connecté) "
                     "ou vérifiez le câble OBD-DB9 (ligne K = broche 7 de la prise OBD)";
    } else {
      _status.hint = "La voiture ne répond sur aucun protocole : contact mis ? prise OBD bien branchée ?";
    }
    Serial.printf("[%s] ✗ Aucun protocole OBD n'a répondu. %s\n", getConnTypeName().c_str(), _status.hint.c_str());
    return false;
  }
  _status.hint = "";

  Serial.printf("[%s] ✓ Prêt | %s | Protocole=%s | %s\n",
    getConnTypeName().c_str(),
    _status.deviceInfo.c_str(),
    _status.protocol.c_str(),
    _status.elmVersion.c_str());
  return true;
}

// ─── Init UART (Carte SparkFun) ──────────────────────────────
bool ELM327::beginUART() {
  _status.ready = false;
  _status.connType = OBD_CONN_UART;
  _status.deviceInfo = "SparkFun UART (pins 16/17)";
  _stream = &_uart;

  Serial.println("\n[ELM-UART] ═══ INIT SPARKFUN OBD-II UART ═══");

  bool baudOk = false;
  if (_status.baud > 0) {
    baudOk = _tryBaud(_status.baud);
  }
  if (!baudOk) {
    for (int i = 0; i < OBD_BAUD_COUNT; i++) {
      if (_tryBaud(OBD_BAUDS[i])) {
        _status.baud = OBD_BAUDS[i];
        baudOk = true;
        break;
      }
      delay(200);
    }
  }

  if (!baudOk) {
    Serial.println("[ELM-UART] ✗ Aucun baud ne répond — vérifier câblage TX/RX (pins 16/17)");
    return false;
  }

  delay(200);
  Serial.println("[ELM-UART] Configuration de la puce...");
  _configChip();

  float v = readVoltage();
  Serial.printf("[ELM-UART] Tension batterie OBD (ATRV) : %.1f V\n", v);

  return tryConnectProtocol();
}

// ─── Init Bluetooth Direct par Adresse MAC (Dongle ELM327) ────
bool ELM327::beginBluetooth(const uint8_t mac[6], const char* pin) {
  _status.ready = false;
  _status.connType = OBD_CONN_BT;
  _status.deviceInfo = "Bluetooth: 01:23:45:67:89:BA";
  _status.baud = 0;

  Serial.println("\n[ELM-BT] ═══ INIT ELM327 BLUETOOTH MASTER ═══");
  Serial.printf("[ELM-BT] Connexion directe par adresse MAC : %02X:%02X:%02X:%02X:%02X:%02X (PIN: %s)...\n",
    mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], pin);

  if (!_btStarted) {
    // Libère la mémoire BLE (inutile) avant de mesurer la RAM disponible
    if (!s_bleMemReleased && esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_IDLE) {
      esp_bt_controller_mem_release(ESP_BT_MODE_BLE);
      s_bleMemReleased = true;
    }
    // Pas assez de RAM : le démarrage du Bluetooth planterait l'ESP32 (bta_sys_init)
    const uint32_t freeHeap = ESP.getFreeHeap();
    Serial.printf("[ELM-BT] RAM libre avant démarrage : %u o (bloc max %u o)\n",
                  (unsigned)freeHeap, (unsigned)ESP.getMaxAllocHeap());
    if (freeHeap < BT_MIN_FREE_HEAP) {
      _btError = "Mémoire insuffisante pour démarrer le Bluetooth";
      Serial.println("[ELM-BT] ✗ " + _btError);
      return false;
    }
    // Marqueur en mémoire permanente : si l'ESP32 plante pendant le démarrage,
    // main.cpp repasse en mode câble au redémarrage (évite une boucle de plantages)
    Preferences guard;
    guard.begin("obd", false);
    guard.putBool("bt_try", true);
    _bt.setPin(pin);
    const bool started = startClassicBtController() && _bt.begin(BT_CLIENT_NAME, true);   // true = Master mode
    guard.putBool("bt_try", false);
    guard.end();
    if (!started) {
      _btError = "Échec du démarrage de la pile Bluetooth";
      Serial.println("[ELM-BT] ✗ " + _btError);
      return false;
    }
    _btError = "";
    _btStarted = true;
    Serial.printf("[ELM-BT] RAM libre Bluetooth actif : %u o (bloc max %u o)\n",
                  (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
    Serial.println("[ELM-BT] ✓ Pile Bluetooth ESP32 Master active");
  }

  _stream = &_bt;

  // Si déjà connecté, on teste
  bool connected = _bt.connected(100);
  if (!connected) {
    // 1. Adresse connue : config.h (si ce n'est pas l'exemple) ou trouvée lors d'une recherche précédente
    static const uint8_t kPlaceholderMac[6] = {0x01, 0x23, 0x45, 0x67, 0x89, 0xBA};
    static bool usePinAlt = false;   // alterne 1234 / 0000 d'un essai à l'autre
    uint8_t target[6];
    bool haveTarget = false;
    if (memcmp(mac, kPlaceholderMac, 6) != 0) {
      memcpy(target, mac, 6);
      haveTarget = true;
    } else {
      Preferences p;
      p.begin("obd", true);
      haveTarget = p.getBytes("bt_mac", target, 6) == 6;
      p.end();
    }
    if (haveTarget) {
      _bt.setPin(usePinAlt ? BT_PIN_ALT : pin);
      Serial.printf("[ELM-BT] ➔ Connexion à %02X:%02X:%02X:%02X:%02X:%02X (PIN %s)…\n",
                    target[0], target[1], target[2], target[3], target[4], target[5],
                    usePinAlt ? BT_PIN_ALT : pin);
      connected = _bt.connect(target);
      if (!connected) usePinAlt = !usePinAlt;
    }

    // 2. Recherche courte des dongles OBD à portée (au lieu de 30 s de recherche par nom)
    if (!connected) {
      Serial.printf("[ELM-BT] ➔ Recherche des dongles OBD (%d s)…\n", BT_SCAN_MS / 1000);
      BTScanResults* res = _bt.discover(BT_SCAN_MS);
      BTAdvertisedDevice* best = nullptr;
      static const char* const kNames[] = {"OBD", "ELM", "V-LINK", "VLINK", "VGATE", "ICAR", "KONNWEI", "VIECAR"};
      for (int i = 0; res && i < res->getCount(); i++) {
        BTAdvertisedDevice* d = res->getDevice(i);
        if (!d || !d->haveName()) continue;
        String name = String(d->getName().c_str());
        name.toUpperCase();
        bool looksObd = false;
        for (auto k : kNames) if (name.indexOf(k) >= 0) { looksObd = true; break; }
        Serial.printf("[ELM-BT]    %s  %s  %d dBm%s\n", d->getAddress().toString().c_str(),
                      d->getName().c_str(), d->getRSSI(), looksObd ? "  ← dongle OBD" : "");
        if (looksObd && (!best || d->getRSSI() > best->getRSSI())) best = d;
      }
      if (best) {
        uint8_t found[6];
        memcpy(found, *best->getAddress().getNative(), 6);
        _bt.discoverClear();
        _bt.setPin(pin);
        connected = _bt.connect(found);
        if (!connected) {
          _bt.setPin(BT_PIN_ALT);
          connected = _bt.connect(found);
        }
        if (connected) {
          Preferences p;
          p.begin("obd", false);
          p.putBytes("bt_mac", found, 6);   // prochaine fois : connexion directe
          p.end();
          memcpy(target, found, 6);
        }
      } else {
        _bt.discoverClear();
        Serial.println("[ELM-BT] Aucun dongle OBD trouvé (contact mis ? Bluetooth du téléphone éteint ?)");
      }
    }
  }

  if (!connected) {
    Serial.println("[ELM-BT] ✗ Échec de connexion Bluetooth à l'ELM327.");
    // On coupe la pile Bluetooth entre deux essais : la radio et la RAM reviennent au Wi-Fi,
    // la page locale répond et les commandes du site (ex. retour au câble) arrivent.
    _stopBluetooth();
    return false;
  }

  Serial.println("[ELM-BT] ✓ Connecté avec succès à l'ELM327 !");
  _status.deviceInfo = "BT: 01:23:45:67:89:BA (Connecté)";

  // Vider les caractères parasites reçus à la connexion
  delay(600);
  _flush();

  // Test ATZ
  String r = send("ATZ", 2500);
  Serial.printf("[ELM-BT] ATZ -> '%s'\n", r.c_str());
  if (r.indexOf("ELM") >= 0) {
    int v = r.indexOf("ELM");
    int len = (int)r.length() - v;
    if (len > 16) len = 16;
    _status.elmVersion = r.substring(v, v + len);
    _status.elmVersion.trim();
  } else {
    _status.elmVersion = "ELM327 BT v1.5";
  }

  _configChip();

  float v = readVoltage();
  Serial.printf("[ELM-BT] Tension batterie OBD (ATRV) : %.1f V\n", v);

  return tryConnectProtocol();
}

// ─── Modes de connexion ──────────────────────────────────────
const char* ELM327::modeKey(int mode) {
  return mode == OBD_MODE_UART ? "uart" : mode == OBD_MODE_BT ? "bt" : "auto";
}

int ELM327::modeFromKey(const String& k) {
  if (k == "uart" || k == "cable") return OBD_MODE_UART;
  if (k == "bt" || k == "bluetooth") return OBD_MODE_BT;
  if (k == "auto") return OBD_MODE_AUTO;
  return -1;
}

// ─── Initialisation selon le mode choisi ─────────────────────
bool ELM327::begin(int mode) {
  _mode = mode;
  Serial.printf("\n[ELM] Mode de connexion : %s\n", modeKey(mode));
  if (mode == OBD_MODE_UART) return beginUART();
  if (mode == OBD_MODE_AUTO) _autoBtTried = true;
  bool ok = beginBluetooth();
  if (!ok && mode == OBD_MODE_AUTO) {
    Serial.println("\n[ELM] ⚡ BT indisponible → essai par câble (UART)...");
    return beginUART();
  }
  return ok;
}

// ─── Arrêt complet de la pile Bluetooth ──────────────────────
// Bluetooth classique + Wi-Fi + HTTPS ne tiennent pas ensemble en RAM sur ESP32 :
// quand le Bluetooth ne sert pas, on l'arrête pour libérer ~40 Ko.
void ELM327::_stopBluetooth() {
  if (!_btStarted) return;
  _bt.disconnect();
  _bt.end();
  _btStarted = false;
  if (_stream == &_bt) _stream = &_uart;
  Serial.printf("[ELM-BT] Pile Bluetooth arrêtée (RAM libre %u o, bloc max %u o)\n",
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
}

// ─── Couper la liaison actuelle ──────────────────────────────
void ELM327::disconnect() {
  if (_status.connType == OBD_CONN_BT && _btStarted && _bt.connected(50)) {
    _bt.disconnect();
    Serial.println("[ELM-BT] Déconnecté");
  }
  if (_mode != OBD_MODE_BT) _stopBluetooth();
  _status.ready = false;
  _status.protocol = "—";
  _status.protoNum = 0;
  _status.bus = obd::Bus::UNKNOWN;
  _headersOn = false;
}

// ─── Reconnexion automatique ─────────────────────────────────
bool ELM327::retryConnection() {
  // En mode auto, si le câble a déjà répondu, on reste sur le câble
  // Mode auto : le Bluetooth n'est essayé qu'une fois, ensuite on cherche sur le câble
  const bool useUart = (_mode == OBD_MODE_UART) || (_mode == OBD_MODE_AUTO && _autoBtTried);
  if (!useUart) {
    if (!_btStarted || !_bt.connected(100)) {
      return (_mode == OBD_MODE_AUTO) ? begin(OBD_MODE_AUTO) : beginBluetooth();
    }
    float v = readVoltage();
    Serial.printf("[ELM-BT] Tension = %.1f V — Connexion au protocole...\n", v);
    return tryConnectProtocol();
  } else {
    if (_status.baud == 0) return beginUART();
    _stream = &_uart;                 // après un passage par le Bluetooth
    _status.connType = OBD_CONN_UART;
    float v = readVoltage();
    if (v < 7.0f) {
      Serial.printf("[ELM-UART] ⚠ Tension OBD = %.1f V (contact coupé)\n", v);
      return false;
    }
    Serial.printf("[ELM-UART] ✓ Tension OBD = %.1f V — Contact détecté ! Connexion...\n", v);
    return tryConnectProtocol();
  }
}
