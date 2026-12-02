#pragma once
#include "config.h"

#if ENABLE_BACKEND_PUSH   // sinon : rien n'est compilé (voir config.h)

#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <vector>
#include "async_poster.h"

struct BackendCommand {
  String action;    // CLEAR_DTC, RESCAN_DTC, REBOOT, SET_VEHICLE, SET_CONN_MODE
  String payload;   // JSON (SET_VEHICLE), vide sinon
};

// ═══════════════════════════════════════════════════════════════
//  backend_push.h — Envoi direct ESP32 → backend Node (obd-backend)
//
//  POST <BACKEND_URL>/api/obd/ingest (en-tête x-device-secret)
//  La réponse contient les commandes en attente de l'application web :
//  CLEAR_DTC, RESCAN_DTC, REBOOT. Plus besoin du pont PC esp32_bridge.js.
//
//  L'envoi se fait dans sa propre tâche (cœur 0) : un backend lent ou endormi
//  (Render gratuit) ne bloque ni la lecture OBD ni les envois vers Warsha.
//  Les commandes reçues sont exécutées par la boucle principale (takeCommands).
// ═══════════════════════════════════════════════════════════════

class BackendPush : public AsyncPoster {
public:
  BackendPush() : AsyncPoster("backend_push") {}

  bool enabled() const;

  // Faut-il envoyer maintenant ? force = envoi immédiat (ex : nouveaux défauts).
  // Après un échec, attend de plus en plus longtemps (5 s → 60 s).
  bool due(bool force, unsigned long intervalMs);

  // Dépose l'état JSON à envoyer (remplace un envoi pas encore parti)
  void submitState(const String& stateJson);

  // Commandes renvoyées par le backend depuis le dernier appel
  bool takeCommands(std::vector<BackendCommand>& out);

protected:
  void send(const String& body) override;
  void closeConnection() override;

private:
  WiFiClientSecure _tls;
  WiFiClient       _plain;
  HTTPClient       _http;
  bool             _tlsReady = false;
  unsigned long    _last = 0;               // boucle principale
  volatile unsigned long _retryAt = 0;      // écrit par la tâche réseau
  int              _failures = 0;           // tâche réseau
  std::vector<BackendCommand> _commands;    // protégé par lock()
};

#endif  // ENABLE_BACKEND_PUSH
