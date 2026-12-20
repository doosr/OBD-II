#pragma once
#include <Arduino.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <functional>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  web_server.h — Serveur HTTP ESP32 (valeurs en direct, rien n'est enregistré)
//  Routes : /, /setup, /data, /mfr_codes, /set_vehicle*, /cleardtc*, /reboot*
//  * = mot de passe atelier (WEB_ADMIN_USER / WEB_ADMIN_PASSWORD, secrets.h)
// ═══════════════════════════════════════════════════════════════

class OBDWebServer {
public:
  explicit OBDWebServer(OBDState& state);

  void begin();
  void handle();
  void broadcastState(const OBDState& state);
  void handleWs();

  // JSON complet de l'état (servi sur /data, poussé vers le backend)
  String stateJson() { return _buildJson(); }

  // Effacement réel des DTC (mode 04) fourni par main.cpp : renvoie true si le calculateur accepte
  void setClearHandler(std::function<bool(String&)> fn) { _clearHandler = fn; }

private:
  WebServer         _server;
  WebSocketsServer  _ws;
  OBDState&         _state;
  std::function<bool(String&)> _clearHandler;

  void _handleRoot();
  void _handleSetupPage();
  void _handleData();
  void _handleMfrCodes();
  void _handleSetVehicle();
  void _handleClearDTC();
  void _handleReboot();
  bool _requireAdmin();

  String _buildJson();
  String _buildDtcArray();
  String _buildTimestamp();
  void   _sendCorsHeaders();
};
