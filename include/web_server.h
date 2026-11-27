#pragma once
#include <Arduino.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include "obd_data.h"
#include "history.h"
#include "cloud_push.h"

// ═══════════════════════════════════════════════════════════════
//  web_server.h — Serveur HTTP ESP32
//  Routes : /, /setup, /data, /history, /set_vehicle,
//           /cleardtc, /clear_history, /mfr_codes, /reboot,
//           /delete_diag, /supabase_history
// ═══════════════════════════════════════════════════════════════

class OBDWebServer {
public:
  OBDWebServer(OBDState& state, DiagHistory& history, CloudPush& cloud);

  void begin();
  void handle();
  void broadcastState(const OBDState& state);
  void handleWs();

private:
  WebServer         _server;
  WebSocketsServer  _ws;
  OBDState&         _state;
  DiagHistory&      _history;
  CloudPush&        _cloud;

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
  void _handleDeleteDiag();
  void _handleSupabaseHistory();

  String _buildJson();
  String _buildDtcArray();
  String _buildDtcArrayFrom(const String& dtcJson, const String& make);
  String _buildTimestamp();
  void   _sendCorsHeaders();
};
