#pragma once
#include <Arduino.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <functional>
#include "obd_data.h"
#include "history.h"

// ═══════════════════════════════════════════════════════════════
//  web_server.h — Serveur HTTP ESP32
//  Routes : /, /setup, /data, /history, /history_data, /mfr_codes,
//           /set_vehicle*, /cleardtc*, /clear_history*, /reboot*, /set_mode*, /set_brake*
//  * = mot de passe atelier (WEB_ADMIN_USER / WEB_ADMIN_PASSWORD, secrets.h)
// ═══════════════════════════════════════════════════════════════

class OBDWebServer {
public:
  OBDWebServer(OBDState& state, DiagHistory& history);

  void begin();
  void handle();
  void broadcastState(const OBDState& state);
  void handleWs();

  // JSON complet de l'état (servi sur /data, poussé vers le backend)
  String stateJson() { return _buildJson(); }

  // Effacement réel des DTC (mode 04) fourni par main.cpp : renvoie true si le calculateur accepte
  void setClearHandler(std::function<bool(String&)> fn) { _clearHandler = fn; }

  // Changement de mode de connexion (0 câble, 1 Bluetooth, 2 auto) fourni par main.cpp
  void setModeHandler(std::function<void(int)> fn) { _modeHandler = fn; }

  // Réglage du contacteur de frein (« bsig ») fourni par main.cpp : false si format invalide
  void setBrakeHandler(std::function<bool(const String&)> fn) { _brakeHandler = fn; }

private:
  WebServer         _server;
  WebSocketsServer  _ws;
  OBDState&         _state;
  DiagHistory&      _history;
  std::function<bool(String&)> _clearHandler;
  std::function<void(int)>     _modeHandler;
  std::function<bool(const String&)> _brakeHandler;

  void _handleRoot();
  void _handleSetupPage();
  void _handleHistoryPage();
  void _handleData();
  void _handleHistoryData();
  void _handleMfrCodes();
  void _handleSetVehicle();
  void _handleClearDTC();
  void _handleClearHistory();
  void _handleReboot();
  void _handleSetMode();
  void _handleSetBrake();
  bool _requireAdmin();

  String _buildJson();
  String _buildDtcArray();
  String _buildDtcArrayFrom(const String& dtcJson, const String& make);
  String _buildTimestamp();
  void   _sendCorsHeaders();
};
