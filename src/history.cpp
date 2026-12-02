#include "history.h"

// ═══════════════════════════════════════════════════════════════
//  history.cpp — Gestion de l'historique des sessions de diag
// ═══════════════════════════════════════════════════════════════

DiagHistory::DiagHistory() : _count(0), _head(0) {}

String DiagHistory::codesJson(const std::vector<String>& codes) {
  String j = "[";
  for (size_t i = 0; i < codes.size(); i++) {
    if (i) j += ",";
    j += "\"" + codes[i] + "\"";
  }
  return j + "]";
}

void DiagHistory::record(const OBDState& state, const String& ts) {
  int idx = (_head + _count) % HISTORY_MAX;
  if (_count == HISTORY_MAX) {
    // Buffer plein : écraser la plus ancienne
    _head = (_head + 1) % HISTORY_MAX;
  } else {
    _count++;
  }

  DiagSession& s = _sessions[idx];
  s.timestamp   = ts;
  s.make        = state.vehicle.make;
  s.model       = state.vehicle.model;
  s.year        = state.vehicle.year;
  s.engine      = state.vehicle.engine;
  s.protocol    = state.protocol;
  s.baud        = state.baud;
  s.dtcJson     = codesJson(state.dtcCodes);
  s.dtcCount    = (int)state.dtcCodes.size();
  s.rpm         = state.live.rpm;
  s.speed       = state.live.speed;
  s.temp        = state.live.coolantTemp;
  s.battVolt    = state.live.battVolt;
  s.engineLoad  = state.live.engineLoad;
  s.cleared     = false;

  Serial.printf("[HIST] Session enregistrée — %s %s %s — %d DTC\n",
    s.make.c_str(), s.model.c_str(), s.year.c_str(), s.dtcCount);
}

void DiagHistory::markCleared() {
  if (_count == 0) return;
  int idx = (_head + _count - 1) % HISTORY_MAX;
  _sessions[idx].cleared = true;
  Serial.println("[HIST] Dernière session marquée 'DTC effacés'");
}

void DiagHistory::clearAll() {
  _count = 0;
  _head  = 0;
  Serial.println("[HIST] Historique effacé");
}

int DiagHistory::count() const { return _count; }

const DiagSession* DiagHistory::get(int index) const {
  if (index < 0 || index >= _count) return nullptr;
  // 0 = plus récente
  int real = (_head + _count - 1 - index) % HISTORY_MAX;
  return &_sessions[real];
}

String DiagHistory::toJson() const {
  String out = "[";
  for (int i = 0; i < _count; i++) {
    const DiagSession* s = get(i);
    if (!s) continue;
    if (i > 0) out += ",";
    out += "{";
    out += "\"ts\":\""       + s->timestamp   + "\",";
    out += "\"make\":\""     + s->make        + "\",";
    out += "\"model\":\""    + s->model       + "\",";
    out += "\"year\":\""     + s->year        + "\",";
    out += "\"engine\":\""   + s->engine      + "\",";
    out += "\"protocol\":\"" + s->protocol    + "\",";
    out += "\"baud\":"       + String(s->baud)       + ",";
    out += "\"rpm\":"        + jsonNum(s->rpm)          + ",";
    out += "\"speed\":"      + jsonNum(s->speed)        + ",";
    out += "\"temp\":"       + jsonNum(s->temp)         + ",";
    out += "\"volt\":"       + jsonNum(s->battVolt, 2)  + ",";
    out += "\"load\":"       + jsonNum(s->engineLoad)   + ",";
    out += "\"dtc_count\":"  + String(s->dtcCount)   + ",";
    out += "\"dtc\":"        + s->dtcJson            + ",";
    out += "\"cleared\":"    + String(s->cleared?"true":"false");
    out += "}";
  }
  out += "]";
  return out;
}
