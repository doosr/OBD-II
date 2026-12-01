#pragma once
#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <vector>

struct BackendCommand {
  String action;    // CLEAR_DTC, RESCAN_DTC, REBOOT, SET_VEHICLE
  String payload;   // JSON (SET_VEHICLE), vide sinon
};

// ═══════════════════════════════════════════════════════════════
//  backend_push.h — Envoi direct ESP32 → backend Node (obd-backend)
//
//  POST <BACKEND_URL>/api/obd/ingest (en-tête x-device-secret)
//  La réponse contient les commandes en attente de l'application web :
//  CLEAR_DTC, RESCAN_DTC, REBOOT. Plus besoin du pont PC esp32_bridge.js.
// ═══════════════════════════════════════════════════════════════

class BackendPush {
public:
  bool enabled() const;

  // Faut-il envoyer maintenant ? force = envoi immédiat (ex : nouveaux défauts).
  // Après un échec, attend de plus en plus longtemps (5 s → 60 s) pour ne pas bloquer la boucle.
  bool due(bool force, unsigned long intervalMs);

  // Envoie l'état JSON ; remplit `commands` avec les actions renvoyées par le backend.
  bool push(const String& stateJson, std::vector<BackendCommand>& commands);

  // Ferme la connexion HTTPS gardée ouverte (~40 Ko de RAM), ex. avant de démarrer le Bluetooth
  void release();

private:
  WiFiClientSecure _tls;
  WiFiClient       _plain;
  HTTPClient       _http;
  unsigned long    _last = 0;
  unsigned long    _retryAt = 0;
  int              _failures = 0;
  bool             _tlsReady = false;
};
