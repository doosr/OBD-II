#include "history.h"

// ═══════════════════════════════════════════════════════════════
//  history.cpp — Gestion de l'historique des sessions de diag
// ═══════════════════════════════════════════════════════════════

DiagHistory::DiagHistory() : _count(0), _head(0) {}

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
  s.dtcJson     = state.dtcJson;
  s.rpm         = state.live.rpm;
  s.speed       = state.live.speed;
  s.temp        = state.live.coolantTemp;
  s.battVolt    = state.live.battVolt;
  s.engineLoad  = state.live.engineLoad;
  s.cleared     = false;

  // Compter les DTC
  int cnt = 0;
  String tmp = state.dtcJson;
  int pos = 0;
  while ((pos = tmp.indexOf('"', pos)) >= 0) {
    pos++;
    int end = tmp.indexOf('"', pos);
    if (end > pos) { cnt++; pos = end + 1; }
  }
  s.dtcCount = cnt / 2; // chaque code = 2 guillemets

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
    out += "\"rpm\":"        + String(s->rpm)        + ",";
    out += "\"speed\":"      + String(s->speed)      + ",";
    out += "\"temp\":"       + String(s->temp)       + ",";
    out += "\"volt\":"       + String(s->battVolt,2) + ",";
    out += "\"load\":"       + String(s->engineLoad) + ",";
    out += "\"dtc_count\":"  + String(s->dtcCount)   + ",";
    out += "\"dtc\":"        + s->dtcJson            + ",";
    out += "\"cleared\":"    + String(s->cleared?"true":"false");
    out += "}";
  }
  out += "]";
  return out;
}
