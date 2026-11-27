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
  while (millis() - t < (unsigned long)timeout_ms) {
    while (_stream->available()) {
      char c = _stream->read();
      if (c == '\n') {
        resp += ' ';
      } else if (c >= 32 && c <= 126) {
        resp += c;
      }
    }
    if (resp.indexOf('>') >= 0) break;
    yield();
  }
  resp.trim();
  return resp;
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
  return send(pid, timeout_ms);
}

// ─── Configuration de base de la puce ELM ────────────────────
void ELM327::_configChip() {
  send("ATE0");   // Echo off
  send("ATL0");   // LF off
  send("ATS1");   // Espaces ON
  send("ATH0");   // Headers off
  send("ATKW0");  // Ignorer validation stricte des keywords ISO/KWP (indispensable Renault)
  send("ATAT1");  // Adaptive Timing ON
  send("ATST96"); // Timeout ~600ms
}

// ─── Libérer le bus OBD entre essais ─────────────────────────
void ELM327::_releaseBus() {
  send("ATPC", 300);   // Protocol Close
  delay(200);
  send("ATE0", 200);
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

  send(proto, 600);
  delay(200);

  bool isCAN   = (strncmp(proto, "ATSP6", 5) == 0) ||
                 (strncmp(proto, "ATSP7", 5) == 0) ||
                 (strncmp(proto, "ATSP8", 5) == 0);
  bool isKLine = (strncmp(proto, "ATSP3", 5) == 0) ||
                 (strncmp(proto, "ATSP4", 5) == 0) ||
                 (strncmp(proto, "ATSP5", 5) == 0);
  bool isAuto  = (strcmp(proto, "ATSP0") == 0);

  // Pour K-Line, ciblage fonctionnel standard 33
  if (isKLine) {
    send("ATSH C0 33 F1", 300);
    delay(100);
  } else {
    // Pour CAN ou Auto, laisser le standard broadcast 7DF
    send("ATH0", 200);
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
    if (isKLine) { send("ATSH C0 33 F1", 300); delay(100); }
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

// ─── Initialisation selon le mode configuré ───────────────────
bool ELM327::begin(int mode) {
  if (mode == OBD_MODE_BT) {
    bool ok = beginBluetooth();
    if (!ok && OBD_BT_FALLBACK_UART) {
      Serial.println("\n[ELM] ⚡ BT indisponible → Fallback automatique sur UART (câble)...");
      return beginUART();
    }
    return ok;
  } else {
    return beginUART();
  }
}

// ─── Reconnexion automatique ─────────────────────────────────
bool ELM327::retryConnection() {
  if (_status.connType == OBD_CONN_BT) {
    if (!_btStarted || !_bt.connected(100)) {
      return beginBluetooth();
    }
    float v = readVoltage();
    Serial.printf("[ELM-BT] Tension = %.1f V — Connexion au protocole...\n", v);
    return tryConnectProtocol();
  } else {
    if (_status.baud == 0) return beginUART();
    float v = readVoltage();
    if (v < 7.0f) {
      Serial.printf("[ELM-UART] ⚠ Tension OBD = %.1f V (contact coupé)\n", v);
      return false;
    }
    Serial.printf("[ELM-UART] ✓ Tension OBD = %.1f V — Contact détecté ! Connexion...\n", v);
    return tryConnectProtocol();
  }
}
