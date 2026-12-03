#pragma once
#include <stdint.h>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  eco_drive.h — Éco-conduite : conseil de passage de rapport
//
//  Calculé chaque seconde moteur tournant, d'après le régime, la charge moteur,
//  le papillon (essence), la vitesse et le carburant. Affiché sur la page locale,
//  dans l'application et sur le port série. Jamais envoyé à Warsha.
// ═══════════════════════════════════════════════════════════════

enum class ShiftAdvice : uint8_t {
  NONE = 0,   // pas de conseil (arrêt, valeurs non lues)
  OK,         // régime économique
  UP,         // boîte manuelle : passer la vitesse supérieure
  DOWN,       // boîte manuelle : rétrograder (moteur qui peine)
  SOFTER      // boîte automatique : accélérer plus doucement (la boîte garde un rapport court)
};

class EcoDrive {
public:
  void resetTrip();   // démarrage du moteur
  void resetCar();    // nouvelle connexion (peut-être une autre voiture)

  // Dernière lecture rapide → conseil affiché (stable 2 s avant de changer).
  // automatic : la boîte choisit le rapport, le conseil porte sur l'accélérateur.
  ShiftAdvice update(const LiveData& l, bool diesel, bool automatic);

  static const char* key(ShiftAdvice a);     // "up" | "down" | "softer" | "ok" | ""
  static const char* label(ShiftAdvice a, bool automatic);   // texte affiché

  // Rapport le plus bas conseillé à cette vitesse pour une boîte à `gears` rapports
  // (ECO_GEAR_SPEEDS_4…7 ; 0 = non renseigné → ECO_GEARS_DEFAULT) ; 0 = à l'arrêt
  static uint8_t gearForSpeed(float speedKmh, uint8_t gears);
  static uint8_t gearsOrDefault(uint8_t gears);   // 4 à 7

private:
  ShiftAdvice _evaluate(const LiveData& l, bool diesel, bool automatic);

  ShiftAdvice _candidate = ShiftAdvice::NONE;
  ShiftAdvice _shown     = ShiftAdvice::NONE;
  uint8_t     _same      = 0;
  // Régime / vitesse (tr/min par km/h) : propre au rapport engagé. Le plus petit vu en
  // croisière rapide est le rapport le plus long : pas de conseil "monter" sur celui-ci.
  float       _topK      = NAN;
  float       _lastK     = NAN;
  uint8_t     _stableK   = 0;
};
