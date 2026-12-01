#include "obd_parse.h"

#include <cctype>
#include <cstdio>
#include <cstdlib>

namespace obd {

Bus busFromProtocolNumber(int protoNum) {
  switch (protoNum) {
    case 6: case 8: case 0xB: return Bus::CAN11;
    case 7: case 9: case 0xC: return Bus::CAN29;
    case 1: case 2: case 3: case 4: case 5: return Bus::KLINE;
    default: return Bus::UNKNOWN;
  }
}

static bool isHexToken(const std::string& t) {
  if (t.empty()) return false;
  for (char c : t) {
    if (!std::isxdigit(static_cast<unsigned char>(c))) return false;
  }
  return true;
}

static uint32_t hexVal(const std::string& t) {
  return static_cast<uint32_t>(std::strtoul(t.c_str(), nullptr, 16));
}

// Découpe une ligne en jetons ; renvoie false si un jeton n'est pas hexadécimal
static bool tokenizeHexLine(const std::string& line, std::vector<std::string>& out) {
  out.clear();
  std::string cur;
  for (char c : line) {
    if (c == ' ' || c == '\t' || c == '\r') {
      if (!cur.empty()) { out.push_back(cur); cur.clear(); }
    } else {
      cur += c;
    }
  }
  if (!cur.empty()) out.push_back(cur);
  if (out.empty()) return false;
  for (const auto& t : out) {
    if (!isHexToken(t)) return false;
  }
  return true;
}

namespace {
struct IsoTpBuffer {
  uint32_t ecu;
  std::vector<uint8_t> buf;
  size_t expected;
};
}  // namespace

std::vector<EcuMessage> parseHeaderedResponse(const std::string& raw, Bus bus) {
  std::vector<EcuMessage> out;
  std::vector<IsoTpBuffer> pending;  // trames CAN multi-segments en cours

  auto flushPending = [&](uint32_t ecu) {
    for (size_t i = 0; i < pending.size(); i++) {
      if (pending[i].ecu == ecu) {
        EcuMessage m;
        m.ecu = ecu;
        m.data = pending[i].buf;
        if (m.data.size() > pending[i].expected) m.data.resize(pending[i].expected);
        out.push_back(m);
        pending.erase(pending.begin() + static_cast<long>(i));
        return;
      }
    }
  };

  size_t start = 0;
  std::vector<std::string> tok;
  while (start <= raw.size()) {
    size_t end = raw.find('\n', start);
    if (end == std::string::npos) end = raw.size();
    std::string line = raw.substr(start, end - start);
    start = end + 1;

    if (!tokenizeHexLine(line, tok)) continue;

    if (bus == Bus::CAN11 || bus == Bus::CAN29) {
      uint32_t id = 0;
      size_t idx = 0;
      if (bus == Bus::CAN11) {
        if (tok[0].size() != 3) continue;          // ex : "7E8"
        id = hexVal(tok[0]);
        idx = 1;
      } else {
        if (tok.size() < 5) continue;              // ex : "18 DA F1 10"
        for (int k = 0; k < 4; k++) {
          if (tok[k].size() != 2) { id = 0; break; }
          id = (id << 8) | hexVal(tok[k]);
        }
        if (id == 0) continue;
        idx = 4;
      }
      std::vector<uint8_t> bytes;
      for (size_t k = idx; k < tok.size(); k++) {
        if (tok[k].size() != 2) { bytes.clear(); break; }
        bytes.push_back(static_cast<uint8_t>(hexVal(tok[k])));
      }
      if (bytes.empty()) continue;

      const uint8_t pci = bytes[0];
      const uint8_t type = pci >> 4;
      if (type == 0) {                       // Single Frame
        size_t len = pci & 0x0F;
        EcuMessage m;
        m.ecu = id;
        for (size_t k = 1; k < bytes.size() && m.data.size() < len; k++) m.data.push_back(bytes[k]);
        out.push_back(m);
      } else if (type == 1 && bytes.size() >= 2) {   // First Frame
        flushPending(id);  // une ancienne trame incomplète du même ECU est publiée telle quelle
        IsoTpBuffer b;
        b.ecu = id;
        b.expected = (static_cast<size_t>(pci & 0x0F) << 8) | bytes[1];
        b.buf.assign(bytes.begin() + 2, bytes.end());
        pending.push_back(b);
      } else if (type == 2) {                // Consecutive Frame
        for (auto& p : pending) {
          if (p.ecu != id) continue;
          p.buf.insert(p.buf.end(), bytes.begin() + 1, bytes.end());
          if (p.buf.size() >= p.expected) flushPending(id);
          break;
        }
      }
      // type 3 = Flow Control : ignoré
    } else {
      // J1850 / ISO 9141-2 / KWP2000 : [en-tête 3 octets (4 si octet de longueur)] [données] [checksum]
      std::vector<uint8_t> bytes;
      for (const auto& t : tok) {
        if (t.size() != 2) { bytes.clear(); break; }
        bytes.push_back(static_cast<uint8_t>(hexVal(t)));
      }
      if (bytes.size() < 5) continue;
      size_t hdr = 3;
      if ((bytes[0] & 0x80) && (bytes[0] & 0x3F) == 0) hdr = 4;  // KWP : longueur dans un octet séparé
      if (bytes.size() <= hdr + 1) continue;
      EcuMessage m;
      m.ecu = bytes[2];
      m.data.assign(bytes.begin() + static_cast<long>(hdr), bytes.end() - 1);  // sans checksum
      out.push_back(m);
    }
  }

  // Trames multi-segments incomplètes : on publie ce qui a été reçu
  while (!pending.empty()) flushPending(pending.front().ecu);
  return out;
}

std::string formatDtc(uint8_t a, uint8_t b) {
  static const char kType[4] = {'P', 'C', 'B', 'U'};
  char buf[8];
  std::snprintf(buf, sizeof(buf), "%c%X%X%02X", kType[(a >> 6) & 0x03], (a >> 4) & 0x03, a & 0x0F, b);
  return std::string(buf);
}

std::vector<std::string> decodeObdDtcs(const EcuMessage& msg, uint8_t serviceResp, Bus bus) {
  std::vector<std::string> codes;
  const auto& d = msg.data;
  if (d.empty() || d[0] != serviceResp) return codes;

  size_t i = 1;
  size_t maxPairs = SIZE_MAX;
  if (bus == Bus::CAN11 || bus == Bus::CAN29) {
    if (d.size() < 2) return codes;
    maxPairs = d[1];  // ISO 15765-4 : nombre de DTC
    i = 2;
  }
  for (size_t n = 0; i + 1 < d.size() && n < maxPairs; i += 2, n++) {
    if (d[i] == 0 && d[i + 1] == 0) continue;  // remplissage
    std::string c = formatDtc(d[i], d[i + 1]);
    bool dup = false;
    for (const auto& x : codes) {
      if (x == c) { dup = true; break; }
    }
    if (!dup) codes.push_back(c);
  }
  return codes;
}

std::vector<UdsDtc> decodeUdsDtcs(const EcuMessage& msg) {
  std::vector<UdsDtc> out;
  const auto& d = msg.data;
  if (d.size() < 3 || d[0] != 0x59 || d[1] != 0x02) return out;
  for (size_t i = 3; i + 3 < d.size(); i += 4) {
    if (d[i] == 0 && d[i + 1] == 0) continue;
    const uint8_t st = d[i + 3];
    if (!(st & (UDS_TEST_FAILED | UDS_PENDING | UDS_CONFIRMED))) continue;  // défaut ancien / non actif
    UdsDtc x;
    x.code = formatDtc(d[i], d[i + 1]);
    x.ftb = d[i + 2];
    x.status = st;
    out.push_back(x);
  }
  return out;
}

bool isNegativeResponse(const EcuMessage& msg, uint8_t service) {
  return msg.data.size() >= 2 && msg.data[0] == 0x7F && msg.data[1] == service;
}

}  // namespace obd
