#pragma once
#include <Arduino.h>
#include <HardwareSerial.h>
#include <vector>
#include "config.h"
#include "obd_parse.h"

// ═══════════════════════════════════════════════════════════════
//  elm327.h — Driver ELM327 / STN1110 par câble (carte SparkFun OBD-II UART)
// ═══════════════════════════════════════════════════════════════

// Message entendu sur le bus CAN pendant une écoute (ELM327::monitor)
typedef void (*CanFrameFn)(uint16_t id, const uint8_t* data, uint8_t len, void* ctx);

struct ElmStatus {
  bool        ready      = false;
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

  // Initialisation par câble : vitesse UART, puce, protocole de la voiture
  bool begin() { return beginUART(); }
  bool beginUART();

  // Coupe la liaison actuelle
  void disconnect();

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

  // ─── Écoute du bus CAN 11 bits (moniteur ATMA), sans rien envoyer dans la voiture ───
  // monitorBegin : en-têtes affichés, sans mise en forme ISO-TP (ATCAF0) ; compact = sans espaces aussi
  // (un tiers de caractères en moins, pour les longues écoutes ; inutile pour un seul message).
  // false = bus autre que CAN 11 bits ou adaptateur sans ces commandes (rien à rétablir dans ce cas).
  bool monitorBegin(bool compact = true);
  // Écoute les identifiants qui passent le filtre cra (« 12X » = 120 à 12F, « 0C9 ») pendant windowMs,
  // ou jusqu'à maxFrames messages (0 = sans limite). onFrame pour chaque message. Renvoie le nombre de
  // messages, -1 si l'adaptateur refuse le filtre ou l'écoute ; full = l'adaptateur a débordé
  // (BUFFER FULL : plus de messages que la liaison série n'en transmet).
  int  monitor(const char* cra, uint16_t windowMs, uint16_t maxFrames, CanFrameFn onFrame, void* ctx, bool& full);
  // monitorEnd : filtre de réception, mise en forme, espaces et en-têtes rétablis pour les lectures OBD
  void monitorEnd();

  obd::Bus bus() const { return _status.bus; }
  bool isCan() const { return _status.bus == obd::Bus::CAN11 || _status.bus == obd::Bus::CAN29; }

  const ElmStatus& status() const { return _status; }
  String getConnTypeName() const { return "UART"; }

private:
  HardwareSerial& _uart;
  Stream*         _stream = nullptr;
  ElmStatus       _status;
  bool            _headersOn = false;
  bool            _monitorCompact = false;   // ATS0 envoyé par monitorBegin : ATS1 à rétablir
  int             _preferredProto = -1;   // dernier protocole qui a répondu (RAM, perdu au redémarrage)

  bool _tryBaud(int baud);
  bool _tryProtocol(const char* proto, const char* name);
  String _lastProtoResponse;   // dernière réponse au 0100 (diagnostic)
  String _lastRaw;             // réponse brute du dernier query()
  void _flush();
  void _configChip();
  void _releaseBus();
  void _detectProtocolNumber();
};
