#include "dtc_scanner.h"
#include "config.h"

// ═══════════════════════════════════════════════════════════════
//  dtc_scanner.cpp — Lecture / effacement des codes défaut
// ═══════════════════════════════════════════════════════════════

DtcScanner::DtcScanner(ELM327& elm) : _elm(elm) {}

// ─── Noms lisibles des calculateurs ──────────────────────────
String DtcScanner::_ecuHex(uint32_t ecu, obd::Bus bus) {
  char buf[12];
  if (bus == obd::Bus::CAN11)      snprintf(buf, sizeof(buf), "%03X", (unsigned)ecu);
  else if (bus == obd::Bus::CAN29) snprintf(buf, sizeof(buf), "%08X", (unsigned)ecu);
  else                             snprintf(buf, sizeof(buf), "%02X", (unsigned)ecu);
  return String(buf);
}

String DtcScanner::_ecuName(uint32_t ecu, obd::Bus bus) {
  // Adresses normalisées ISO 15765-4 / ISO 9141 : 1er calculateur = moteur, 2e = boîte
  uint32_t addr = ecu;
  if (bus == obd::Bus::CAN11) {
    if (ecu == 0x7E8) return "Moteur";
    if (ecu == 0x7E9) return "Boîte de vitesses";
    return "Calculateur " + _ecuHex(ecu, bus);
  }
  if (bus == obd::Bus::CAN29) addr = ecu & 0xFF;
  if (addr == 0x10 || addr == 0x11) return "Moteur";
  if (addr == 0x18 || addr == 0x19) return "Boîte de vitesses";
  char buf[20];
  snprintf(buf, sizeof(buf), "Calculateur %02X", (unsigned)addr);
  return String(buf);
}

// Priorité d'affichage : permanent > confirmé > en attente
static int statusRank(const String& s) {
  if (s == "permanent") return 3;
  if (s == "confirmed") return 2;
  return 1;
}

void DtcScanner::_merge(std::vector<DtcDetail>& out, const DtcDetail& d) {
  for (auto& x : out) {
    if (x.code == d.code && x.ecu == d.ecu) {
      if (statusRank(d.status) > statusRank(x.status)) x.status = d.status;
      if (d.ftb) x.ftb = d.ftb;
      return;
    }
  }
  out.push_back(d);
}

String DtcScanner::codesJson(const std::vector<DtcDetail>& list) {
  String j = "[";
  std::vector<String> seen;
  for (const auto& d : list) {
    bool dup = false;
    for (const auto& s : seen) if (s == d.code) { dup = true; break; }
    if (dup) continue;
    if (!seen.empty()) j += ",";
    j += "\"" + d.code + "\"";
    seen.push_back(d.code);
  }
  return j + "]";
}

// ─── Découverte des calculateurs ─────────────────────────────
int DtcScanner::discoverEcus() {
  _ecus.clear();
  auto msgs = _elm.query("0100", 4000);
  for (const auto& m : msgs) {
    if (m.data.empty() || m.data[0] != 0x41) continue;
    bool known = false;
    for (auto e : _ecus) if (e == m.ecu) { known = true; break; }
    if (!known) _ecus.push_back(m.ecu);
  }
  _elm.setHeaders(false);
  Serial.printf("[DTC] %d calculateur(s) OBD détecté(s) :", (int)_ecus.size());
  for (auto e : _ecus) Serial.printf(" %s (%s)", _ecuHex(e, _elm.bus()).c_str(), _ecuName(e, _elm.bus()).c_str());
  Serial.println();
  return (int)_ecus.size();
}

// ─── Modes OBD 03 / 07 / 0A ──────────────────────────────────
void DtcScanner::_readObdMode(const char* cmd, uint8_t respService, const char* status,
                              std::vector<DtcDetail>& out, bool& anyAnswer) {
  auto msgs = _elm.query(cmd, ELM_DTC_TIMEOUT_MS);
  for (const auto& m : msgs) {
    if (m.data.empty() || m.data[0] != respService) continue;
    anyAnswer = true;
    for (const auto& code : obd::decodeObdDtcs(m, respService, _elm.bus())) {
      DtcDetail d;
      d.code    = String(code.c_str());
      d.status  = status;
      d.ecu     = _ecuHex(m.ecu, _elm.bus());
      d.ecuName = _ecuName(m.ecu, _elm.bus());
      d.origin  = "OBD";
      _merge(out, d);
    }
  }
}

// ─── UDS 0x19 02 : codes constructeur (CAN) ──────────────────
void DtcScanner::_readUds(std::vector<DtcDetail>& out) {
  const obd::Bus bus = _elm.bus();
  if (!_udsEnabled || !_adapterSupportsFilter) return;
  if (bus != obd::Bus::CAN11 && bus != obd::Bus::CAN29) return;

  for (auto ecu : _ecus) {
    char sh[24], cra[24];
    if (bus == obd::Bus::CAN11) {
      if (ecu < 0x7E8 || ecu > 0x7EF) continue;
      snprintf(sh, sizeof(sh), "ATSH %03X", (unsigned)(ecu - 8));     // 7E8 → requête 7E0
      snprintf(cra, sizeof(cra), "ATCRA %03X", (unsigned)ecu);
    } else {
      if ((ecu & 0xFFFFFF00UL) != 0x18DAF100UL) continue;
      const unsigned src = ecu & 0xFF;
      _elm.send("ATCP 18", 300);
      snprintf(sh, sizeof(sh), "ATSH DA %02X F1", src);               // requête 18 DA xx F1
      snprintf(cra, sizeof(cra), "ATCRA 18DAF1%02X", src);
    }
    _elm.send(sh, 300);
    String r = _elm.send(cra, 300);
    if (r.indexOf('?') >= 0) {
      Serial.println("[UDS] Adaptateur sans filtre ATCRA — lecture constructeur désactivée");
      _adapterSupportsFilter = false;
      break;
    }

    auto msgs = _elm.query("1902FF", 2500);   // ReadDTCInformation, tous statuts
    int found = 0;
    for (const auto& m : msgs) {
      if (obd::isNegativeResponse(m, 0x19)) {
        Serial.printf("[UDS] %s refuse 0x19 (NRC %02X)\n", _ecuHex(m.ecu, bus).c_str(),
                      m.data.size() > 2 ? m.data[2] : 0);
        continue;
      }
      for (const auto& u : obd::decodeUdsDtcs(m)) {
        DtcDetail d;
        d.code    = String(u.code.c_str());
        d.status  = (u.status & obd::UDS_CONFIRMED) ? "confirmed" : "pending";
        d.ecu     = _ecuHex(m.ecu, bus);
        d.ecuName = _ecuName(m.ecu, bus);
        d.origin  = "UDS";
        d.ftb     = u.ftb;
        _merge(out, d);
        found++;
      }
    }
    Serial.printf("[UDS] %s : %d défaut(s) constructeur\n", _ecuHex(ecu, bus).c_str(), found);
  }
  _restoreFunctionalHeader();
}

void DtcScanner::_restoreFunctionalHeader() {
  _elm.send("ATCRA", 300);   // filtre de réception remis à zéro
  _elm.send("ATAR", 300);    // réception automatique
  if (_elm.bus() == obd::Bus::CAN29) {
    _elm.send("ATCP 18", 300);
    _elm.send("ATSH DB 33 F1", 300);
  } else {
    _elm.send("ATSH 7DF", 300);
  }
}

// ─── Lecture complète ────────────────────────────────────────
bool DtcScanner::scan(std::vector<DtcDetail>& out) {
  out.clear();
  Serial.println("\n[DTC] ─── Lecture des défauts (03 confirmés, 07 en attente, 0A permanents) ───");

  bool alive = false;
  _readObdMode("03", 0x43, "confirmed", out, alive);
  if (!alive) {
    _elm.setHeaders(false);
    Serial.println("[DTC] ✗ Aucun calculateur ne répond au mode 03");
    return false;
  }
  bool dummy = false;
  _readObdMode("07", 0x47, "pending", out, dummy);
  if (_elm.isCan()) _readObdMode("0A", 0x4A, "permanent", out, dummy);  // mode 0A : CAN uniquement (2010+)

  if (_ecus.empty()) discoverEcus();
  _readUds(out);
  _elm.setHeaders(false);

  if (out.empty()) {
    Serial.println("[DTC] ✓ Aucun code défaut");
  } else {
    for (const auto& d : out) {
      Serial.printf("[DTC] %-6s %-10s %-4s %s\n", d.code.c_str(), d.status.c_str(),
                    d.origin.c_str(), d.ecuName.c_str());
    }
  }
  return true;
}

// ─── Effacement mode 04 ──────────────────────────────────────
bool DtcScanner::clear(String& message) {
  Serial.println("[DTC] Effacement (mode 04) demandé…");
  auto msgs = _elm.query("04", ELM_DTC_TIMEOUT_MS);
  _elm.setHeaders(false);

  int okCount = 0;
  int nrc = -1;
  for (const auto& m : msgs) {
    if (!m.data.empty() && m.data[0] == 0x44) okCount++;
    else if (obd::isNegativeResponse(m, 0x04) && m.data.size() > 2) nrc = m.data[2];
  }
  if (okCount > 0) {
    message = "Codes effacés sur " + String(okCount) + " calculateur(s)";
    Serial.println("[DTC] ✓ " + message);
    return true;
  }
  if (nrc == 0x22) {
    message = "Refusé par le calculateur : coupez le moteur et laissez le contact mis";
  } else if (nrc >= 0) {
    char buf[64];
    snprintf(buf, sizeof(buf), "Refusé par le calculateur (code NRC 0x%02X)", nrc);
    message = buf;
  } else {
    message = "Pas de réponse du calculateur";
  }
  Serial.println("[DTC] ✗ " + message);
  return false;
}
