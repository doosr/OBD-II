#pragma once
#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "async_poster.h"
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  cloud_push.h — Envoi vers Warsha (Supabase rpc/push_obd_data)
//
//  POST {SUPABASE_URL}/rest/v1/rpc/push_obd_data
//  { "p_secret": DEVICE_SECRET, "p_data": { rpm, speed, tps, … } }
//
//  Le boîtier envoie les valeurs brutes, Warsha fait toute l'analyse.
//  Valeur non lue = null (jamais 0, jamais une ancienne valeur),
//  "dtc" toujours un tableau. Aucune autre table Supabase n'est lue ni écrite.
// ═══════════════════════════════════════════════════════════════

class CloudPush : public AsyncPoster {
public:
  CloudPush() : AsyncPoster("warsha_push") {}

  // Construit le corps JSON (boucle principale). obdReady = la voiture répond.
  static String buildBody(const OBDState& s, bool obdReady);

protected:
  void send(const String& body) override;
  void closeConnection() override;

private:
  WiFiClientSecure _tls;
  HTTPClient       _http;
  bool             _tlsReady = false;
  int              _lastCode = 0;          // pour ne pas répéter le même message d'erreur
  unsigned long    _lastErrLogAt = 0;
};
