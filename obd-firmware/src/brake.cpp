#include "brake.h"
#include "config.h"
#include <Arduino.h>

// ═══════════════════════════════════════════════════════════════
//  brake.cpp — Freinages du trajet (contacteur + ralentissement)
// ═══════════════════════════════════════════════════════════════

void BrakeTracker::reset() {
  _spd = NAN;
  _ms = 0;
  _active = false;
  _hard = false;
}

void BrakeTracker::update(LiveData& l, uint32_t speedMs) {
  // Ralentissement (m/s², > 0 = ralentit) entre deux lectures de vitesse rapprochées.
  // Vitesse au km/h près, lue chaque seconde : ±0,3 m/s² environ.
  const float before = _spd;
  const uint32_t prevMs = _ms;
  const uint32_t dt = speedMs - prevMs;
  float a = NAN;
  if (!isnan(l.speed) && !isnan(before) && dt >= 300 && dt <= BRAKE_MAX_GAP_MS) {
    a = (before - l.speed) / 3.6f / (dt / 1000.0f);
  }
  _spd = l.speed;
  _ms = speedMs;
  l.decel = a;

  const bool known = l.brakeOn >= 0;   // contacteur lu et décodé
  const bool pedal = l.brakeOn == 1;
  const bool hard  = !isnan(a) && a >= BRAKE_HARSH;

  if (!_active) {
    // Début : pédale appuyée en roulant. Sans contacteur : ralentissement plus fort que le frein
    // moteur, pied levé (charge basse : injection coupée). Contacteur lu mais appui court passé
    // entre deux lectures : seulement si le ralentissement est brusque (impossible sans freiner).
    const bool moving  = (!isnan(before) && before >= BRAKE_MIN_SPEED) || (!isnan(l.speed) && l.speed >= BRAKE_MIN_SPEED);
    const bool footOff = isnan(l.engineLoad) || l.engineLoad < BRAKE_LOAD_OFF;
    const bool slowing = !isnan(a) && a >= BRAKE_DECEL && footOff;
    if (!moving || !(pedal || hard || (!known && slowing))) return;
    _active = true;
    _hard = false;
    _byPedal = pedal;
    // Le ralentissement a eu lieu depuis la lecture précédente : début à celle-ci. Pédale vue
    // appuyée sans ralentissement net : l'appui vient de commencer.
    _startMs = (isnan(before) || (pedal && !(a >= BRAKE_DECEL))) ? speedMs : prevMs;
    _startSpd = (_startMs == speedMs) ? l.speed : before;
    l.brakeMax = NAN;
    if (l.brakeCount < 65535) l.brakeCount++;
  }
  _byPedal = _byPedal || pedal;
  if (!isnan(a) && (isnan(l.brakeMax) || a > l.brakeMax)) l.brakeMax = a;
  if (hard && !_hard) {   // un freinage brusque n'est compté qu'une fois
    _hard = true;
    if (l.brakeHard < 65535) l.brakeHard++;
  }

  // Fin : pédale relâchée (contacteur lu), sinon ralentissement retombé sous BRAKE_DECEL_END ;
  // voiture arrêtée dans tous les cas (pied gardé sur le frein au feu : ce n'est plus un freinage)
  const bool stopped = !isnan(l.speed) && l.speed < 1;
  const bool still = !stopped && (known ? pedal : (!isnan(a) && a >= BRAKE_DECEL_END));
  if (still) return;
  _active = false;
  l.brakeMs = speedMs - _startMs;
  Serial.printf("[FREIN] Freinage %u%s : %s → %s km/h en %.1f s, ralentissement max %s m/s² (%s)\n",
                (unsigned)l.brakeCount, _hard ? " BRUSQUE" : "", jsonNum(_startSpd).c_str(), jsonNum(l.speed).c_str(),
                l.brakeMs / 1000.0f, jsonNum(l.brakeMax, 1).c_str(), _byPedal ? "contacteur" : "vitesse seule");
}
