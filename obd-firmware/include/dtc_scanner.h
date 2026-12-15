#pragma once
#include <Arduino.h>
#include <vector>
#include "elm327.h"
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  dtc_scanner.h — Lecture / effacement des codes défaut, tous protocoles
//
//  1. OBD-II standard (toutes voitures OBD/EOBD, CAN et K-Line) :
//       mode 03 = confirmés, mode 07 = en attente, mode 0A = permanents
//       → chaque calculateur qui répond est lu séparément (moteur, boîte…)
//  2. UDS ISO 14229 service 0x19 02 (voitures CAN uniquement) :
//       lit aussi les codes constructeur (P1xxx, B, C, U) des calculateurs
//       OBD (adresses 7E0…7E7 / 18 DA xx F1) quand ils le supportent.
// ═══════════════════════════════════════════════════════════════

class DtcScanner {
public:
  explicit DtcScanner(ELM327& elm);

  // Repère les calculateurs OBD qui répondent (à appeler après connexion au protocole)
  int discoverEcus();

  // Lecture complète. Renvoie false si aucun calculateur n'a répondu au mode 03
  // (communication perdue, contact coupé).
  bool scan(std::vector<DtcDetail>& out);

  // Effacement (mode 04) sur tous les calculateurs OBD. message = résultat lisible.
  bool clear(String& message);

  // Lecture des calculateurs du véhicule (table Ford : ECM, ABS, SRS, BCM, IPC…, CAN 11 bits) :
  // présence, défauts (UDS 19 02), référence (22 F113 / F111). Lecture seule, ~10 s.
  // Renvoie false avec error si la lecture est impossible ou si aucun module ne répond.
  bool scanModules(std::vector<ModuleResult>& out, String& error);

  // Effacement ciblé (UDS 14, CAN) : un code précis ou tous les codes d'un calculateur.
  // Résultat dans chaque cible (res, nrc). Beaucoup de calculateurs refusent un code seul (NRC 31).
  void clearTargets(std::vector<ClearTarget>& list);

  // Relit les modules touchés par un effacement (vérification)
  bool refreshModules(std::vector<ModuleResult>& mods, const std::vector<ClearTarget>& touched);

  // Lecture d'un identifiant constructeur (signal de marche arrière…), CAN seulement. req :
  // requête de lecture seule (services 01, 1A, 21, 22). data = octets après l'écho de la requête.
  // Renvoie 1 lu, 2 refusé (7F), 3 pas de réponse, 4 impossible (K-Line, adaptateur sans ATCRA).
  uint8_t readDid(uint32_t tx, const std::vector<uint8_t>& req, std::vector<uint8_t>& data);

  int  ecuCount() const { return (int)_ecus.size(); }
  void setUdsEnabled(bool on) { _udsEnabled = on; }

  // Codes uniques ["P0133","P0300"] (un code lu sur deux calculateurs n'apparaît qu'une fois)
  static std::vector<String> uniqueCodes(const std::vector<DtcDetail>& list);

private:
  ELM327&               _elm;
  std::vector<uint32_t> _ecus;
  bool                  _udsEnabled = true;
  bool                  _adapterSupportsFilter = true;

  void _readObdMode(const char* cmd, uint8_t respService, const char* status,
                    std::vector<DtcDetail>& out, bool& anyAnswer);
  void _readUds(std::vector<DtcDetail>& out);
  void _restoreFunctionalHeader();
  bool _target(uint32_t tx);              // en-tête + filtre de réception vers un calculateur
  bool _readModule(ModuleResult& r);      // défauts + référence d'un module (r.tx)

  static String _ecuHex(uint32_t ecu, obd::Bus bus);
  static String _ecuName(uint32_t ecu, obd::Bus bus);
  static void   _merge(std::vector<DtcDetail>& out, const DtcDetail& d);
};
