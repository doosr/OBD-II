#pragma once
#include <cstdint>
#include <string>
#include <vector>

// ═══════════════════════════════════════════════════════════════
//  obd_parse.h — Décodage des réponses ELM327 / STN1110 (SparkFun)
//
//  C++ pur (pas d'Arduino) : décodage testable hors ESP32.
//  Les réponses doivent être capturées avec ATH1 (en-têtes ON)
//  et ATS1 (espaces ON), lignes séparées par '\n'.
// ═══════════════════════════════════════════════════════════════

namespace obd {

enum class Bus : uint8_t {
  UNKNOWN = 0,
  CAN11,   // ATSP6 / ATSP8   (ISO 15765-4, identifiants 11 bits : 7E8…7EF)
  CAN29,   // ATSP7 / ATSP9   (ISO 15765-4, identifiants 29 bits : 18 DA F1 xx)
  KLINE    // ATSP1…5         (J1850 PWM/VPW, ISO 9141-2, KWP2000) : en-tête 3 octets + checksum
};

// Numéro de protocole ELM (ATDPN : 1…9, A…C) → type de bus
Bus busFromProtocolNumber(int protoNum);

// Message complet d'un calculateur (trames CAN ISO-TP déjà réassemblées)
struct EcuMessage {
  uint32_t ecu = 0;            // CAN11 : 0x7E8… | CAN29 : 0x18DAF110… | KLINE : adresse source (0x10…)
  std::vector<uint8_t> data;   // charge utile, commence par l'octet de service (0x43, 0x59, 0x41…)
};

// Découpe une réponse brute (en-têtes ON) en messages par calculateur.
// Ignore les lignes non hexadécimales (SEARCHING..., NO DATA, BUS INIT...).
std::vector<EcuMessage> parseHeaderedResponse(const std::string& raw, Bus bus);

// 2 octets SAE J2012 → "P0133", "U0100", "C1234", "B0001"
std::string formatDtc(uint8_t a, uint8_t b);

// Décode une réponse mode 03 / 07 / 0A (octet de service 0x43 / 0x47 / 0x4A).
// CAN : [svc, nb, A1, B1, A2, B2…] | KLINE : [svc, A1, B1, A2, B2, A3, B3] (pas d'octet "nb")
std::vector<std::string> decodeObdDtcs(const EcuMessage& msg, uint8_t serviceResp, Bus bus);

struct UdsDtc {
  std::string code;    // "P0133"
  uint8_t ftb = 0;     // Failure Type Byte (précision constructeur)
  uint8_t status = 0;  // octet de statut ISO 14229
};

// Bits de statut UDS (ISO 14229-1, service 0x19)
constexpr uint8_t UDS_TEST_FAILED = 0x01;
constexpr uint8_t UDS_PENDING     = 0x04;
constexpr uint8_t UDS_CONFIRMED   = 0x08;
constexpr uint8_t UDS_MIL_ON      = 0x80;

// Décode une réponse UDS 0x59 0x02 (ReadDTCInformation / reportDTCByStatusMask).
// Ne garde que les défauts présents (testFailed, pending ou confirmed).
std::vector<UdsDtc> decodeUdsDtcs(const EcuMessage& msg);

// Vrai si la réponse est un refus "7F <service> <NRC>"
bool isNegativeResponse(const EcuMessage& msg, uint8_t service);

}  // namespace obd
