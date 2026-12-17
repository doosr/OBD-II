#pragma once
#include <Arduino.h>
#include <HardwareSerial.h>
#include <BluetoothSerial.h>
#include <vector>
#include "config.h"
#include "obd_parse.h"

// ═══════════════════════════════════════════════════════════════
//  elm327.h — Driver Hybride Bluetooth (Dongle) & UART (SparkFun)
// ═══════════════════════════════════════════════════════════════

enum ObdConnType {
  OBD_CONN_UART = 0,
  OBD_CONN_BT   = 1
};

struct ElmStatus {
  bool        ready      = false;
  ObdConnType connType   = (OBD_ACTIVE_MODE == OBD_MODE_UART) ? OBD_CONN_UART : OBD_CONN_BT;
  int         baud       = 0;
  String      protocol   = "—";
  String      elmVersion = "—";
  float       voltage    = 0.0f;
  String      deviceInfo = "—";
  int         protoNum   = 0;               // ATDPN : 1…9 (A = auto)
  String      hint;                         // explication si la voiture ne répond pas (ex. K-Line occupée)
  obd::Bus    bus        = obd::Bus::UNKNOWN;
};

class ELM327 {
public:
  ELM327(HardwareSerial& serial);

  // Initialisation : OBD_MODE_UART (câble), OBD_MODE_BT, OBD_MODE_AUTO (BT puis câble)
  bool begin(int mode = OBD_ACTIVE_MODE);

  // Coupe la liaison actuelle (avant un changement de mode)
  void disconnect();

  int mode() const { return _mode; }
  void setMode(int mode) { _mode = mode; _autoBtTried = false; }   // mode utilisé par retryConnection()
  const String& lastBtError() const { return _btError; }
  static const char* modeKey(int mode);    // "uart" | "bt" | "auto"
  static int modeFromKey(const String& k); // -1 si inconnu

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

  // Lire un PID (retourne la réponse brute, en-têtes OFF)
  String readPID(const String& pid, int timeout_ms = 700);

  // Extraire n octets de données d'une réponse "<mode+0x40> <pid> [skip…] A B C…" (en-têtes OFF).
  // Ex : mode 01 PID 0C → cherche "41 0C" ; mode 02 → skip=1 pour sauter le n° de trame.
  bool pidBytes(const String& raw, uint8_t respMode, uint8_t pid, uint8_t* out, int n, int skip = 0);

  // Envoyer une requête avec en-têtes ON et découper la réponse par calculateur
  std::vector<obd::EcuMessage> query(const String& cmd, int timeout_ms = 1500);

  // Réponse brute du dernier query() (lignes séparées par '\n') : détail d'une lecture
  const String& lastRaw() const { return _lastRaw; }

  // Activer / désactiver l'affichage des en-têtes (ATH1 / ATH0), sans commande inutile
  void setHeaders(bool on);

  obd::Bus bus() const { return _status.bus; }
  bool isCan() const { return _status.bus == obd::Bus::CAN11 || _status.bus == obd::Bus::CAN29; }

  const ElmStatus& status() const { return _status; }
  ObdConnType getConnType() const { return _status.connType; }
  String getConnTypeName() const { return (_status.connType == OBD_CONN_BT) ? "Bluetooth" : "UART"; }

private:
  HardwareSerial& _uart;
  BluetoothSerial _bt;
  Stream*         _stream = nullptr;
  ElmStatus       _status;
  bool            _btStarted = false;
  bool            _headersOn = false;
  int             _mode = OBD_ACTIVE_MODE;
  bool            _autoBtTried = false;   // mode auto : Bluetooth essayé une seule fois
  String          _btError;

  bool _tryBaud(int baud);
  bool _tryProtocol(const char* proto, const char* name);
  String _lastProtoResponse;   // dernière réponse au 0100 (diagnostic)
  String _lastRaw;             // réponse brute du dernier query()
  void _flush();
  void _configChip();
  void _releaseBus();
  void _detectProtocolNumber();
  void _stopBluetooth();
};
