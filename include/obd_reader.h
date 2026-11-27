#pragma once
#include <Arduino.h>
#include "obd_data.h"
#include "elm327.h"

// ═══════════════════════════════════════════════════════════════
//  obd_reader.h — Lecture des PIDs OBD-II via ELM327
// ═══════════════════════════════════════════════════════════════

class OBDReader {
public:
  explicit OBDReader(ELM327& elm);

  void readLiveData(LiveData& out);
  void readDTC(String& dtcJsonOut);
  void readVIN(String& vinOut);
  void readFreezeFrame(FreezeFrame& out);
  void readSystemStatus(SystemStatus& out, const String& dtcJson);

private:
  ELM327& _elm;

  // helpers
  void _readRpm(LiveData& d);
  void _readSpeed(LiveData& d);
  void _readCoolant(LiveData& d);
  void _readLoad(LiveData& d);
  void _readThrottle(LiveData& d);
  void _readMap(LiveData& d);
  void _readTiming(LiveData& d);
  void _readStft(LiveData& d);
  void _readLtft(LiveData& d);
  void _readO2(LiveData& d);
  void _readBattery(LiveData& d);
  void _readMaf(LiveData& d);
  void _readFuelLevel(LiveData& d);
  void _readAmbientTemp(LiveData& d);
  void _readOilTemp(LiveData& d);
  void _readFuelRailPres(LiveData& d);
};
