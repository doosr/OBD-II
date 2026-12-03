#pragma once
#include <Arduino.h>
#include "obd_data.h"
#include "dtc_lookup.h"
#include "vehicle_dtc.h"

// ═══════════════════════════════════════════════════════════════
//  history.h — Historique des sessions de diagnostic OBD
//  Stockage en RAM (circulaire, 20 sessions max)
// ═══════════════════════════════════════════════════════════════

#define HISTORY_MAX 20

struct DiagSession {
  String   timestamp;      // ex: "2024-11-14 10:30:00"
  String   make;
  String   model;
  String   year;
  String   engine;
  String   protocol;
  int      baud;
  String   dtcJson;        // codes bruts : ["P0171","P0128"]
  int      dtcCount;
  float    rpm;            // NAN = non lu (null en JSON)
  float    speed;
  float    temp;
  float    battVolt;
  float    engineLoad;
  bool     cleared;        // true si codes effacés après ce diag
};

class DiagHistory {
public:
  DiagHistory();

  // Enregistrer une session
  void record(const OBDState& state, const String& ts);

  // Marquer la dernière session comme "codes effacés"
  void markCleared();

  // Supprimer tout l'historique
  void clearAll();

  // Nombre de sessions enregistrées
  int  count() const;

  // Obtenir la session à l'index (0 = plus récente)
  const DiagSession* get(int index) const;

  // Exporter tout l'historique en JSON
  String toJson() const;

  // ["P0171","P0128"]
  static String codesJson(const std::vector<String>& codes);

private:
  DiagSession _sessions[HISTORY_MAX];
  int         _count = 0;
  int         _head  = 0;   // index circulaire
};
