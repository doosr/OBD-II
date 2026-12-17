#pragma once
#include <stdint.h>
#include <math.h>
#include "obd_data.h"

// ═══════════════════════════════════════════════════════════════
//  brake.h — Freinages du trajet
//
//  Deux sources, lues à chaque cycle moteur tournant (environ 1 s) :
//   - la vitesse (010D) : ralentissement en m/s² entre deux lectures, sur toutes les voitures ;
//   - le contacteur de frein (lecture constructeur « bsig »), quand la voiture le donne.
//  Le contacteur dit qu'on freine et combien de temps ; le ralentissement dit avec quelle force,
//  et rattrape un appui court passé entre deux lectures du contacteur.
//  Page locale, backend et port série seulement, jamais Warsha.
// ═══════════════════════════════════════════════════════════════

class BrakeTracker {
public:
  void reset();   // démarrage du moteur

  // Après chaque lecture rapide : vitesse lue à speedMs (millis), contacteur dans l.brakeOn.
  // Met à jour l.decel, l.brakeCount, l.brakeHard, l.brakeMax et l.brakeMs.
  void update(LiveData& l, uint32_t speedMs);

private:
  float    _spd      = NAN;     // vitesse de la lecture précédente
  uint32_t _ms       = 0;       // heure de la lecture précédente
  bool     _active   = false;   // freinage en cours
  bool     _hard     = false;   // déjà compté comme brusque
  uint32_t _startMs  = 0;
  float    _startSpd = NAN;
  bool     _byPedal  = false;   // freinage vu par le contacteur
};
