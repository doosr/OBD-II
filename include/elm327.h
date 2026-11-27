#pragma once
#include <Arduino.h>
#include <HardwareSerial.h>
#include <BluetoothSerial.h>
#include "config.h"

// ═══════════════════════════════════════════════════════════════
//  elm327.h — Driver Hybride Bluetooth (Dongle) & UART (SparkFun)
// ═══════════════════════════════════════════════════════════════

enum ObdConnType {
  OBD_CONN_UART = 0,
  OBD_CONN_BT   = 1
};

struct ElmStatus {
  bool        ready      = false;
  ObdConnType connType   = (OBD_ACTIVE_MODE == OBD_MODE_BT) ? OBD_CONN_BT : OBD_CONN_UART;
  int         baud       = 0;
  String      protocol   = "—";
  String      elmVersion = "—";
  float       voltage    = 0.0f;
  String      deviceInfo = "—";
};

class ELM327 {
public:
  ELM327(HardwareSerial& serial);

  // Initialisation (Bluetooth ou UART selon configuration)
  bool begin(int mode = OBD_ACTIVE_MODE);

  // Initialisation Bluetooth direct via MAC address
  bool beginBluetooth(const uint8_t mac[6] = ELM_MAC, const char* pin = BT_PIN);

  // Initialisation UART
  bool beginUART();

  // Tentative de reconnexion automatique
  bool retryConnection();

  // Recherche des protocoles OBD
  bool tryConnectProtocol();

  // Mesurer la tension batterie du véhicule via ATRV
  float readVoltage();

  // Envoyer une commande AT ou OBD et lire la réponse
  String send(const String& cmd, int timeout_ms = 1500);

  // Parser un octet de données depuis la réponse "41 XX A B ..."
  int parseByte(const String& raw, int byteOffset);

  // Lire un PID (retourne la réponse brute)
  String readPID(const String& pid, int timeout_ms = 700);

  const ElmStatus& status() const { return _status; }
  ObdConnType getConnType() const { return _status.connType; }
  String getConnTypeName() const { return (_status.connType == OBD_CONN_BT) ? "Bluetooth" : "UART"; }

private:
  HardwareSerial& _uart;
  BluetoothSerial _bt;
  Stream*         _stream = nullptr;
  ElmStatus       _status;
  bool            _btStarted = false;

  bool _tryBaud(int baud);
  bool _tryProtocol(const char* proto, const char* name);
  void _flush();
  void _configChip();
  void _releaseBus();
};
