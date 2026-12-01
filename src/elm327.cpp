#include "elm327.h"
#include "config.h"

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
  unsigned long t = millis();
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

  if (r.indexOf("UNABLE") >= 0 || r.indexOf("ERROR") >= 0 || r.indexOf("BUS BUSY") >= 0) {
    Serial.printf("[%s] ⚠ Pas de réponse valide — pause 1s et retry...\n", getConnTypeName().c_str());
    _releaseBus();
    delay(500);
    send(proto, 600);
    delay(200);
    if (isKLine) { send(klineHeader, 300); delay(100); }
    r = send("0100", to);
    Serial.printf("[%s] 0100 (retry) -> '%s'\n", getConnTypeName().c_str(), r.c_str());
  }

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

  for (int i = 0; i < OBD_PROTO_COUNT; i++) {
    if (_tryProtocol(OBD_PROTOCOLS[i], OBD_PROTO_NAMES[i])) {
      _status.ready = true;
      break;
    }
  }

  if (!_status.ready) {
    Serial.printf("[%s] ✗ Aucun protocole OBD n'a répondu.\n", getConnTypeName().c_str());
    return false;
  }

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
    _bt.setPin(pin);
    if (!_bt.begin(BT_CLIENT_NAME, true)) { // true = Master mode
      Serial.println("[ELM-BT] ✗ Échec démarrage pile Bluetooth Master");
      return false;
    }
    _btStarted = true;
    Serial.println("[ELM-BT] ✓ Pile Bluetooth ESP32 Master active");
  }

  _stream = &_bt;

  // Si déjà connecté, on teste
  bool connected = _bt.connected(100);
  if (!connected) {
    _bt.disconnect();
    delay(400);

    // 1. Essai direct par adresse MAC (rapide et infaillible)
    Serial.println("[ELM-BT] ➔ Tentative de connexion directe via MAC...");
    connected = _bt.connect((uint8_t*)mac);

    // Double-check faux-négatif ESP32
    if (!connected) {
      delay(800);
      connected = _bt.connected(500);
    }

    // 2. Si échec avec PIN 1234, essai PIN 0000
    if (!connected) {
      Serial.println("[ELM-BT] ➔ Essai avec PIN alternatif 0000...");
      _bt.setPin(BT_PIN_ALT);
      delay(300);
      connected = _bt.connect((uint8_t*)mac);
      if (!connected) {
        delay(800);
        connected = _bt.connected(500);
      }
    }

    // 3. Fallback par nom "OBDII"
    if (!connected) {
      Serial.println("[ELM-BT] ➔ Essai par nom 'OBDII'...");
      _bt.setPin(pin);
      connected = _bt.connect("OBDII");
      if (!connected) {
        delay(800);
        connected = _bt.connected(500);
      }
    }
  }

  if (!connected) {
    Serial.println("[ELM-BT] ✗ Échec de connexion Bluetooth à l'ELM327.");
    Serial.println("[ELM-BT] IMPORTANT : Vérifiez que le Bluetooth de votre téléphone est ÉTEINT !");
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
  bool ok = beginBluetooth();
  if (!ok && mode == OBD_MODE_AUTO) {
    Serial.println("\n[ELM] ⚡ BT indisponible → essai par câble (UART)...");
    return beginUART();
  }
  return ok;
}

// ─── Couper la liaison actuelle ──────────────────────────────
void ELM327::disconnect() {
  if (_status.connType == OBD_CONN_BT && _btStarted && _bt.connected(50)) {
    _bt.disconnect();
    Serial.println("[ELM-BT] Déconnecté");
  }
  _status.ready = false;
  _status.protocol = "—";
  _status.protoNum = 0;
  _status.bus = obd::Bus::UNKNOWN;
  _headersOn = false;
}

// ─── Reconnexion automatique ─────────────────────────────────
bool ELM327::retryConnection() {
  // En mode auto, si le câble a déjà répondu, on reste sur le câble
  const bool useUart = (_mode == OBD_MODE_UART) ||
                       (_mode == OBD_MODE_AUTO && _status.connType == OBD_CONN_UART && _status.baud > 0);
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
