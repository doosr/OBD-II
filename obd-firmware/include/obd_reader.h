#pragma once
#include <Arduino.h>
#include <vector>
#include "obd_data.h"
#include "elm327.h"

// ═══════════════════════════════════════════════════════════════
//  obd_reader.h — Données live, moniteurs, freeze frame, VIN
//  (la lecture des codes défaut est dans dtc_scanner.h)
//
//  Chaque valeur repasse à NAN juste avant sa lecture et y reste si la
//  voiture ne répond pas : une lecture ratée n'envoie jamais 0 ni une
//  ancienne valeur.
// ═══════════════════════════════════════════════════════════════

class OBDReader {
public:
  explicit OBDReader(ELM327& elm);

  // Interroge les PID supportés (0100 / 0120 … 01A0) : les PID absents ne sont plus demandés.
  // À appeler après chaque connexion (remet aussi à zéro ce qui a été appris sur la voiture).
  void detectSupportedPids();
  bool isSupported(uint8_t pid) const;

  // Groupe rapide (chaque seconde) : régime, vitesse, papillon, charge, débit d'air.
  // CAN : une seule requête 010C0D110410 quand la voiture la comprend.
  void readFast(LiveData& d);

  // Groupe lent (toutes les 10 s) : température, batterie (ATRV), MAP, avance, correcteurs,
  // sonde O2, carburant, huile, air extérieur, rampe, compteur. Lu par petites tranches après
  // chaque lecture rapide : startSlowSweep() lance un tour, readSlowNext() lit l'élément suivant.
  void startSlowSweep() { _slowNext = 0; }
  bool slowSweepPending() const;
  void readSlowNext(LiveData& d);

  // Rapport engagé (01 A4, voitures récentes) : gearA4 brut, 0 = non lu / non annoncé
  void readGear(LiveData& d);

  // Régime seul (010C), pour attendre le démarrage du moteur. NAN si la voiture ne répond pas.
  float readRpm();

  // Compteur kilométrique (01 A6, en km). Norme récente : surtout les voitures de 2019 et
  // après. NAN si la voiture ne l'annonce pas ou ne répond pas (jamais une estimation).
  float readOdometer();

  // VIN (mode 09 02, tous les calculateurs, puis UDS 22 F190 / KWP 1A 90 en secours).
  // Faux = non lu (vinOut vide).
  bool readVIN(String& vinOut);

  // Mode 06 : autotests des moniteurs (sondes O2, catalyseur, EGR, ratés par cylindre…).
  // CAN uniquement (ailleurs le format est propre au constructeur). Faux = rien lu.
  bool readMode06(std::vector<Mode06Test>& out);
  void readFreezeFrame(FreezeFrame& out);

  // Moniteurs de préparation + voyant moteur (mode 01 PID 01).
  // Renvoie false si le PID n'est pas supporté (l'appelant garde l'estimation par DTC).
  bool readReadiness(SystemStatus& out, bool& milOn, int& dtcCount);

  // Estimation des moniteurs à partir des codes (secours si PID 01 indisponible)
  void readSystemStatus(SystemStatus& out, const std::vector<String>& codes);

  // Tous les PID annoncés par la voiture (page « Tous les PID » du site), hors groupes rapide
  // et lent déjà lus : listAllPids() prépare la liste après detectSupportedPids(), readAllNext()
  // lit le suivant de la boucle (réponse brute, décodée par le backend). false : rien à lire.
  void listAllPids(std::vector<RawPid>& out);
  bool readAllNext(std::vector<RawPid>& list);
  // PID annoncés, en hexadécimal (24 octets : PID 01 à C0, bit fort = plus petit PID), vide si inconnus
  String supportedHex() const;

private:
  enum MultiPid : int8_t { MULTI_UNKNOWN = -1, MULTI_OFF = 0, MULTI_ON = 1 };

  ELM327& _elm;
  static constexpr uint8_t kPidMax = 0xC0;   // dernier PID suivi (pages 00 à A0 : A6 = compteur)
  uint8_t _supported[kPidMax / 8 + 1] = {0}; // bitmap PID 0x01…kPidMax
  bool    _pidsKnown = false;
  uint8_t _misses[kPidMax + 1] = {0};        // échecs consécutifs par PID (liste des PID supportés inconnue)
  bool    _rpmOk = false;         // moteur tournant (régime > 0) au dernier cycle rapide
  int8_t  _multi = MULTI_UNKNOWN; // requête groupée du groupe rapide (CAN)
  uint8_t _slowNext = 0xFF;       // prochain élément du groupe lent (fin de tour = aucun)
  size_t  _allNext = 0;           // prochain PID de la boucle « tous les PID »

  bool _pid(uint8_t pid, uint8_t* out, int n, int timeout_ms = 700);
  bool _wanted(uint8_t pid) const;
  void _noteMiss(uint8_t pid);
  int  _readFastSingle(LiveData& d);
  int  _readFastMulti(LiveData& d);
  bool _readSlowItem(uint8_t item, LiveData& d);
  void _vinCandidates(const char* cmd, uint8_t svc, uint8_t id, uint8_t skip, int timeout,
                      std::vector<String>& found);
};
