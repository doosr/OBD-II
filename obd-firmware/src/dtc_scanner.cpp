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

std::vector<String> DtcScanner::uniqueCodes(const std::vector<DtcDetail>& list) {
  std::vector<String> seen;
  for (const auto& d : list) {
    bool dup = false;
    for (const auto& s : seen) if (s == d.code) { dup = true; break; }
    if (!dup) seen.push_back(d.code);
  }
  return seen;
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
    uint32_t tx;
    if (bus == obd::Bus::CAN11) {
      if (ecu < 0x7E8 || ecu > 0x7EF) continue;
      tx = ecu - 8;                                            // 7E8 → requête 7E0
    } else {
      if ((ecu & 0xFFFFFF00UL) != 0x18DAF100UL) continue;
      tx = 0x18DA00F1UL | ((ecu & 0xFF) << 8);                 // 18DAF110 → requête 18DA10F1
    }
    if (!_target(tx)) {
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

// Requête physique vers un calculateur : en-tête = tx, réception filtrée sur sa réponse
// (CAN 11 : rx, sinon tx + 8 ; CAN 29 : 18 DA xx F1 → 18 DA F1 xx). false si l'adaptateur refuse ATCRA.
bool DtcScanner::_target(uint32_t tx, uint32_t rx) {
  char sh[20], cra[20];
  if (_elm.bus() == obd::Bus::CAN29) {
    const unsigned a = (tx >> 8) & 0xFF;
    _elm.send("ATCP 18", 300);
    snprintf(sh, sizeof(sh), "ATSH DA %02X F1", a);
    snprintf(cra, sizeof(cra), "ATCRA 18DAF1%02X", a);
  } else {
    snprintf(sh, sizeof(sh), "ATSH %03X", (unsigned)tx);
    snprintf(cra, sizeof(cra), "ATCRA %03X", (unsigned)(rx ? rx : tx + 8));
  }
  _elm.send(sh, 300);
  return _elm.send(cra, 300).indexOf('?') < 0;
}

// Identifiant constructeur (levier, contacteurs de pédales) : requête physique, réponse positive =
// service + 0x40 suivi de l'écho de la requête, puis les données. Lecture seule : tout autre
// service que 1A, 21, 22 est refusé ici aussi (le backend n'envoie que ceux-là).
uint8_t DtcScanner::readDid(uint32_t tx, const std::vector<uint8_t>& req, std::vector<uint8_t>& data, uint32_t rx) {
  data.clear();
  if (!beginRead(tx, rx)) return 4;
  uint8_t nrc = 0;
  const uint8_t st = queryDid(req, data, nrc);
  endRead();
  return st;
}

bool DtcScanner::beginRead(uint32_t tx, uint32_t rx) {
  if (!_elm.isCan() || !_adapterSupportsFilter) return false;
  if ((_elm.bus() == obd::Bus::CAN29) != (tx > 0x7FF)) return false;   // en-tête d'un autre bus
  if (!_target(tx, rx)) {
    _adapterSupportsFilter = false;
    endRead();
    return false;
  }
  return true;
}

void DtcScanner::endRead() {
  _restoreFunctionalHeader();
  _elm.setHeaders(false);
}

uint8_t DtcScanner::queryDid(const std::vector<uint8_t>& req, std::vector<uint8_t>& data, uint8_t& nrc) {
  data.clear();
  nrc = 0;
  if (req.size() < 2 || req.size() > 8) return 4;
  const uint8_t svc = req[0];
  if (svc != 0x1A && svc != 0x21 && svc != 0x22) return 4;
  String cmd;
  char h[3];
  for (uint8_t b : req) {
    snprintf(h, sizeof(h), "%02X", b);
    cmd += h;
  }
  uint8_t st = 3;
  for (const auto& m : _elm.query(cmd, 800)) {
    const auto& d = m.data;
    if (d.size() >= 3 && d[0] == 0x7F && d[1] == svc) {
      if (d[2] != 0x78) {                     // 78 = réponse en attente, pas un refus
        st = 2;
        nrc = d[2];
      }
      continue;
    }
    if (d.size() < req.size() || d[0] != (uint8_t)(svc + 0x40)) continue;
    bool echo = true;
    for (size_t i = 1; i < req.size(); i++) echo = echo && d[i] == req[i];
    if (!echo) continue;
    data.assign(d.begin() + req.size(), d.end());
    st = 1;
    break;
  }
  return st;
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

// ─── Calculateurs du véhicule (CAN 11 bits de la prise OBD) ─────
// Le site envoie les adresses de la marque de la voiture (d'après le VIN) avec la commande
// SCAN_MODULES. Sans elles : table Ford ci-dessous, réponse à l'adresse + 8 (760 → 768).
// Sources : manuel atelier Ford (Ranger 2019, 418-01 « Module Configuration ») et table
// de modules FORScan. GPSM 701 et IPM-B 7B1 ne sont pas confirmés par le manuel.
// Les modules branchés sur un autre réseau de la voiture (MS-CAN, HS-CAN2/3) ne sont pas
// joignables par la prise OBD broches 6/14 : ils apparaissent « sans réponse ».
struct ModuleDef { const char* id; uint16_t tx; };
static const ModuleDef kModules[] = {
  {"ECM", 0x7E0},  {"TCCM", 0x761},   {"ABS", 0x760},   {"SRS", 0x737},   {"BCM", 0x726},
  {"ACM", 0x727},  {"APIM", 0x7D0},   {"BECM-B", 0x723}, {"DCDC", 0x746}, {"DDM", 0x740},
  {"DSM", 0x744},  {"DSP", 0x783},    {"FCIM", 0x7A7},  {"GPSM", 0x701},  {"GWM", 0x716},
  {"IPC", 0x720},  {"OCSM", 0x765},   {"PAM", 0x736},   {"PDM", 0x741},   {"PSCM", 0x730},
  {"RTM", 0x751},  {"SCCM", 0x724},   {"TRM", 0x791},   {"IPM-A", 0x706}, {"IPM-B", 0x7B1},
  {"C-CM", 0x764},
};

// Texte d'un identifiant UDS (réponse 62 F1 xx + ASCII), sans espaces ni remplissage
static String didText(const std::vector<obd::EcuMessage>& msgs, uint8_t did) {
  for (const auto& m : msgs) {
    const auto& d = m.data;
    if (d.size() < 4 || d[0] != 0x62 || d[1] != 0xF1 || d[2] != did) continue;
    String s;
    for (size_t i = 3; i < d.size() && s.length() < 24; i++) {
      const char c = (char)d[i];
      if (c >= 0x20 && c < 0x7F && c != '"' && c != '\\') s += c;   // texte sûr pour le JSON
    }
    s.trim();
    return s;
  }
  return "";
}

// Réponse brute de l'adaptateur pour le détail de la lecture : lignes séparées par « | »,
// caractères sûrs pour le JSON, 60 caractères au plus
static String rawShort(const String& s) {
  String o;
  for (size_t i = 0; i < s.length(); i++) {
    if (o.length() >= 60) { o += "..."; break; }
    const char c = s[i];
    if (c == '\n') o += " | ";
    else if (isalnum((unsigned char)c) || c == ' ' || c == '.' || c == ':' || c == '?' || c == '-' || c == '<' || c == '>') o += c;
  }
  return o;
}

String DtcScanner::ecuList() const {
  String s;
  for (auto e : _ecus) {
    if (s.length()) s += ",";
    s += _ecuHex(e, _elm.bus());
  }
  return s;
}

// Défauts (19 02) et référence (22 F113, sinon F111) d'un module. false si l'adaptateur refuse ATCRA.
bool DtcScanner::_readModule(ModuleResult& r) {
  const unsigned long t0 = millis();
  if (!_target(r.tx, r.rx)) {
    _adapterSupportsFilter = false;
    return false;
  }
  r.dtcs.clear();
  r.part = "";
  bool answered = false, positive = false;
  const auto msgs = _elm.query("1902FF", 1500);        // ReadDTCInformation, tous statuts
  r.raw = rawShort(_elm.lastRaw());
  for (const auto& m : msgs) {
    if (m.data.empty()) continue;
    answered = true;                                    // refus (7F 19 xx) compris : le module est là
    if (m.data[0] != 0x59) continue;
    positive = true;
    for (const auto& u : obd::decodeUdsDtcs(m)) {
      ModuleDtc d;
      d.code   = String(u.code.c_str());
      d.ftb    = u.ftb;
      d.status = u.status;
      r.dtcs.push_back(d);
    }
  }
  if (answered) {
    r.part = didText(_elm.query("22F113", 1500), 0x13);                        // référence livrée
    if (!r.part.length()) r.part = didText(_elm.query("22F111", 1500), 0x11);  // sinon référence de base
  }
  r.st = !answered ? 0 : (positive ? 1 : 2);
  r.ms = (uint16_t)min(millis() - t0, 65535UL);

  if (!answered) {
    Serial.printf("[MOD] %-6s %03X→%03X : pas de réponse\n", r.id.c_str(), (unsigned)r.tx, (unsigned)r.rx);
  } else {
    Serial.printf("[MOD] %-6s %03X→%03X : %d défaut(s)%s · réf. %s\n", r.id.c_str(), (unsigned)r.tx, (unsigned)r.rx, (int)r.dtcs.size(),
                  positive ? "" : " (lecture refusée)", r.part.length() ? r.part.c_str() : "—");
    for (const auto& d : r.dtcs) {
      Serial.printf("[MOD]        %s-%02X %s\n", d.code.c_str(), d.ftb,
                    (d.status & obd::UDS_CONFIRMED) ? "confirmé" : "en attente");
    }
  }
  return true;
}

bool DtcScanner::scanModules(const std::vector<ModuleTarget>& list, std::vector<ModuleResult>& out, String& error) {
  out.clear();
  error = "";
  if (_elm.bus() != obd::Bus::CAN11) {
    error = "Voiture non CAN 11 bits : lecture des calculateurs impossible";
    return false;
  }

  Serial.println("\n[MOD] ─── Lecture des calculateurs (UDS 19 02 défauts, 22 F113 référence) ───");
  const unsigned long t0 = millis();
  if (_ecus.empty()) discoverEcus();   // calculateurs OBD présents : montrés dans le détail de la lecture
  std::vector<ModuleTarget> targets = list;
  if (targets.empty()) {
    for (const auto& def : kModules) {
      ModuleTarget t;
      t.id = def.id;
      t.tx = def.tx;
      t.rx = (uint16_t)(def.tx + 8);
      targets.push_back(t);
    }
  }
  int present = 0;
  for (const auto& def : targets) {
    ModuleResult r;
    r.id = def.id;
    r.tx = def.tx;
    r.rx = def.rx ? def.rx : (uint16_t)(def.tx + 8);
    if (!_adapterSupportsFilter || !_readModule(r)) {
      error = "Adaptateur sans filtre ATCRA : lecture des calculateurs impossible";
      break;
    }
    if (r.st) present++;
    out.push_back(r);
  }
  _restoreFunctionalHeader();
  _elm.setHeaders(false);
  _modMs = millis() - t0;

  if (error.length()) return false;
  if (present == 0) {
    error = "Aucun calculateur n'a répondu (contact coupé, ou voiture d'une autre marque que Ford)";
    return false;
  }
  Serial.printf("[MOD] ✓ %d calculateur(s) sur %d répondent\n", present, (int)out.size());
  return true;
}

bool DtcScanner::refreshModules(std::vector<ModuleResult>& mods, const std::vector<ClearTarget>& touched) {
  bool any = false;
  for (auto& m : mods) {
    if (!m.st) continue;
    for (const auto& t : touched) {
      if (t.tx == m.tx && _adapterSupportsFilter) { _readModule(m); any = true; break; }
    }
  }
  if (any) {
    _restoreFunctionalHeader();
    _elm.setHeaders(false);
  }
  return any;
}

// ─── Effacement ciblé (UDS 14 ClearDiagnosticInformation) ────
// 1 accepté (54), 0 refusé (7F 14 nrc ; 78 = « patientez », ignoré), -1 pas de réponse
static int8_t clearAnswer(const std::vector<obd::EcuMessage>& msgs, uint8_t& nrc) {
  int8_t r = -1;
  for (const auto& m : msgs) {
    if (!m.data.empty() && m.data[0] == 0x54) return 1;
    if (obd::isNegativeResponse(m, 0x14) && m.data.size() > 2 && m.data[2] != 0x78) {
      nrc = m.data[2];
      r = 0;
    }
  }
  return r;
}

void DtcScanner::clearTargets(std::vector<ClearTarget>& list) {
  Serial.println("\n[CLR] ─── Effacement ciblé (UDS 14) ───");
  for (auto& t : list) {
    t.nrc = 0;
    if (!_elm.isCan() || !_adapterSupportsFilter || !_target(t.tx, t.rx)) {
      t.res = -2;   // ligne K, ou adaptateur sans filtre : seul l'effacement complet (mode 04) existe
      continue;
    }
    char cmd[10];
    snprintf(cmd, sizeof(cmd), "14%06lX", (unsigned long)(t.dtc & 0xFFFFFFUL));
    t.res = clearAnswer(_elm.query(cmd, ELM_DTC_TIMEOUT_MS), t.nrc);
    if (t.res == 0 && t.nrc == 0x7F) {   // refusé en session normale : nouvel essai en session étendue
      _elm.query("1003", 1000);
      t.res = clearAnswer(_elm.query(cmd, ELM_DTC_TIMEOUT_MS), t.nrc);
      _elm.query("1001", 1000);
    }
    // Tous les codes d'un calculateur OBD sans UDS : mode 04 adressé à lui seul
    const uint32_t resp = _elm.bus() == obd::Bus::CAN29 ? (0x18DAF100UL | ((t.tx >> 8) & 0xFF)) : (t.rx ? t.rx : t.tx + 8);
    bool obdEcu = false;
    for (auto e : _ecus) if (e == resp) obdEcu = true;
    if (t.res != 1 && t.dtc == 0xFFFFFFUL && obdEcu) {
      for (const auto& m : _elm.query("04", ELM_DTC_TIMEOUT_MS)) {
        if (!m.data.empty() && m.data[0] == 0x44) { t.res = 1; t.nrc = 0; }
      }
    }
    Serial.printf("[CLR] %lX %06lX : %s (NRC %02X)\n", (unsigned long)t.tx, (unsigned long)t.dtc,
                  t.res == 1 ? "effacé" : t.res == 0 ? "refusé" : "pas de réponse", t.nrc);
  }
  _restoreFunctionalHeader();
  _elm.setHeaders(false);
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
