#pragma once
#include <Arduino.h>

// ═══════════════════════════════════════════════════════════════
//  vin_decode.h — Décodage du VIN sur le boîtier, sans internet
//
//  Ce que le VIN code de façon standard (ISO 3779 / 3780) :
//   - constructeur : 3 premiers caractères (WMI), table ci-dessous ;
//   - pays d'assemblage : 2 premiers caractères ;
//   - année-modèle : 10e caractère. Pas obligatoire en Europe : « probable » ;
//   - chiffre de contrôle : 9e caractère, obligatoire en Amérique du Nord et en Chine.
//  Modèle et moteur ne sont pas codés de façon standard : le backend les cherche
//  (NHTSA, tables PSA). Affiché sur la page locale et le port série, jamais envoyé à Warsha.
// ═══════════════════════════════════════════════════════════════

struct VinInfo {
  const char* make    = nullptr;   // nullptr = constructeur absent de la table
  const char* country = nullptr;   // pays (ou continent) d'assemblage, nullptr = inconnu
  uint16_t    year    = 0;         // année-modèle probable, 0 = non déterminée
  bool        checkOk = false;     // 9e caractère conforme au calcul ISO 3779
  bool        checkRequired = false;   // contrôle obligatoire (Amérique du Nord, Chine)
};

namespace vin {
// 17 caractères VIN (0-9, A-Z sauf I, O, Q), pas un remplissage (00000…, FFFFF…), et
// chiffre de contrôle juste là où il est obligatoire.
bool plausible(const String& v);

// kline : voiture en ligne K (ISO 9141 / KWP2000), donc d'avant 2010 environ : un 10e
// caractère ambigu (« T » = 1996 ou 2026) est lu dans l'ancien cycle.
VinInfo decode(const String& v, bool kline);
}  // namespace vin
