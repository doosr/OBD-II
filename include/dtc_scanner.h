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

  static String _ecuHex(uint32_t ecu, obd::Bus bus);
  static String _ecuName(uint32_t ecu, obd::Bus bus);
  static void   _merge(std::vector<DtcDetail>& out, const DtcDetail& d);
};
