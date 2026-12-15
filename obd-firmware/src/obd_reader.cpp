#include "obd_reader.h"
#include "config.h"
#include "vin_decode.h"
#include <algorithm>

// ═══════════════════════════════════════════════════════════════
//  obd_reader.cpp — Données live, moniteurs, freeze frame, VIN
// ═══════════════════════════════════════════════════════════════

// Liste des PID supportés inconnue (ex. Renault KWP2000 qui annonce une liste vide) :
// un PID qui ne répond pas MISS_LIMIT fois de suite, moteur tournant, n'est plus demandé
// jusqu'à la prochaine connexion. Si la liste est connue, elle seule décide.
static const uint8_t MISS_LIMIT = 3;

// ─── Groupe rapide ───────────────────────────────────────────
// 62 = couple réel (%) : seulement si la voiture l’annonce (CAN : 6 PID par requête au plus)
static const uint8_t kFast[] = {0x0C, 0x0D, 0x11, 0x04, 0x10, 0x62};

static int fastLen(uint8_t pid) {
  switch (pid) {
    case 0x0C: case 0x10: return 2;
    case 0x0D: case 0x11: case 0x04: case 0x62: return 1;
    default: return 0;
  }
}

static float* fastField(LiveData& d, uint8_t pid) {
  switch (pid) {
    case 0x0C: return &d.rpm;
    case 0x0D: return &d.speed;
    case 0x11: return &d.throttle;
    case 0x04: return &d.engineLoad;
    case 0x10: return &d.mafGrams;
    case 0x62: return &d.torquePct;
    default: return nullptr;
  }
}

static void decodeFast(uint8_t pid, const uint8_t* b, LiveData& d) {
  switch (pid) {
    case 0x0C: d.rpm        = ((b[0] * 256) + b[1]) / 4.0f;   break;
    case 0x0D: d.speed      = b[0];                           break;
    case 0x11: d.throttle   = b[0] * 100.0f / 255.0f;         break;
    case 0x04: d.engineLoad = b[0] * 100.0f / 255.0f;         break;
    case 0x10: d.mafGrams   = ((b[0] * 256) + b[1]) / 100.0f; break;
    case 0x62: d.torquePct  = b[0] - 125.0f;                  break;
  }
}

// ─── Groupe lent ─────────────────────────────────────────────
// Éléments qui ne sont pas un PID unique
static const uint8_t SLOW_VOLT = 0xF0;   // ATRV
static const uint8_t SLOW_RAIL = 0xF1;   // PID 23, sinon 22
static const uint8_t kSlow[] = {0x05, SLOW_VOLT, 0x0B, 0x0E, 0x06, 0x07, 0x14, 0x2F, 0x5C, 0x46, SLOW_RAIL, 0xA6, 0x63};
static const uint8_t kSlowCount = sizeof(kSlow);

OBDReader::OBDReader(ELM327& elm) : _elm(elm) {}

// ─── PID supportés ───────────────────────────────────────────
bool OBDReader::isSupported(uint8_t pid) const {
  if (!_pidsKnown) return true;          // inconnu : on tente tout (comportement d'origine)
  if (pid == 0 || pid > kPidMax) return true;
  return (_supported[pid >> 3] >> (pid & 7)) & 1;
}

void OBDReader::detectSupportedPids() {
  memset(_supported, 0, sizeof(_supported));
  _pidsKnown = false;
  memset(_misses, 0, sizeof(_misses));
  _multi = MULTI_UNKNOWN;
  _rpmOk = false;
  _slowNext = kSlowCount;

  // Chaque réponse 41 XX A B C D indique les 32 PID suivants ; on fusionne tous les calculateurs
  for (uint8_t base = 0x00; base <= 0xA0; base += 0x20) {
    if (base != 0 && !isSupported(base)) break;   // PID 20, 40… A0 = "page suivante disponible"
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
          if (pid <= kPidMax) _supported[pid >> 3] |= (1 << (pid & 7));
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
    for (int p = 1; p <= kPidMax; p++) if (isSupported(p)) Serial.printf(" %02X", p);
    Serial.println();
    // PID que le boîtier lit et que la voiture n'annonce pas : envoyés à null, jamais demandés
    static const uint8_t kUsed[] = {0x0C, 0x0D, 0x11, 0x04, 0x10, 0x05, 0x0B, 0x0E, 0x06, 0x07,
                                    0x14, 0x2F, 0x5C, 0x46, 0x23, 0x22, 0xA6};
    Serial.print("[PID] Non supportés parmi ceux du boîtier :");
    int missing = 0;
    for (uint8_t p : kUsed) if (!isSupported(p)) { Serial.printf(" %02X", p); missing++; }
    Serial.println(missing ? "  (rampe : 22 ou 23 suffit ; A6 = compteur km, voitures récentes)" : " aucun");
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

bool OBDReader::_wanted(uint8_t pid) const {
  if (!isSupported(pid)) return false;
  return _pidsKnown || pid > kPidMax || _misses[pid] < MISS_LIMIT;
}

// À n'appeler que moteur tournant (régime > 0) : une voiture qui ne répond plus du
// tout, ou un calculateur qui se tait moteur arrêté, ne doit pas faire oublier ses PID.
void OBDReader::_noteMiss(uint8_t pid) {
  if (_pidsKnown || pid > kPidMax || _misses[pid] >= MISS_LIMIT) return;
  if (++_misses[pid] == MISS_LIMIT) {
    Serial.printf("[PID] %02X ne répond pas — plus demandé jusqu'à la prochaine connexion\n", pid);
  }
}

// ─── Groupe rapide ───────────────────────────────────────────
void OBDReader::readFast(LiveData& d) {
  d.rpm = d.speed = d.throttle = d.engineLoad = d.mafGrams = d.torquePct = NAN;

  if (_elm.isCan() && _multi != MULTI_OFF) {
    const int got = _readFastMulti(d);   // -1 = requête groupée inutile (moins de 2 PID)
    if (_multi == MULTI_ON && got > 0) {
      _rpmOk = d.rpm > 0;
      return;
    }
    if (_multi == MULTI_UNKNOWN && got >= 0) {
      // Premier essai : on compare avec une requête par PID. Certains adaptateurs
      // ne renvoient que le premier PID d'une requête groupée.
      LiveData single;
      const int gotSingle = _readFastSingle(single);
      if (gotSingle > got) {
        _multi = MULTI_OFF;
        for (uint8_t pid : kFast) *fastField(d, pid) = *fastField(single, pid);
        Serial.printf("[PID] Requête groupée incomplète (%d/%d) — une requête par PID\n", got, gotSingle);
      } else if (got > 0) {
        _multi = MULTI_ON;
        Serial.printf("[PID] ✓ Groupe rapide en une seule requête CAN (%d PID)\n", got);
      }
      _rpmOk = d.rpm > 0;
      return;
    }
    // Requête groupée sans réponse : requêtes simples pour ce cycle
  }
  _readFastSingle(d);
  _rpmOk = d.rpm > 0;
}

int OBDReader::_readFastSingle(LiveData& d) {
  int got = 0;
  uint8_t b[2];
  for (uint8_t pid : kFast) {                     // 0C en premier : sert de témoin pour les autres
    if (!_wanted(pid)) continue;
    if (_pid(pid, b, fastLen(pid))) {
      decodeFast(pid, b, d);
      _misses[pid] = 0;
      got++;
    } else if (pid == 0x0C) {
      // Pas de régime : la voiture ne répond sans doute plus (contact coupé). On n'attend pas
      // un délai de plus par PID ; les autres valeurs restent null pour ce cycle.
      break;
    } else if (d.rpm > 0) {   // 0C est lu en premier : moteur tournant
      _noteMiss(pid);
    }
  }
  return got;
}

// CAN : "010C0D110410" → une réponse par calculateur "41 0C A B 0D A 11 A 04 A 10 A B"
// (ISO-TP multi-trames, réassemblé par query()). Un PID non supporté est simplement absent.
int OBDReader::_readFastMulti(LiveData& d) {
  char cmd[16] = "01";
  int requested = 0;
  for (uint8_t pid : kFast) {
    if (!_wanted(pid)) continue;
    snprintf(cmd + 2 + requested * 2, sizeof(cmd) - 2 - requested * 2, "%02X", pid);
    requested++;
  }
  if (requested < 2) return -1;

  auto msgs = _elm.query(cmd, 1000);
  // Calculateur moteur d'abord (7E8 / 18DAF110 = plus petite adresse)
  std::sort(msgs.begin(), msgs.end(),
            [](const obd::EcuMessage& a, const obd::EcuMessage& b) { return a.ecu < b.ecu; });

  int got = 0;
  for (const auto& m : msgs) {
    if (m.data.size() < 3 || m.data[0] != 0x41) continue;
    size_t i = 1;
    while (i < m.data.size()) {
      const uint8_t pid = m.data[i];
      const int n = fastLen(pid);
      if (n == 0 || i + 1 + n > m.data.size()) break;
      if (isnan(*fastField(d, pid))) {
        decodeFast(pid, &m.data[i + 1], d);
        got++;
      }
      i += 1 + n;
    }
  }
  return got;
}

// Rapport engagé (01 A4) : seulement si la voiture l’annonce, moteur tournant. Brut, décodé
// par le serveur : rapport de boîte = (256C+D)/1000 ; n° du rapport à confirmer sur voiture.
void OBDReader::readGear(LiveData& d) {
  d.gearA4 = 0;
  uint8_t b[4];
  if (_pidsKnown && _rpmOk && _pid(0xA4, b, 4))
    d.gearA4 = ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
}

// ─── Tous les PID annoncés (page « Tous les PID ») ───────────
// Octets d'une réponse « 41 PID … » (en-têtes OFF), tous : trame simple sur une ligne, ou trame
// longue CAN (« 00A » puis « 0: … », « 1: … »). Première réponse seulement ; -1 si absente.
static int pidAllBytes(const String& raw, uint8_t pid, uint8_t* out, int maxN) {
  uint8_t buf[64];
  int n = 0, total = -1;
  bool multi = false;
  int pos = 0;
  const int L = raw.length();
  while (pos < L) {
    int end = raw.indexOf('\n', pos);
    if (end < 0) end = L;
    String line = raw.substring(pos, end);
    pos = end + 1;
    line.trim();
    if (!line.length()) continue;
    if (line.length() == 3 && isxdigit(line[0]) && isxdigit(line[1]) && isxdigit(line[2])) {
      total = strtol(line.c_str(), nullptr, 16);   // trame longue : nombre d'octets
      n = 0;
      multi = true;
      continue;
    }
    const int colon = line.indexOf(':');
    const bool cont = colon > 0 && colon <= 2;     // « 0: », « 1: »… suite de la trame longue
    if (multi && !cont) multi = false;
    if (!multi) n = 0;
    int i = cont ? colon + 1 : 0;
    const int LL = line.length();
    while (i < LL && n < 64) {
      while (i < LL && line[i] == ' ') i++;
      const int st = i;
      while (i < LL && line[i] != ' ') i++;
      if (i - st == 2 && isxdigit(line[st]) && isxdigit(line[st + 1]))
        buf[n++] = (uint8_t)strtol(line.substring(st, i).c_str(), nullptr, 16);
    }
    if (multi && total > 0 && n < total) continue;   // trame longue pas finie
    if (multi && total > 0) n = min(n, total);
    if (n >= 2 && buf[0] == 0x41 && buf[1] == pid) {
      const int k = min(n - 2, maxN);
      memcpy(out, buf + 2, k);
      return k;
    }
    multi = false;
    total = -1;
    n = 0;
  }
  return -1;
}

// PID annoncés, sauf pages de la liste (20, 40…) et PID déjà lus par les groupes rapide et lent
// (le backend les reprend de la trame) et A4 (lu à chaque cycle)
void OBDReader::listAllPids(std::vector<RawPid>& out) {
  out.clear();
  _allNext = 0;
  if (!_pidsKnown) return;   // liste inconnue : on n'interroge pas les 192 PID un par un
  static const uint8_t kSkip[] = {0x0C, 0x0D, 0x11, 0x04, 0x10, 0x62, 0x05, 0x0B, 0x0E, 0x06, 0x07,
                                  0x14, 0x2F, 0x5C, 0x46, 0x23, 0x22, 0xA6, 0x63, 0xA4};
  for (int p = 1; p <= kPidMax; p++) {
    if ((p & 0x1F) == 0 || !isSupported(p)) continue;
    bool skip = false;
    for (uint8_t s : kSkip) skip = skip || s == p;
    if (skip) continue;
    RawPid r;
    r.pid = (uint8_t)p;
    out.push_back(r);
  }
  Serial.printf("[PID] Boucle « tous les PID » : %u PID en plus des groupes rapide et lent\n", (unsigned)out.size());
}

bool OBDReader::readAllNext(std::vector<RawPid>& list) {
  for (size_t tries = 0; tries < list.size(); tries++) {
    RawPid& p = list[_allNext % list.size()];
    _allNext = (_allNext + 1) % list.size();
    if (p.miss >= MISS_LIMIT) continue;
    char cmd[6];
    snprintf(cmd, sizeof(cmd), "01%02X", p.pid);
    uint8_t b[sizeof(p.d)];
    const int n = pidAllBytes(_elm.readPID(cmd, 700), p.pid, b, sizeof(b));
    if (n > 0) {
      p.len = (uint8_t)n;
      memcpy(p.d, b, n);
      p.seq++;
      p.miss = 0;
    } else if (++p.miss >= MISS_LIMIT) {
      p.len = 0;   // ne répond plus : plus envoyé
    }
    return true;
  }
  return false;
}

String OBDReader::supportedHex() const {
  if (!_pidsKnown) return "";
  String s;
  char h[3];
  for (int byte = 0; byte < kPidMax / 8; byte++) {
    uint8_t v = 0;
    for (int bit = 0; bit < 8; bit++) {
      if (isSupported(byte * 8 + bit + 1)) v |= 0x80 >> bit;
    }
    snprintf(h, sizeof(h), "%02X", v);
    s += h;
  }
  return s;
}

float OBDReader::readRpm() {
  uint8_t b[2];
  if (_pid(0x0C, b, 2)) return ((b[0] * 256) + b[1]) / 4.0f;
  return NAN;
}

// 41 A6 A B C D → (A·2²⁴ + B·2¹⁶ + C·2⁸ + D) / 10 km
float OBDReader::readOdometer() {
  uint8_t b[4];
  if (!_pid(0xA6, b, 4)) return NAN;
  const uint32_t raw = ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
  return raw <= 20000000UL ? raw / 10.0f : NAN;   // plus de 2 millions de km : réponse incohérente
}

// ─── Groupe lent ─────────────────────────────────────────────
bool OBDReader::slowSweepPending() const {
  return _slowNext < kSlowCount;
}

void OBDReader::readSlowNext(LiveData& d) {
  while (_slowNext < kSlowCount) {
    if (_readSlowItem(kSlow[_slowNext++], d)) return;   // une requête est partie : on rend la main
  }
}

// Renvoie true si une requête a été envoyée à la voiture (false = élément sauté)
bool OBDReader::_readSlowItem(uint8_t item, LiveData& d) {
  uint8_t b[2];

  if (item == 0xA6) {
    d.odometerKm = NAN;
    if (!_wanted(0xA6)) return false;
    d.odometerKm = readOdometer();
    if (!isnan(d.odometerKm)) _misses[0xA6] = 0;
    else if (_rpmOk) _noteMiss(0xA6);
    return true;
  }

  if (item == SLOW_VOLT) {
    // Batterie : ATRV (mesure de l'adaptateur sur la broche 16). < 6 V = non lue.
    d.battVolt = voltOrNan(_elm.readVoltage());
    return true;
  }

  if (item == SLOW_RAIL) {
    // Pression rail : PID 23 (diesel / injection directe, ×10 kPa) sinon PID 22 (×0,079 kPa)
    d.fuelRailPres = NAN;
    bool asked = false;
    if (_wanted(0x23)) {
      asked = true;
      if (_pid(0x23, b, 2)) {
        d.fuelRailPres = ((b[0] * 256) + b[1]) * 10.0f;
        _misses[0x23] = 0;
        return true;
      }
      if (_rpmOk) _noteMiss(0x23);
    }
    if (_wanted(0x22)) {
      asked = true;
      if (_pid(0x22, b, 2)) {
        d.fuelRailPres = ((b[0] * 256) + b[1]) * 0.079f;
        _misses[0x22] = 0;
        return true;
      }
      if (_rpmOk) _noteMiss(0x22);
    }
    return asked;
  }

  float* f = nullptr;
  int n = 1;
  switch (item) {
    case 0x05: f = &d.coolantTemp; break;
    case 0x0B: f = &d.mapKpa;      break;
    case 0x0E: f = &d.ignTiming;   break;
    case 0x06: f = &d.stft;        break;
    case 0x07: f = &d.ltft;        break;
    case 0x14: f = &d.o2Voltage; n = 2; break;
    case 0x2F: f = &d.fuelLevel;   break;
    case 0x5C: f = &d.oilTemp;     break;
    case 0x46: f = &d.ambientTemp; break;
    case 0x63: f = &d.refTorque; n = 2; break;
    default: return false;
  }
  *f = NAN;
  if (!_wanted(item)) return false;
  if (!_pid(item, b, n)) {
    if (_rpmOk) _noteMiss(item);
    return true;
  }
  _misses[item] = 0;
  const float A = b[0];
  switch (item) {
    case 0x05: case 0x5C: case 0x46: *f = A - 40.0f;                   break;
    case 0x0B:                       *f = A;                           break;
    case 0x0E:                       *f = A / 2.0f - 64.0f;            break;
    case 0x06: case 0x07:            *f = (A - 128.0f) * 100.0f / 128.0f; break;
    case 0x14:                       *f = A * 0.005f;                  break;
    case 0x2F:                       *f = A * 100.0f / 255.0f;         break;
    case 0x63:                       *f = A * 256.0f + b[1];           break;
  }
  return true;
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

  // Valeur non lue = NAN (FreezeFrame() ci-dessus)
  r = _elm.readPID("020C00", 1000);
  if (_elm.pidBytes(r, 0x42, 0x0C, b, 2, 1)) out.rpm = ((b[0] * 256) + b[1]) / 4.0f;
  r = _elm.readPID("020D00", 1000);
  if (_elm.pidBytes(r, 0x42, 0x0D, b, 1, 1)) out.speed = b[0];
  r = _elm.readPID("020500", 1000);
  if (_elm.pidBytes(r, 0x42, 0x05, b, 1, 1)) out.temp = b[0] - 40.0f;
  r = _elm.readPID("020400", 1000);
  if (_elm.pidBytes(r, 0x42, 0x04, b, 1, 1)) out.load = b[0] * 100.0f / 255.0f;

  Serial.printf("[FF] %s → RPM=%.0f SPD=%.0f TMP=%.0f LOAD=%.0f\n",
    out.dtc.c_str(), out.rpm, out.speed, out.temp, out.load);
}

// ─── VIN (mode 09 PID 02) ────────────────────────────────────
// Caractères VIN valides : 0-9 et A-Z sauf I, O, Q
static bool isVinChar(uint8_t c) {
  return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z' && c != 'I' && c != 'O' && c != 'Q');
}

// Garde les caractères VIN (le bourrage 00 est écarté) ; les 17 derniers, ou "" si moins
static String vinFromBytes(const std::vector<uint8_t>& bytes) {
  String s;
  for (uint8_t c : bytes) if (isVinChar(c)) s += (char)c;
  return s.length() >= 17 ? s.substring(s.length() - 17) : String();
}

// Une réponse par calculateur (en-têtes ON) → un VIN plausible par calculateur dans `found`.
// svc / id : octets de réponse attendus (49 02, 62 F1, 5A 90) ; skip : octets avant le VIN.
// Moteur et boîte répondent souvent tous les deux : sans séparation, leurs VIN se mélangeraient.
void OBDReader::_vinCandidates(const char* cmd, uint8_t svc, uint8_t id, uint8_t skip, int timeout,
                               std::vector<String>& found) {
  auto msgs = _elm.query(cmd, timeout);
  std::stable_sort(msgs.begin(), msgs.end(),
                   [](const obd::EcuMessage& a, const obd::EcuMessage& b) { return a.ecu < b.ecu; });
  size_t i = 0;
  while (i < msgs.size()) {
    const uint32_t ecu = msgs[i].ecu;
    std::vector<const obd::EcuMessage*> parts;
    for (; i < msgs.size() && msgs[i].ecu == ecu; i++) {
      const auto& d = msgs[i].data;
      if (d.size() > skip && d[0] == svc && d[1] == id) parts.push_back(&msgs[i]);
    }
    // 09 02 en ligne K : 5 trames dans l'ordre de leur numéro ; CAN : une seule (compteur 01)
    if (svc == 0x49) {
      std::stable_sort(parts.begin(), parts.end(),
                       [](const obd::EcuMessage* a, const obd::EcuMessage* b) { return a->data[2] < b->data[2]; });
    }
    std::vector<uint8_t> bytes;
    for (const auto* p : parts) bytes.insert(bytes.end(), p->data.begin() + skip, p->data.end());
    const String v = vinFromBytes(bytes);
    if (vin::plausible(v)) found.push_back(v);
    else if (v.length()) Serial.printf("[VIN] Ignoré (calculateur %lX) : %s\n", (unsigned long)ecu, v.c_str());
  }
}

bool OBDReader::readVIN(String& vinOut) {
  Serial.println("[VIN] Lecture du numéro de châssis (09 02)…");
  vinOut = "";
  const bool can = _elm.isCan();
  const int timeout = can ? 3000 : 5000;   // K-Line : 5 trames, plus lent
  std::vector<String> found;

  // 1. En-têtes ON : tous les calculateurs (CAN : ISO-TP réassemblé ; K-Line : 5 trames de 4 octets)
  _vinCandidates("0902", 0x49, 0x02, 3, timeout, found);

  // 2. Secours, en-têtes OFF : tous les octets de la réponse (adaptateurs au format inhabituel)
  String raw;
  if (found.empty()) {
    raw = _elm.readPID("0902", timeout);
    std::vector<uint8_t> bytes;
    int k = 0;
    const int len = raw.length();
    while (k < len) {
      while (k < len && (raw[k] == ' ' || raw[k] == '\n')) k++;
      const int st = k;
      while (k < len && raw[k] != ' ' && raw[k] != '\n') k++;
      if (k - st == 2 && isxdigit(raw[st]) && isxdigit(raw[st + 1])) {   // "0:", "014"… ignorés
        bytes.push_back((uint8_t)strtol(raw.substring(st, k).c_str(), nullptr, 16));
      }
    }
    const String v = vinFromBytes(bytes);
    if (vin::plausible(v)) found.push_back(v);
  }

  // 3. Voitures sans 09 02 : identifiant constructeur. Lecture seule, en session par défaut.
  //    CAN : UDS ReadDataByIdentifier F190 ; KWP2000 (ATSP4/5) : ReadEcuIdentification 90.
  if (found.empty()) {
    const int p = _elm.status().protoNum;
    if (can) {
      Serial.println("[VIN] Pas de VIN en 09 02 — essai UDS 22 F190");
      _vinCandidates("22F190", 0x62, 0xF1, 3, 2500, found);
    } else if (p == 4 || p == 5) {
      Serial.println("[VIN] Pas de VIN en 09 02 — essai KWP 1A 90");
      _vinCandidates("1A90", 0x5A, 0x90, 2, 4000, found);
    }
  }

  // Plusieurs calculateurs : le VIN le plus fréquent ; à égalité, le moteur (plus petite adresse)
  size_t bestCount = 0;
  for (const auto& a : found) {
    const size_t n = std::count(found.begin(), found.end(), a);
    if (n > bestCount) { bestCount = n; vinOut = a; }
  }
  if (vinOut.length() == 17) {
    for (const auto& a : found) {
      if (a != vinOut) { Serial.printf("[VIN] ⚠ Un autre calculateur donne %s\n", a.c_str()); break; }
    }
    const VinInfo vi = vin::decode(vinOut, !can);
    Serial.printf("[VIN] ✓ %s — %s · %s · année %s · contrôle %s\n", vinOut.c_str(),
                  vi.make ? vi.make : "constructeur inconnu", vi.country ? vi.country : "pays inconnu",
                  vi.year ? String(vi.year).c_str() : "—",
                  vi.checkOk ? "✓" : (vi.checkRequired ? "✗" : "non utilisé (normal en Europe)"));
    return true;
  }
  // Réponse brute affichée : utile pour comprendre pourquoi le VIN n'est pas reconnu
  raw.replace("\n", " | ");
  Serial.printf("[VIN] ✗ Non lu (réponse : %s)\n", raw.length() ? raw.substring(0, 160).c_str() : "aucune");
  return false;
}

// ─── Mode 06 : autotests des moniteurs (CAN) ─────────────────
// 0600, 0620… : moniteurs (MID) supportés, 32 par masque, bit 0x01 du dernier octet = tranche
// suivante. Puis 06xx par moniteur : enregistrements de 9 octets
// MID TID UAS valeur(2) min(2) max(2). Une à trois secondes, à la connexion et au rescan.
bool OBDReader::readMode06(std::vector<Mode06Test>& out) {
  out.clear();
  if (!_elm.isCan()) return false;

  uint8_t mids[32] = {0};   // bit n = MID n supporté
  for (int base = 0; base <= 0xE0; base += 0x20) {
    char cmd[5];
    snprintf(cmd, sizeof(cmd), "06%02X", base);
    bool next = false;
    for (const auto& m : _elm.query(cmd, 1500)) {
      const auto& d = m.data;
      if (d.size() < 6 || d[0] != 0x46 || d[1] != base) continue;
      for (int b = 0; b < 32; b++) {
        if (d[2 + b / 8] & (0x80 >> (b % 8))) mids[(base + 1 + b) / 8] |= 1 << ((base + 1 + b) % 8);
      }
      if (d[5] & 0x01) next = true;
    }
    if (!next) break;
  }

  for (int mid = 1; mid <= 0xFF && out.size() < 64; mid++) {
    if (mid % 0x20 == 0 || !(mids[mid / 8] & (1 << (mid % 8)))) continue;
    char cmd[5];
    snprintf(cmd, sizeof(cmd), "06%02X", mid);
    for (const auto& m : _elm.query(cmd, 1000)) {
      const auto& d = m.data;
      if (d.empty() || d[0] != 0x46) continue;
      for (size_t i = 1; i + 9 <= d.size() && out.size() < 64; i += 9) {
        Mode06Test t;
        t.mid   = d[i];
        t.tid   = d[i + 1];
        t.uas   = d[i + 2];
        t.value = (d[i + 3] << 8) | d[i + 4];
        t.min   = (d[i + 5] << 8) | d[i + 6];
        t.max   = (d[i + 7] << 8) | d[i + 8];
        out.push_back(t);
      }
    }
  }

  int failed = 0;
  for (const auto& t : out) {
    if (t.pass()) continue;
    failed++;
    Serial.printf("[MODE 06] ✗ moniteur %02X test %02X : %u hors [%u ; %u] (unité %02X)\n",
                  t.mid, t.tid, t.value, t.min, t.max, t.uas);
  }
  Serial.printf("[MODE 06] %u test(s) lus, %d hors limites\n", (unsigned)out.size(), failed);
  return !out.empty();
}

// ─── Estimation des moniteurs par les codes (secours) ────────
void OBDReader::readSystemStatus(SystemStatus& out, const std::vector<String>& codes) {
  out = SystemStatus();
  for (const auto& c : codes) {
    if (c.startsWith("P030")) out.misfireOk  = false;
    if (c.startsWith("P042") || c.startsWith("P043")) out.catalystOk = false;
    if (c.startsWith("P013") || c.startsWith("P014") ||
        c.startsWith("P015") || c.startsWith("P016")) out.o2Ok = false;
    if (c.startsWith("P040") || c.startsWith("P041")) out.egrOk  = false;
    if (c.startsWith("P044") || c.startsWith("P045")) out.evapOk = false;
    if (c.startsWith("P010") || c.startsWith("P011")) out.airOk  = false;
  }
}
