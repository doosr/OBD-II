#pragma once
#include <Arduino.h>
#include "obd_data.h"
#include "elm327.h"

// ═══════════════════════════════════════════════════════════════
//  obd_reader.h — Données live, moniteurs, freeze frame, VIN
//  (la lecture des codes défaut est dans dtc_scanner.h)
// ═══════════════════════════════════════════════════════════════

class OBDReader {
public:
  explicit OBDReader(ELM327& elm);

  // Interroge les PID supportés (0100 / 0120 / 0140) : les PID absents ne sont plus demandés
  void detectSupportedPids();
  bool isSupported(uint8_t pid) const;

  void readLiveData(LiveData& out);
  void readVIN(String& vinOut);
  void readFreezeFrame(FreezeFrame& out);

  // Moniteurs de préparation + voyant moteur (mode 01 PID 01).
  // Renvoie false si le PID n'est pas supporté (l'appelant garde l'estimation par DTC).
  bool readReadiness(SystemStatus& out, bool& milOn, int& dtcCount);

  // Estimation des moniteurs à partir des codes (secours si PID 01 indisponible)
  void readSystemStatus(SystemStatus& out, const String& dtcJson);

private:
  ELM327& _elm;
  uint8_t _supported[13] = {0};   // bitmap PID 0x01…0x60 (+ marge)
  bool    _pidsKnown = false;

  bool _pid(uint8_t pid, uint8_t* out, int n, int timeout_ms = 700);
};
