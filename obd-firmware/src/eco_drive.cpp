#include "eco_drive.h"
#include "config.h"
#include <math.h>

// ═══════════════════════════════════════════════════════════════
//  eco_drive.cpp — Conseil de passage de rapport (éco-conduite)
// ═══════════════════════════════════════════════════════════════

void EcoDrive::resetTrip() {
  _candidate = _shown = ShiftAdvice::NONE;
  _same = 0;
  _lastK = NAN;
  _stableK = 0;
}

void EcoDrive::resetCar() {
  resetTrip();
  _topK = NAN;
}

const char* EcoDrive::key(ShiftAdvice a) {
  switch (a) {
    case ShiftAdvice::UP:     return "up";
    case ShiftAdvice::DOWN:   return "down";
    case ShiftAdvice::SOFTER: return "softer";
    case ShiftAdvice::OK:     return "ok";
    default:                  return "";
  }
}

const char* EcoDrive::label(ShiftAdvice a, bool automatic) {
  switch (a) {
    case ShiftAdvice::UP:     return "▲ Passez la vitesse supérieure";
    case ShiftAdvice::DOWN:   return "▼ Rétrogradez";
    case ShiftAdvice::SOFTER: return "Accélérez plus doucement";
    case ShiftAdvice::OK:     return automatic ? "✓ Conduite économique" : "✓ Régime économique";
    default:                  return "—";
  }
}

uint8_t EcoDrive::gearsOrDefault(uint8_t gears) {
  if (gears < 4) return ECO_GEARS_DEFAULT;   // 0 = non renseigné
  return gears > 7 ? 7 : gears;
}

// Éco-conduite : le rapport le plus haut possible. À 50 km/h, « 4e ou plus » (5 ou 6 rapports).
uint8_t EcoDrive::gearForSpeed(float speedKmh, uint8_t gears) {
  static const uint8_t k4[] = ECO_GEAR_SPEEDS_4, k5[] = ECO_GEAR_SPEEDS_5,
                       k6[] = ECO_GEAR_SPEEDS_6, k7[] = ECO_GEAR_SPEEDS_7;
  static const uint8_t* const kTables[] = {k4, k5, k6, k7};
  static const uint8_t kSizes[] = {sizeof(k4), sizeof(k5), sizeof(k6), sizeof(k7)};
  if (isnan(speedKmh) || speedKmh < ECO_MIN_SPEED) return 0;
  const uint8_t n = gearsOrDefault(gears) - 4;
  uint8_t gear = 1;
  for (uint8_t i = 0; i < kSizes[n]; i++) {
    if (speedKmh >= kTables[n][i]) gear = i + 2;
  }
  return gear;
}

ShiftAdvice EcoDrive::_evaluate(const LiveData& l, bool diesel, bool automatic) {
  const float rpm = l.rpm;
  const float spd = l.speed;
  // À l'arrêt, ou charge non lue (impossible de distinguer accélération, croisière
  // et frein moteur) : pas de conseil
  if (isnan(rpm) || isnan(spd) || rpm <= 0 || spd < ECO_MIN_SPEED || isnan(l.engineLoad)) {
    _lastK = NAN;
    _stableK = 0;
    return ShiftAdvice::NONE;
  }
  const float load = l.engineLoad;

  // Boîte automatique : elle choisit le rapport. Régime haut ET forte charge = pied trop
  // lourd, la boîte garde un rapport court (ou rétrograde) : accélérer plus doucement.
  if (automatic) {
    float limit = diesel ? ECO_AUTO_RPM_DIESEL : ECO_AUTO_RPM_PETROL;
    if (_shown == ShiftAdvice::SOFTER) limit -= 150;   // marge, comme en manuelle
    const bool heavyFoot = load >= 60 || (!diesel && !isnan(l.throttle) && l.throttle >= 50);
    return (rpm >= limit && heavyFoot) ? ShiftAdvice::SOFTER : ShiftAdvice::OK;
  }

  const float k = rpm / spd;   // tr/min par km/h : propre au rapport engagé

  // Rapport le plus long : k stable 3 s en croisière rapide, moteur entraîné (pas débrayé)
  if (spd >= 95 && rpm >= 1200 && load >= 15 && !isnan(_lastK) && fabsf(k - _lastK) <= _lastK * 0.03f) {
    if (++_stableK >= 3 && (isnan(_topK) || k < _topK)) _topK = k;
  } else {
    _stableK = 0;
  }
  _lastK = k;

  // Forte accélération : on laisse monter plus haut. Papillon seulement en essence :
  // sur un diesel, le PID 11 est le volet d'admission, pas la pédale.
  const bool strong = load >= 85 || (!diesel && !isnan(l.throttle) && l.throttle >= 50);
  float up = diesel ? (strong ? ECO_UP_STRONG_DIESEL : ECO_UP_DIESEL)
                    : (strong ? ECO_UP_STRONG_PETROL : ECO_UP_PETROL);
  const float down = diesel ? ECO_DOWN_DIESEL : ECO_DOWN_PETROL;
  // Autoroute avant d'avoir appris le rapport le plus long : on le suppose engagé
  if (isnan(_topK) && spd >= 90) up = fmaxf(up, diesel ? ECO_UP_STRONG_DIESEL : ECO_UP_STRONG_PETROL);
  const bool topGear = !isnan(_topK) && spd >= 60 && k <= _topK * 1.06f;
  // Marge : un conseil affiché reste tant que le régime ne s'est pas écarté du seuil
  // (en croisière, le régime oscille autour du seuil : pas d'alternance ▲ / ✓)
  if (_shown == ShiftAdvice::UP)   up -= 150;
  const float downTh = _shown == ShiftAdvice::DOWN ? down + 100 : down;

  if (rpm >= up && load >= 20 && !topGear) return ShiftAdvice::UP;   // le moteur tire, régime haut
  if (rpm <= downTh && load >= 60)         return ShiftAdvice::DOWN; // le moteur peine
  return ShiftAdvice::OK;   // dont frein moteur (charge faible) : économique, injection coupée
}

ShiftAdvice EcoDrive::update(const LiveData& l, bool diesel, bool automatic) {
  const ShiftAdvice now = _evaluate(l, diesel, automatic);
  if (now == _candidate) {
    if (_same < 255) _same++;
  } else {
    _candidate = now;
    _same = 1;
  }
  // Même conseil 2 lectures de suite (2 s) : pas de clignotement pendant un changement de rapport
  if (_same >= 2 || now == ShiftAdvice::NONE) _shown = now;
  return _shown;
}
