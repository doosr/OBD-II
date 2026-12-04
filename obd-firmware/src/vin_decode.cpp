#include "vin_decode.h"
#include <string.h>
#include <time.h>

// ═══════════════════════════════════════════════════════════════
//  vin_decode.cpp — Constructeur, pays, année et contrôle du VIN
// ═══════════════════════════════════════════════════════════════

namespace {

// ── Constructeurs (WMI) ───────────────────────────────────────
enum Mk : uint8_t {
  PEUGEOT, CITROEN, DS, OPEL, RENAULT, DACIA, RSAMSUNG, VW, AUDI, SEAT, SKODA, PORSCHE,
  BMW, MINI, MERCEDES, SMART, FORD, FIAT, ALFA, LANCIA, FERRARI, MASERATI, LAMBO, IVECO,
  JEEP, CHRYSLER, TOYOTA, LEXUS, NISSAN, HONDA, ACURA, MAZDA, MITSUBISHI, SUZUKI, SUBARU,
  ISUZU, DAIHATSU, HYUNDAI, KIA, SSANGYONG, CHEVDAEWOO, GM, VOLVO, SAAB, LANDROVER, JAGUAR,
  ROVER, MG, BENTLEY, ROLLS, LOTUS, ASTON, TESLA, CHERY, GEELY, GWM, BYD, CHANGAN, JAC,
  MAHINDRA, TATA, LADA
};

const char* const kMakes[] = {
  "Peugeot", "Citroën", "DS", "Opel", "Renault", "Dacia", "Renault Samsung", "Volkswagen",
  "Audi", "Seat / Cupra", "Škoda", "Porsche", "BMW", "Mini", "Mercedes-Benz", "Smart", "Ford",
  "Fiat", "Alfa Romeo", "Lancia", "Ferrari", "Maserati", "Lamborghini", "Iveco", "Jeep",
  "Chrysler / Jeep / Dodge", "Toyota", "Lexus", "Nissan", "Honda", "Acura", "Mazda",
  "Mitsubishi", "Suzuki", "Subaru", "Isuzu", "Daihatsu", "Hyundai", "Kia", "SsangYong",
  "Chevrolet / Daewoo", "General Motors", "Volvo", "Saab", "Land Rover", "Jaguar", "Rover", "MG",
  "Bentley", "Rolls-Royce", "Lotus", "Aston Martin", "Tesla", "Chery", "Geely", "Haval / GWM",
  "BYD", "Changan", "JAC", "Mahindra", "Tata", "Lada"
};

// Préfixe de 3 caractères (WMI) ou de 2 quand toute la série est au même constructeur.
// Le préfixe le plus long l'emporte (JTH Lexus avant JT Toyota).
struct WmiEntry { char p[4]; uint8_t m; };
const WmiEntry kWmi[] = {
  {"VF3", PEUGEOT}, {"VR3", PEUGEOT}, {"8AD", PEUGEOT},
  {"VF7", CITROEN}, {"VR7", CITROEN}, {"VS7", CITROEN},
  {"VR1", DS},
  {"W0L", OPEL}, {"W0V", OPEL}, {"VXK", OPEL},
  {"VF1", RENAULT}, {"93Y", RENAULT}, {"UU1", DACIA}, {"KNM", RSAMSUNG},
  {"WVW", VW}, {"WV1", VW}, {"WV2", VW}, {"WV3", VW}, {"VWV", VW}, {"1VW", VW}, {"3VW", VW},
  {"9BW", VW}, {"AAV", VW}, {"XW8", VW}, {"LSV", VW}, {"LFV", VW},
  {"WAU", AUDI}, {"WA1", AUDI}, {"WUA", AUDI}, {"TRU", AUDI},
  {"VSS", SEAT}, {"TMB", SKODA}, {"WP0", PORSCHE}, {"WP1", PORSCHE},
  {"WBA", BMW}, {"WBS", BMW}, {"WBY", BMW}, {"WBX", BMW}, {"4US", BMW}, {"5UX", BMW},
  {"WMW", MINI},
  {"WDB", MERCEDES}, {"WDC", MERCEDES}, {"WDD", MERCEDES}, {"WDF", MERCEDES},
  {"W1K", MERCEDES}, {"W1N", MERCEDES}, {"W1V", MERCEDES}, {"4JG", MERCEDES},
  {"WME", SMART},
  {"WF0", FORD}, {"1F", FORD}, {"2F", FORD}, {"3F", FORD}, {"NM0", FORD}, {"VS6", FORD},
  {"MAJ", FORD}, {"6FP", FORD},
  {"ZFA", FIAT}, {"NM4", FIAT}, {"9BD", FIAT}, {"ZAR", ALFA}, {"ZLA", LANCIA},
  {"ZFF", FERRARI}, {"ZAM", MASERATI}, {"ZHW", LAMBO}, {"ZCF", IVECO},
  {"1J", JEEP}, {"1C", CHRYSLER}, {"2C", CHRYSLER},
  {"JTH", LEXUS}, {"JTJ", LEXUS}, {"2T2", LEXUS},
  {"JT", TOYOTA}, {"SB1", TOYOTA}, {"VNK", TOYOTA}, {"NMT", TOYOTA}, {"MR0", TOYOTA},
  {"MBJ", TOYOTA}, {"AHT", TOYOTA}, {"4T", TOYOTA}, {"2T", TOYOTA},
  {"JN", NISSAN}, {"SJN", NISSAN}, {"VSK", NISSAN}, {"1N", NISSAN}, {"3N", NISSAN},
  {"JH4", ACURA}, {"19U", ACURA},
  {"JHM", HONDA}, {"JHL", HONDA}, {"SHH", HONDA}, {"1HG", HONDA}, {"2HG", HONDA},
  {"5FN", HONDA}, {"MRH", HONDA},
  {"JM1", MAZDA}, {"JM3", MAZDA}, {"JMZ", MAZDA},
  {"JMB", MITSUBISHI}, {"JMY", MITSUBISHI}, {"JA3", MITSUBISHI}, {"JA4", MITSUBISHI},
  {"MMB", MITSUBISHI},
  {"JS", SUZUKI}, {"TSM", SUZUKI}, {"MA3", SUZUKI}, {"MBH", SUZUKI},
  {"JF", SUBARU}, {"JAA", ISUZU}, {"JAL", ISUZU}, {"MPA", ISUZU}, {"JDA", DAIHATSU},
  {"KMH", HYUNDAI}, {"KMF", HYUNDAI}, {"TMA", HYUNDAI}, {"MAL", HYUNDAI}, {"NLH", HYUNDAI},
  {"5NP", HYUNDAI}, {"5NM", HYUNDAI},
  {"KNA", KIA}, {"KND", KIA}, {"KNE", KIA}, {"U5Y", KIA}, {"U6Y", KIA},
  {"KPT", SSANGYONG}, {"KL", CHEVDAEWOO}, {"1G", GM},
  {"YV", VOLVO}, {"YS3", SAAB},
  {"SAL", LANDROVER}, {"SAJ", JAGUAR}, {"SAR", ROVER}, {"LSJ", MG},
  {"SCB", BENTLEY}, {"SCA", ROLLS}, {"SCC", LOTUS}, {"SCF", ASTON},
  {"5YJ", TESLA}, {"7SA", TESLA}, {"LRW", TESLA}, {"XP7", TESLA},
  {"LVV", CHERY}, {"L6T", GEELY}, {"LGW", GWM}, {"LGX", BYD}, {"LS5", CHANGAN}, {"LJ1", JAC},
  {"MA1", MAHINDRA}, {"MAT", TATA}, {"XTA", LADA},
};

// ── Pays d'assemblage (ISO 3780 : 1er caractère + plage du 2e) ─
// Ordre des caractères dans les plages : A…Z (sans I, O, Q) puis 1…9, 0.
struct CountryRange { char c; char from; char to; const char* name; };
const CountryRange kCountries[] = {
  {'1', 'A', '0', "États-Unis"}, {'4', 'A', '0', "États-Unis"}, {'5', 'A', '0', "États-Unis"},
  {'2', 'A', '0', "Canada"}, {'3', 'A', 'W', "Mexique"}, {'6', 'A', 'W', "Australie"},
  {'8', 'A', 'E', "Argentine"}, {'9', 'A', 'E', "Brésil"}, {'A', 'A', 'H', "Afrique du Sud"},
  {'J', 'A', '0', "Japon"}, {'K', 'L', 'R', "Corée du Sud"}, {'L', 'A', '0', "Chine"},
  {'M', 'A', 'E', "Inde"}, {'M', 'F', 'K', "Indonésie"}, {'M', 'L', 'R', "Thaïlande"},
  {'N', 'A', 'E', "Iran"}, {'N', 'L', 'R', "Turquie"},
  {'S', 'A', 'M', "Royaume-Uni"}, {'S', 'N', 'T', "Allemagne"}, {'S', 'U', 'Z', "Pologne"},
  {'T', 'J', 'P', "Tchéquie"}, {'T', 'R', 'V', "Hongrie"},
  {'U', 'U', 'Z', "Roumanie"}, {'U', '5', '7', "Slovaquie"},
  {'V', 'A', 'E', "Autriche"}, {'V', 'F', 'R', "France"}, {'V', 'S', 'W', "Espagne"},
  {'W', 'A', '0', "Allemagne"},
  {'X', 'L', 'R', "Pays-Bas"}, {'X', 'S', 'W', "Russie"}, {'X', '3', '0', "Russie"},
  {'Y', 'A', 'E', "Belgique"}, {'Y', 'F', 'K', "Finlande"}, {'Y', 'S', 'W', "Suède"},
  {'Z', 'A', 'R', "Italie"},
};

const char kOrder[] = "ABCDEFGHJKLMNPRSTUVWXYZ1234567890";

int rankOf(char c) {
  const char* p = strchr(kOrder, c);
  return p ? (int)(p - kOrder) : -1;
}

bool isVinChar(char c) {
  return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z' && c != 'I' && c != 'O' && c != 'Q');
}

// ISO 3779 : valeur de chaque caractère et poids de chaque position
int translit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  static const char kLetters[] = "ABCDEFGHJKLMNPRSTUVWXYZ";
  static const uint8_t kValues[] = {1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9};
  const char* p = strchr(kLetters, c);
  return p ? kValues[p - kLetters] : -1;
}

bool checkDigitOk(const String& v) {
  static const uint8_t kWeights[17] = {8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2};
  int sum = 0;
  for (int i = 0; i < 17; i++) {
    const int t = translit(v[i]);
    if (t < 0) return false;
    sum += t * kWeights[i];
  }
  const int r = sum % 11;
  return v[8] == (r == 10 ? 'X' : (char)('0' + r));
}

const char* continentOf(char c) {
  if (c >= 'A' && c <= 'H') return "Afrique";
  if (c >= 'J' && c <= 'R') return "Asie";
  if (c >= 'S' && c <= 'Z') return "Europe";
  if (c >= '1' && c <= '5') return "Amérique du Nord";
  if (c == '6' || c == '7') return "Océanie";
  if (c == '8' || c == '9') return "Amérique du Sud";
  return nullptr;
}

// Année-modèle (10e caractère) : cycle de 30 ans, A = 1980 ou 2010 … Y = 2000 ou 2030,
// 1…9 = 2001…2009 ou 2031…2039. Le cycle le plus récent qui n'est pas dans le futur.
uint16_t modelYear(const String& v, bool kline) {
  static const char kYears[] = "ABCDEFGHJKLMNPRSTVWXY123456789";
  const char* p = strchr(kYears, v[9]);
  if (!p) return 0;   // U, Z, 0 : pas une année
  const int i = p - kYears;
  const uint16_t older = 1980 + i, newer = 2010 + i;

  int maxYear = 2027;   // horloge NTP pas encore réglée
  const time_t now = time(nullptr);
  struct tm t;
  if (now > 1704067200L && gmtime_r(&now, &t)) maxYear = t.tm_year + 1900 + 1;

  uint16_t y = newer <= maxYear ? newer : older;
  // Amérique du Nord : 7e caractère chiffre = ancien cycle (1980-2009), lettre = nouveau
  if (v[0] >= '1' && v[0] <= '5') y = (v[6] >= '0' && v[6] <= '9') ? older : newer;
  // Ligne K : voiture d'avant 2010 environ
  else if (kline && y > 2012) y = older;
  return (y >= 1994 && y <= maxYear) ? y : 0;   // OBD-II à partir de 1994-1996
}

}  // namespace

namespace vin {

bool plausible(const String& v) {
  if (v.length() != 17 || v[0] == '0') return false;
  int same = 0;
  for (int i = 0; i < 17; i++) {
    if (!isVinChar(v[i])) return false;
    if (v[i] == v[16]) same++;
  }
  if (same >= 12) return false;   // 00000000000000000, FFFFF…, 11111… : remplissage
  const bool required = (v[0] >= '1' && v[0] <= '5') || v[0] == 'L';
  return !required || checkDigitOk(v);
}

VinInfo decode(const String& v, bool kline) {
  VinInfo info;
  if (v.length() != 17) return info;

  size_t best = 0;
  for (const auto& e : kWmi) {
    const size_t n = strlen(e.p);
    if (n > best && strncmp(v.c_str(), e.p, n) == 0) {
      best = n;
      info.make = kMakes[e.m];
    }
  }

  const int r = rankOf(v[1]);
  for (const auto& c : kCountries) {
    if (c.c == v[0] && r >= rankOf(c.from) && r <= rankOf(c.to)) {
      info.country = c.name;
      break;
    }
  }
  if (!info.country) info.country = continentOf(v[0]);

  info.year = modelYear(v, kline);
  info.checkOk = checkDigitOk(v);
  info.checkRequired = (v[0] >= '1' && v[0] <= '5') || v[0] == 'L';
  return info;
}

}  // namespace vin
