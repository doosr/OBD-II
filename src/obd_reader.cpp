#include "obd_reader.h"
#include "dtc_lookup.h"
#include "config.h"
#include <vector>

// ═══════════════════════════════════════════════════════════════
//  obd_reader.cpp — Lecture des PIDs OBD-II via ELM327
// ═══════════════════════════════════════════════════════════════

OBDReader::OBDReader(ELM327& elm) : _elm(elm) {}

// ─── Lecture RPM (PID 010C) ───────────────────────────────────
void OBDReader::_readRpm(LiveData& d) {
  String r = _elm.readPID("010C", 800);
  int A = _elm.parseByte(r, 0), B = _elm.parseByte(r, 1);
  if (A >= 0 && B >= 0) d.rpm = ((A * 256) + B) / 4;
  Serial.printf("[PID 010C RPM] '%s' ➔ %d tr/min\n", r.c_str(), d.rpm);
}

// ─── Lecture Vitesse (PID 010D) ───────────────────────────────
void OBDReader::_readSpeed(LiveData& d) {
  String r = _elm.readPID("010D", 800);
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.speed = A;
  Serial.printf("[PID 010D Vitesse] '%s' ➔ %d km/h\n", r.c_str(), d.speed);
}

// ─── Température liquide (PID 0105) ──────────────────────────
void OBDReader::_readCoolant(LiveData& d) {
  String r = _elm.readPID("0105", 800);
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.coolantTemp = A - 40;
  Serial.printf("[PID 0105 Eau] '%s' ➔ %d °C\n", r.c_str(), d.coolantTemp);
}

// ─── Charge moteur (PID 0104) ─────────────────────────────────
void OBDReader::_readLoad(LiveData& d) {
  String r = _elm.readPID("0104");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.engineLoad = (A * 100) / 255;
}

// ─── Papillon (PID 0111) ──────────────────────────────────────
void OBDReader::_readThrottle(LiveData& d) {
  String r = _elm.readPID("0111");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.throttle = (A * 100) / 255;
}

// ─── Pression admission MAP (PID 010B) ───────────────────────
void OBDReader::_readMap(LiveData& d) {
  String r = _elm.readPID("010B");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.mapKpa = A;
}

// ─── Avance allumage (PID 010E) ───────────────────────────────
void OBDReader::_readTiming(LiveData& d) {
  String r = _elm.readPID("010E");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.ignTiming = (A / 2) - 64;
}

// ─── STFT banque 1 (PID 0106) ─────────────────────────────────
void OBDReader::_readStft(LiveData& d) {
  String r = _elm.readPID("0106");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.stft = ((A - 128) * 100.0f) / 128.0f;
}

// ─── LTFT banque 1 (PID 0107) ─────────────────────────────────
void OBDReader::_readLtft(LiveData& d) {
  String r = _elm.readPID("0107");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.ltft = ((A - 128) * 100.0f) / 128.0f;
}

// ─── Sonde O2 banque 1 sonde 1 (PID 0114) ───────────────────
void OBDReader::_readO2(LiveData& d) {
  String r = _elm.readPID("0114");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.o2Voltage = A * 0.005f;
}

// ─── Tension batterie véhicule (ATRV direct + PID 0142) ──────
void OBDReader::_readBattery(LiveData& d) {
  float v = _elm.readVoltage();
  if (v > 2.0f) {
    d.battVolt = v;
    return;
  }
  String r = _elm.readPID("0142");
  int A = _elm.parseByte(r, 0), B = _elm.parseByte(r, 1);
  if (A >= 0 && B >= 0) d.battVolt = ((A * 256) + B) / 1000.0f;
}

// ─── MAF grammes/sec (PID 0110) ───────────────────────────────
void OBDReader::_readMaf(LiveData& d) {
  String r = _elm.readPID("0110");
  int A = _elm.parseByte(r, 0), B = _elm.parseByte(r, 1);
  if (A >= 0 && B >= 0) d.mafGrams = ((A * 256) + B) / 100.0f;
}

// ─── Niveau carburant (PID 012F) ─────────────────────────────
void OBDReader::_readFuelLevel(LiveData& d) {
  String r = _elm.readPID("012F");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.fuelLevel = (A * 100) / 255;
}

// ─── Température ambiante (PID 0146) ─────────────────────────
void OBDReader::_readAmbientTemp(LiveData& d) {
  String r = _elm.readPID("0146");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.ambientTemp = A - 40;
}

// ─── Température huile (PID 015C) ─────────────────────────────
void OBDReader::_readOilTemp(LiveData& d) {
  String r = _elm.readPID("015C");
  int A = _elm.parseByte(r, 0);
  if (A >= 0) d.oilTemp = A - 40;
}

// ─── Pression rail carburant (PID 0122 en kPa × 0.079) ───────
void OBDReader::_readFuelRailPres(LiveData& d) {
  String r = _elm.readPID("0122");
  int A = _elm.parseByte(r, 0), B = _elm.parseByte(r, 1);
  if (A >= 0 && B >= 0) d.fuelRailPres = ((A * 256) + B) * 10 / 128;
}

// ─── Lire toutes les données live ────────────────────────────
void OBDReader::readLiveData(LiveData& out) {
  _readRpm(out);
  _readSpeed(out);
  _readCoolant(out);
  _readLoad(out);
  _readThrottle(out);
  _readMap(out);
  _readTiming(out);
  _readStft(out);
  _readLtft(out);
  _readO2(out);
  _readBattery(out);
  _readMaf(out);
  _readFuelLevel(out);
  _readAmbientTemp(out);
  _readOilTemp(out);
  _readFuelRailPres(out);

  Serial.printf("[OBD LIVE] RPM=%d | SPD=%d | TMP=%d°C | BAT=%.2fV | LOAD=%d%% | MAP=%d | O2=%.2fV\n",
    out.rpm, out.speed, out.coolantTemp, out.battVolt, out.engineLoad, out.mapKpa, out.o2Voltage);
}

// ─── Parser universel de réponses DTC (Mode 03, 07, 0A) ───────
static void parseDtcBytes(const String& raw, const String& expectedHeader, std::vector<String>& foundCodes) {
  int idx = raw.indexOf(expectedHeader);
  if (idx < 0) return;

  String remainder = raw.substring(idx + expectedHeader.length());
  remainder.trim();
  int countSpacePos = remainder.indexOf(' ');
  String data;
  if (countSpacePos < 0) {
    // Cas type "43 00" ou "47 00" : aucun code
    return;
  }
  String countByte = remainder.substring(0, countSpacePos);
  countByte.trim();
  if (countByte == "00") return;

  data = remainder.substring(countSpacePos + 1);
  data.trim();

  // Nettoyage multi-trames CAN (en-têtes "1:", "2:", retours chariot, prompts)
  data.replace("\r", " ");
  data.replace("\n", " ");
  data.replace(">", " ");
  data.replace(":", " ");

  // Extraction de tous les octets hexadécimaux
  std::vector<uint8_t> bytes;
  int pos = 0;
  while (pos < data.length()) {
    while (pos < data.length() && isWhitespace(data.charAt(pos))) pos++;
    if (pos >= data.length()) break;
    int end = pos;
    while (end < data.length() && !isWhitespace(data.charAt(end))) end++;
    String tok = data.substring(pos, end);
    pos = end;

    if (tok.length() == 2 && isxdigit(tok.charAt(0)) && isxdigit(tok.charAt(1))) {
      bytes.push_back((uint8_t)strtol(tok.c_str(), nullptr, 16));
    }
  }

  // Décodage des paires d'octets selon norme SAE J1979
  for (size_t i = 0; i + 1 < bytes.size(); i += 2) {
    uint8_t byteA = bytes[i];
    uint8_t byteB = bytes[i + 1];
    if (byteA == 0 && byteB == 0) continue;

    char typeChar;
    switch ((byteA >> 6) & 0x03) {
      case 0:  typeChar = 'P'; break;
      case 1:  typeChar = 'C'; break;
      case 2:  typeChar = 'B'; break;
      default: typeChar = 'U'; break;
    }
    uint8_t d1 = (byteA >> 4) & 0x03;
    uint8_t d2 = byteA & 0x0F;
    uint8_t d3 = (byteB >> 4) & 0x0F;
    uint8_t d4 = byteB & 0x0F;
    char dtcStr[8];
    snprintf(dtcStr, sizeof(dtcStr), "%c%X%X%X%X", typeChar, d1, d2, d3, d4);
    String codeStr(dtcStr);

    bool exists = false;
    for (const auto& c : foundCodes) {
      if (c.equalsIgnoreCase(codeStr)) { exists = true; break; }
    }
    if (!exists) {
      foundCodes.push_back(codeStr);
    }
  }
}

// ─── Lire les DTC (Mode 03 Confirmés + Mode 07 Fugitifs/Débranchés + Mode 0A Permanents) ───
void OBDReader::readDTC(String& dtcJsonOut) {
  Serial.println("\n[DTC] ─── Interrogation du calculateur (Mode 03 + Mode 07 + Mode 0A) ───");

  std::vector<String> allCodes;

  // 1. Mode 03 : Codes confirmés
  String raw03 = _elm.send("03", ELM_DTC_TIMEOUT_MS);
  Serial.println("[DTC Mode 03 Confirmés] : '" + raw03 + "'");
  parseDtcBytes(raw03, "43", allCodes);

  // 2. Mode 07 : Codes fugitifs / en attente (DÉTECTION IMMÉDIATE CAPTEUR DÉBRANCHÉ !)
  String raw07 = _elm.send("07", ELM_DTC_TIMEOUT_MS);
  Serial.println("[DTC Mode 07 En attente]: '" + raw07 + "'");
  parseDtcBytes(raw07, "47", allCodes);

  // 3. Mode 0A : Codes permanents
  String raw0A = _elm.send("0A", ELM_DTC_TIMEOUT_MS);
  Serial.println("[DTC Mode 0A Permanent] : '" + raw0A + "'");
  parseDtcBytes(raw0A, "4A", allCodes);

  dtcJsonOut = "[";
  if (allCodes.empty()) {
    dtcJsonOut += "]";
    Serial.println("\n╔════════════════════════════════════════════════════════════╗");
    Serial.println("║          ✓ AUCUN CODE DÉFAUT TROUVÉ (Véhicule Sain)        ║");
    Serial.println("╚════════════════════════════════════════════════════════════╝\n");
    return;
  }

  Serial.println("\n╔════════════════════════════════════════════════════════════╗");
  Serial.println("║                🚨 CODES DÉFAUTS TROUVÉS (DTC)              ║");
  Serial.println("╠════════════════════════════════════════════════════════════╣");

  for (size_t i = 0; i < allCodes.size(); i++) {
    if (i > 0) dtcJsonOut += ",";
    dtcJsonOut += "\"" + allCodes[i] + "\"";

    DtcEntry entry = parseDtcEntry(allCodes[i]);
    Serial.printf( "║  🔴 CODE %-2d      : %-37s ║\n", (int)(i + 1), allCodes[i].c_str());
    Serial.printf( "║  📖 Définition    : %-37s ║\n", entry.description.c_str());
    Serial.printf( "║  ⚠️  Gravité       : %-37s ║\n", entry.severity.c_str());
    Serial.printf( "║  🔧 Système       : %-37s ║\n", entry.system.c_str());
    Serial.println("╟────────────────────────────────────────────────────────────╢");
  }

  Serial.println("╚════════════════════════════════════════════════════════════╝\n");
  dtcJsonOut += "]";
  Serial.println("[DTC] JSON exporté: " + dtcJsonOut);
}

// ─── Lire le VIN (numéro de châssis - Mode 09 PID 02) ────────
void OBDReader::readVIN(String& vinOut) {
  Serial.println("\n[VIN] ─── Lecture du numéro de châssis (Mode 09 PID 02) ───");
  String raw = _elm.send("0902", 3000);
  Serial.println("[VIN] Réponse brute : '" + raw + "'");

  String clean = raw;
  clean.replace("\r", " ");
  clean.replace("\n", " ");
  clean.replace(">", " ");
  clean.replace(":", " ");

  // Parser les octets hexadécimaux et convertir en caractères ASCII
  String vinChars = "";
  int pos = 0;
  while (pos < clean.length()) {
    while (pos < clean.length() && isWhitespace(clean.charAt(pos))) pos++;
    if (pos >= clean.length()) break;
    int end = pos;
    while (end < clean.length() && !isWhitespace(clean.charAt(end))) end++;
    String tok = clean.substring(pos, end);
    pos = end;

    if (tok.length() == 2 && isxdigit(tok.charAt(0)) && isxdigit(tok.charAt(1))) {
      char c = (char)strtol(tok.c_str(), nullptr, 16);
      // Un caractère VIN valide est alphanumérique (sauf I, O, Q)
      if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z')) {
        // Ignorer les octets de protocole OBD 49 et 02
        if (tok != "49" && tok != "02") {
          vinChars += c;
        }
      }
    }
  }

  // Un VIN standard compte exactement 17 caractères
  if (vinChars.length() >= 17) {
    vinOut = vinChars.substring(vinChars.length() - 17);
    Serial.printf("[VIN] ✓ Numéro de châssis identifié : %s\n", vinOut.c_str());
  } else if (vinChars.length() > 0) {
    vinOut = vinChars;
    Serial.printf("[VIN] VIN détecté (partiel) : %s\n", vinOut.c_str());
  } else {
    vinOut = "";
    Serial.println("[VIN] Information VIN non disponible via l'ECU (saisie manuelle possible).");
  }
}

// ─── Lire le Freeze Frame (mode 02) ──────────────────────────
void OBDReader::readFreezeFrame(FreezeFrame& out) {
  Serial.println("[FF] Lecture freeze frame...");
  String r;
  int A, B;
  
  r = _elm.send("020C 00"); A = _elm.parseByte(r,0); B = _elm.parseByte(r,1);
  if (A>=0 && B>=0) out.rpm = ((A*256)+B)/4;
  
  r = _elm.send("020D 00"); A = _elm.parseByte(r,0);
  if (A>=0) out.speed = A;
  
  r = _elm.send("0205 00"); A = _elm.parseByte(r,0);
  if (A>=0) out.temp = A-40;
  
  r = _elm.send("0204 00"); A = _elm.parseByte(r,0);
  if (A>=0) out.load = (A*100)/255;
  
  Serial.printf("[FF] RPM=%d SPD=%d TMP=%d LOAD=%d\n", out.rpm, out.speed, out.temp, out.load);
}

// ─── Statut systèmes depuis DTC JSON ─────────────────────────
void OBDReader::readSystemStatus(SystemStatus& out, const String& dtcJson) {
  // Réinitialiser tout à OK
  out.misfireOk  = true;
  out.catalystOk = true;
  out.o2Ok       = true;
  out.egrOk      = true;
  out.evapOk     = true;
  out.airOk      = true;
  
  // Marquer les systèmes défaillants selon les DTC présents
  if (dtcJson.indexOf("P030") >= 0) out.misfireOk  = false;
  if (dtcJson.indexOf("P042") >= 0) out.catalystOk = false;
  if (dtcJson.indexOf("P043") >= 0) out.catalystOk = false;
  if (dtcJson.indexOf("P013") >= 0) out.o2Ok       = false;
  if (dtcJson.indexOf("P014") >= 0) out.o2Ok       = false;
  if (dtcJson.indexOf("P015") >= 0) out.o2Ok       = false;
  if (dtcJson.indexOf("P016") >= 0) out.o2Ok       = false;
  if (dtcJson.indexOf("P040") >= 0) out.egrOk      = false;
  if (dtcJson.indexOf("P041") >= 0) out.egrOk      = false;
  if (dtcJson.indexOf("P044") >= 0) out.evapOk     = false;
  if (dtcJson.indexOf("P045") >= 0) out.evapOk     = false;
  if (dtcJson.indexOf("P010") >= 0) out.airOk      = false;
  if (dtcJson.indexOf("P011") >= 0) out.airOk      = false;
}
