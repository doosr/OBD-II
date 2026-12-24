#include "elm327.h"
#include "config.h"

// ═══════════════════════════════════════════════════════════════
//  elm327.cpp — Driver ELM327 / STN1110 par câble (carte SparkFun OBD-II UART)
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

// ─── Écoute du bus CAN (moniteur) ────────────────────────────
bool ELM327::monitorBegin(bool compact) {
  if (!_stream || _status.bus != obd::Bus::CAN11) return false;
  setHeaders(true);
  _monitorCompact = false;
  // Sans espaces : un tiers de caractères en moins sur la liaison série (9600 bauds)
  if (compact) {
    if (send("ATS0", 300).indexOf('?') >= 0) {
      setHeaders(false);
      return false;
    }
    _monitorCompact = true;
  }
  // Sans mise en forme ISO-TP : les 8 octets de chaque message tels qu'ils passent
  if (send("ATCAF0", 300).indexOf('?') >= 0) {
    if (_monitorCompact) send("ATS1", 300);
    _monitorCompact = false;
    setHeaders(false);
    return false;
  }
  return true;
}

void ELM327::monitorEnd() {
  send("ATCRA", 300);    // filtre de réception remis à zéro
  send("ATAR", 300);     // réception automatique (réponses OBD)
  send("ATCAF1", 300);
  if (_monitorCompact) send("ATS1", 300);
  _monitorCompact = false;
  setHeaders(false);
}

static int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

// Ligne du moniteur sans espaces : en-tête sur 3 chiffres, longueur facultative (ATD1, 1 chiffre),
// puis les octets (« 0C90011223344556677 »). false pour tout le reste (BUFFER FULL, <RX ERROR…).
static bool parseMonitorLine(const char* s, int n, uint16_t& id, uint8_t* data, uint8_t& len) {
  if (n < 3) return false;
  for (int i = 0; i < n; i++) {
    if (hexDigit(s[i]) < 0) return false;
  }
  id = (uint16_t)((hexDigit(s[0]) << 8) | (hexDigit(s[1]) << 4) | hexDigit(s[2]));
  if (id > 0x7FF) return false;
  int p = 3, rest = n - 3;
  if (rest % 2) {                      // longueur affichée : doit correspondre au nombre d'octets
    const int dlc = hexDigit(s[3]);
    if (dlc > 8 || (rest - 1) / 2 != dlc) return false;
    p = 4;
    rest--;
  }
  if (rest / 2 > 8) return false;
  len = (uint8_t)(rest / 2);
  for (int k = 0; k < len; k++) data[k] = (uint8_t)((hexDigit(s[p + 2 * k]) << 4) | hexDigit(s[p + 2 * k + 1]));
  return true;
}

int ELM327::monitor(const char* cra, uint16_t windowMs, uint16_t maxFrames, CanFrameFn onFrame, void* ctx, bool& full) {
  full = false;
  if (!_stream) return -1;
  char cmd[16];
  snprintf(cmd, sizeof(cmd), "ATCRA %s", cra);
  if (send(cmd, 300).indexOf('?') >= 0) return -1;
  _flush();
  _stream->print("ATMA\r");   // sans saut de ligne : un caractère de plus arrêterait l'écoute aussitôt
  char line[40];
  int ln = 0;
  bool tooLong = false, prompt = false, stopped = false, refused = false;
  int frames = 0;
  const unsigned long t0 = millis();
  unsigned long stopAt = 0;
  while (true) {
    while (_stream->available()) {
      const char c = _stream->read();
      if (c == '>') { prompt = true; break; }
      if (c == '\r' || c == '\n') {
        if (ln > 0 && !tooLong) {
          line[ln] = 0;
          uint16_t id = 0;
          uint8_t data[8], len = 0;
          if (parseMonitorLine(line, ln, id, data, len)) {
            frames++;
            if (onFrame) onFrame(id, data, len, ctx);
          } else if (strncmp(line, "BUFFERFULL", 10) == 0) {
            full = true;
          } else if (line[0] == '?') {
            refused = true;
          }
        }
        ln = 0;
        tooLong = false;
      } else if (c != ' ') {
        if (ln < (int)sizeof(line) - 1) line[ln++] = c;
        else tooLong = true;
      }
    }
    if (prompt) break;   // écoute finie d'elle-même (débordement, erreur) ou arrêtée
    if (!stopped && (millis() - t0 >= windowMs || (maxFrames && frames >= maxFrames))) {
      _stream->write(' ');   // un caractère reçu arrête l'écoute (il n'est pas gardé comme commande)
      stopped = true;
      stopAt = millis();
    }
    if (stopped && millis() - stopAt > 500) break;   // pas d'invite : on n'insiste pas
    yield();
  }
  _flush();
#if LOG_OBD_RAW
  Serial.printf("[OBD] écoute %s → %d message(s)%s (%lu ms)\n", cra, frames, full ? ", débordé" : "", millis() - t0);
#endif
  return refused ? -1 : frames;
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

  // Le dernier protocole qui a fonctionné depuis le démarrage est essayé en premier
  // (gardé en RAM seulement : rien n'est enregistré dans l'ESP32)
  const int preferred = _preferredProto;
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
      if (strcmp(OBD_PROTOCOLS[i], "ATSP0") != 0) _preferredProto = i;
      break;
    }
    if (kline) {
      klineTried++;
      if (_lastProtoResponse.indexOf("BUS BUSY") >= 0) klineBusy++;
    }
  }

  if (!_status.ready) {
    // Toutes les tentatives K-Line trouvent la ligne occupée : un autre appareil parle déjà
    if (klineTried > 0 && klineBusy == klineTried) {
      _status.hint = "Ligne K occupée (BUS BUSY) : débranchez l'autre adaptateur OBD (dongle, valise de diagnostic) "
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

// ─── Couper la liaison actuelle ──────────────────────────────
void ELM327::disconnect() {
  _status.ready = false;
  _status.protocol = "—";
  _status.protoNum = 0;
  _status.bus = obd::Bus::UNKNOWN;
  _headersOn = false;
}

// ─── Reconnexion automatique ─────────────────────────────────
bool ELM327::retryConnection() {
  if (_status.baud == 0) return beginUART();
  float v = readVoltage();
  if (v < 7.0f) {
    Serial.printf("[ELM-UART] ⚠ Tension OBD = %.1f V (contact coupé)\n", v);
    return false;
  }
  Serial.printf("[ELM-UART] ✓ Tension OBD = %.1f V — Contact détecté ! Connexion...\n", v);
  return tryConnectProtocol();
}
