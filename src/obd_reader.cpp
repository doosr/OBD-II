#include "obd_reader.h"
#include "config.h"

// ═══════════════════════════════════════════════════════════════
//  obd_reader.cpp — Données live, moniteurs, freeze frame, VIN
// ═══════════════════════════════════════════════════════════════

OBDReader::OBDReader(ELM327& elm) : _elm(elm) {}

// ─── PID supportés ───────────────────────────────────────────
bool OBDReader::isSupported(uint8_t pid) const {
  if (!_pidsKnown) return true;          // inconnu : on tente tout (comportement d'origine)
  if (pid == 0 || pid > 0x60) return true;
  return (_supported[pid >> 3] >> (pid & 7)) & 1;
}

void OBDReader::detectSupportedPids() {
  memset(_supported, 0, sizeof(_supported));
  _pidsKnown = false;

  // Chaque réponse 41 XX A B C D indique les 32 PID suivants ; on fusionne tous les calculateurs
  for (uint8_t base = 0x00; base <= 0x40; base += 0x20) {
    if (base != 0 && !isSupported(base)) break;   // PID 20 / 40 = "page suivante disponible"
    char cmd[6];
    snprintf(cmd, sizeof(cmd), "01%02X", base);
    auto msgs = _elm.query(cmd, base == 0 ? 4000 : 1500);
    bool any = false;
    for (const auto& m : msgs) {
      if (m.data.size() < 6 || m.data[0] != 0x41 || m.data[1] != base) continue;
      any = true;
      for (int bit = 0; bit < 32; bit++) {
        if ((m.data[2 + bit / 8] >> (7 - (bit % 8))) & 1) {
          uint8_t pid = base + 1 + bit;
          if (pid <= 0x60) _supported[pid >> 3] |= (1 << (pid & 7));
        }
      }
    }
    if (base == 0) {
      if (!any) break;     // réponse illisible : on garde "tout supporté"
      bool empty = true;
      for (int pid = 1; pid <= 0x20; pid++) if ((_supported[pid >> 3] >> (pid & 7)) & 1) { empty = false; break; }
      if (empty) {
        // Certains calculateurs (ex. Renault en KWP2000) annoncent une liste vide : on essaie tout
        Serial.println("[PID] Liste annoncée vide — interrogation de tous les PID");
        break;
      }
      _pidsKnown = true;
    }
  }
  _elm.setHeaders(false);

  if (_pidsKnown) {
    Serial.print("[PID] Supportés :");
    for (int p = 1; p <= 0x60; p++) if (isSupported(p)) Serial.printf(" %02X", p);
    Serial.println();
  } else {
    Serial.println("[PID] Liste des PID supportés indisponible — interrogation de tous les PID");
  }
}

bool OBDReader::_pid(uint8_t pid, uint8_t* out, int n, int timeout_ms) {
  if (!isSupported(pid)) return false;
  char cmd[6];
  snprintf(cmd, sizeof(cmd), "01%02X", pid);
  String r = _elm.readPID(cmd, timeout_ms);
  return _elm.pidBytes(r, 0x41, pid, out, n);
}

// ─── Données live ────────────────────────────────────────────
void OBDReader::readLiveData(LiveData& d) {
  uint8_t b[4];

  if (_pid(0x0C, b, 2)) d.rpm         = ((b[0] * 256) + b[1]) / 4;
  if (_pid(0x0D, b, 1)) d.speed       = b[0];
  if (_pid(0x05, b, 1)) d.coolantTemp = b[0] - 40;
  if (_pid(0x04, b, 1)) d.engineLoad  = (b[0] * 100) / 255;
  if (_pid(0x11, b, 1)) d.throttle    = (b[0] * 100) / 255;
  if (_pid(0x0B, b, 1)) d.mapKpa      = b[0];
  if (_pid(0x0E, b, 1)) d.ignTiming   = (b[0] / 2) - 64;
  if (_pid(0x06, b, 1)) d.stft        = ((b[0] - 128) * 100.0f) / 128.0f;
  if (_pid(0x07, b, 1)) d.ltft        = ((b[0] - 128) * 100.0f) / 128.0f;
  if (_pid(0x14, b, 2)) d.o2Voltage   = b[0] * 0.005f;
  if (_pid(0x10, b, 2)) d.mafGrams    = ((b[0] * 256) + b[1]) / 100.0f;
  if (_pid(0x2F, b, 1)) d.fuelLevel   = (b[0] * 100) / 255;
  if (_pid(0x46, b, 1)) d.ambientTemp = b[0] - 40;
  if (_pid(0x5C, b, 1)) d.oilTemp     = b[0] - 40;

  // Pression rail : PID 23 (diesel / injection directe, ×10 kPa) sinon PID 22 (×0,079 kPa)
  if (_pid(0x23, b, 2))      d.fuelRailPres = ((b[0] * 256) + b[1]) * 10;
  else if (_pid(0x22, b, 2)) d.fuelRailPres = (int)(((b[0] * 256) + b[1]) * 0.079f);

  // Batterie : ATRV (mesure de l'adaptateur), sinon PID 42 (tension module de commande)
  float v = _elm.readVoltage();
  if (v > 2.0f) d.battVolt = v;
  else if (_pid(0x42, b, 2)) d.battVolt = ((b[0] * 256) + b[1]) / 1000.0f;

  Serial.printf("[LIVE] RPM=%d SPD=%d TMP=%d°C BAT=%.2fV LOAD=%d%% MAP=%d STFT=%.1f LTFT=%.1f\n",
    d.rpm, d.speed, d.coolantTemp, d.battVolt, d.engineLoad, d.mapKpa, d.stft, d.ltft);
}

// ─── Moniteurs de préparation (mode 01 PID 01) ───────────────
bool OBDReader::readReadiness(SystemStatus& s, bool& milOn, int& dtcCount) {
  uint8_t b[4];
  if (!_pid(0x01, b, 4, 1000)) return false;

  const uint8_t A = b[0], B = b[1], C = b[2], D = b[3];
  milOn    = (A & 0x80) != 0;
  dtcCount = A & 0x7F;
  const bool diesel = (B & 0x08) != 0;

  // Un moniteur est "incomplet" seulement s'il est supporté (bit C) ET non terminé (bit D)
  auto incomplete = [&](uint8_t bit) { return (C & bit) && (D & bit); };

  s.misfireOk = !((B & 0x01) && (B & 0x10));
  if (!diesel) {
    s.catalystOk = !incomplete(0x01) && !incomplete(0x02);  // catalyseur (+ chauffé)
    s.evapOk     = !incomplete(0x04);
    s.airOk      = !incomplete(0x08);                       // air secondaire
    s.o2Ok       = !incomplete(0x20) && !incomplete(0x40);  // sonde + chauffage sonde
    s.egrOk      = !incomplete(0x80);
  } else {
    s.catalystOk = !incomplete(0x01) && !incomplete(0x02);  // catalyseur NMHC + NOx/SCR
    s.airOk      = !incomplete(0x08);                       // pression de suralimentation
    s.o2Ok       = !incomplete(0x20);                       // capteur gaz d'échappement
    s.evapOk     = !incomplete(0x40);                       // filtre à particules (FAP)
    s.egrOk      = !incomplete(0x80);                       // EGR / VVT
  }
  Serial.printf("[PID 01] MIL=%s DTC=%d %s | allumage=%d cata=%d evap/FAP=%d air=%d O2=%d EGR=%d\n",
    milOn ? "ON" : "off", dtcCount, diesel ? "diesel" : "essence",
    s.misfireOk, s.catalystOk, s.evapOk, s.airOk, s.o2Ok, s.egrOk);
  return true;
}

// ─── Freeze frame (mode 02, trame 00) ────────────────────────
void OBDReader::readFreezeFrame(FreezeFrame& out) {
  out = FreezeFrame();
  uint8_t b[2];

  // PID 02 = code qui a déclenché l'enregistrement ; 0000 = pas de freeze frame
  String r = _elm.readPID("020200", 1500);
  if (!_elm.pidBytes(r, 0x42, 0x02, b, 2, 1) || (b[0] == 0 && b[1] == 0)) {
    Serial.println("[FF] Aucune donnée figée enregistrée");
    return;
  }
  static const char kType[4] = {'P', 'C', 'B', 'U'};
  char code[8];
  snprintf(code, sizeof(code), "%c%X%X%02X", kType[(b[0] >> 6) & 3], (b[0] >> 4) & 3, b[0] & 0x0F, b[1]);
  out.dtc = code;
  out.valid = true;

  r = _elm.readPID("020C00", 1000);
  if (_elm.pidBytes(r, 0x42, 0x0C, b, 2, 1)) out.rpm = ((b[0] * 256) + b[1]) / 4;
  r = _elm.readPID("020D00", 1000);
  if (_elm.pidBytes(r, 0x42, 0x0D, b, 1, 1)) out.speed = b[0];
  r = _elm.readPID("020500", 1000);
  if (_elm.pidBytes(r, 0x42, 0x05, b, 1, 1)) out.temp = b[0] - 40;
  r = _elm.readPID("020400", 1000);
  if (_elm.pidBytes(r, 0x42, 0x04, b, 1, 1)) out.load = (b[0] * 100) / 255;

  Serial.printf("[FF] %s → RPM=%d SPD=%d TMP=%d LOAD=%d\n",
    out.dtc.c_str(), out.rpm, out.speed, out.temp, out.load);
}

// ─── VIN (mode 09 PID 02) ────────────────────────────────────
void OBDReader::readVIN(String& vinOut) {
  Serial.println("[VIN] Lecture du numéro de châssis (09 02)…");
  String raw = _elm.readPID("0902", 3000);

  // CAN : "014 / 0: 49 02 01 xx xx xx / 1: …" — K-Line : 5 trames "49 02 0n xx xx xx xx"
  String vinChars = "";
  int i = 0;
  const int len = raw.length();
  while (i < len) {
    while (i < len && (raw[i] == ' ' || raw[i] == '\n')) i++;
    int st = i;
    while (i < len && raw[i] != ' ' && raw[i] != '\n') i++;
    if (i - st != 2 || !isxdigit(raw[st]) || !isxdigit(raw[st + 1])) continue;  // "0:", "014"…
    char c = (char)strtol(raw.substring(st, i).c_str(), nullptr, 16);
    // Caractères VIN valides : 0-9 et A-Z sauf I, O, Q
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z' && c != 'I' && c != 'O' && c != 'Q')) vinChars += c;
  }

  if (vinChars.length() >= 17) {
    vinOut = vinChars.substring(vinChars.length() - 17);
    Serial.printf("[VIN] ✓ %s\n", vinOut.c_str());
  } else {
    vinOut = "";
    Serial.println("[VIN] Non disponible via l'ECU (saisie manuelle possible)");
  }
}

// ─── Estimation des moniteurs par les codes (secours) ────────
void OBDReader::readSystemStatus(SystemStatus& out, const String& dtcJson) {
  out = SystemStatus();
  if (dtcJson.indexOf("P030") >= 0) out.misfireOk  = false;
  if (dtcJson.indexOf("P042") >= 0 || dtcJson.indexOf("P043") >= 0) out.catalystOk = false;
  if (dtcJson.indexOf("P013") >= 0 || dtcJson.indexOf("P014") >= 0 ||
      dtcJson.indexOf("P015") >= 0 || dtcJson.indexOf("P016") >= 0) out.o2Ok = false;
  if (dtcJson.indexOf("P040") >= 0 || dtcJson.indexOf("P041") >= 0) out.egrOk  = false;
  if (dtcJson.indexOf("P044") >= 0 || dtcJson.indexOf("P045") >= 0) out.evapOk = false;
  if (dtcJson.indexOf("P010") >= 0 || dtcJson.indexOf("P011") >= 0) out.airOk  = false;
}
