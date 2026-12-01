#pragma once

// ═══════════════════════════════════════════════════════════════
//  config.h — Paramètres globaux du projet OBD-II ESP32
// ═══════════════════════════════════════════════════════════════

// ── WiFi ──────────────────────────────────────────────────────
#define WIFI_SSID       "OPPO"
#define WIFI_PASSWORD   "INOVARIA"

// ── Supabase ──────────────────────────────────────────────────
#define SUPABASE_URL    "https://wyfgchvdywttajkyezxb.supabase.co"
#define SUPABASE_ANON   "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind5ZmdjaHZkeXd0dGFqa3llenhiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0NjY1OTQsImV4cCI6MjA5NjA0MjU5NH0.72oEua5EOlraV09MkNQXdvzcfAhJ7ilft1US7ljmRyg"
#define DEVICE_SECRET   "dd3694e3-458d-49ad-adba-989c8268cbd7"
#define PUSH_INTERVAL_MS 30000UL

// ── Backend Inovaria (obd-backend : Render ou PC) ─────────────
// URL de base du backend Node, sans "/" final. Exemples :
//   "https://<votre-service>.onrender.com"   ou   "http://192.168.1.20:3001"
// Laisser "" pour désactiver l'envoi direct (le pont PC esp32_bridge.js reste utilisable).
#define BACKEND_URL           "https://obd-pro-backend.onrender.com"
#define BACKEND_PUSH_MS       2000UL    // cadence d'envoi quand la voiture est connectée
#define BACKEND_IDLE_PUSH_MS  10000UL   // cadence quand la voiture n'est pas connectée

// ── Lecture des défauts ───────────────────────────────────────
#define DTC_RESCAN_MS   30000UL   // relecture complète des défauts
#define OBD_UDS_SCAN    1         // 1 = lire aussi les codes constructeur (UDS 0x19) sur CAN

// ── Mode de connexion OBD (câble, Bluetooth ou auto) ──────────
#define OBD_MODE_UART       0   // Câble : carte SparkFun OBD-II UART (pins 16/17)
#define OBD_MODE_BT         1   // Dongle ELM327 Bluetooth (bleu ou noir)
#define OBD_MODE_AUTO       2   // Bluetooth d'abord, puis câble si échec

// Mode au premier démarrage. Ensuite, le mode choisi sur le site
// (page Contrôles ou http://esp32-obd.local/setup) est mémorisé dans l'ESP32.
// Câble par défaut : le Bluetooth occupe la RAM nécessaire à l'envoi HTTPS vers Render.
#define OBD_ACTIVE_MODE     OBD_MODE_UART

// Mémoire libre minimale pour démarrer la pile Bluetooth (sinon plantage dans bta_sys_init)
#define BT_MIN_FREE_HEAP    70000

// Durée de la recherche des dongles Bluetooth à portée (multiple de 1280 ms)
#define BT_SCAN_MS          6400

// ── Paramètres Bluetooth ELM327 ───────────────────────────────
#define BT_CLIENT_NAME      "ESP32-OBD-Master"
#define BT_PIN              "1234"      // PIN par défaut
#define BT_PIN_ALT          "0000"      // PIN de secours

// ★ Adresse MAC exacte de votre dongle ELM327 (fournie par vous) :
// 01:23:45:67:89:BA
static const uint8_t ELM_MAC[6] = {0x01, 0x23, 0x45, 0x67, 0x89, 0xBA};

// ── UART / SparkFun OBD-II UART ───────────────────────────────
#define OBD_RX_PIN      16      // ESP32 RX2 ← SparkFun TX
#define OBD_TX_PIN      17      // ESP32 TX2 → SparkFun RX
#define OBD_UART_NUM    2       // HardwareSerial(2)

#define OBD_BAUD_COUNT  5
static const int OBD_BAUDS[OBD_BAUD_COUNT] = {9600, 38400, 57600, 115200, 19200};

// ── Timeouts ELM327 ───────────────────────────────────────────
#define ELM_RESET_TIMEOUT_MS    3000
#define ELM_CMD_TIMEOUT_MS      1500
#define ELM_PROTO_TIMEOUT_MS    6000
#define ELM_DTC_TIMEOUT_MS      5000

// ── Protocoles OBD Universels (CAN Bus + K-Line) ──────────────
// Ordre intelligent : teste d'abord CAN (voitures récentes), puis KWP2000 (Symbol / Clio / Logan), puis ISO et Auto
#define OBD_PROTO_COUNT 7
static const char* const OBD_PROTOCOLS[OBD_PROTO_COUNT] = {
  "ATSP6",  // ISO 15765-4 CAN 11b/500k (Standard voitures récentes : Golf, 208, Clio 4, etc.)
  "ATSP5",  // ISO 14230-4 KWP2000 fast (Renault Symbol, Clio 2/3, Logan, Dacia, etc.)
  "ATSP7",  // ISO 15765-4 CAN 29b/500k (Ford, Honda, etc.)
  "ATSP8",  // ISO 15765-4 CAN 11b/250k (Ford, Mazda, Opel anciennes CAN)
  "ATSP4",  // ISO 14230-4 KWP2000 slow (Anciennes européennes)
  "ATSP3",  // ISO 9141-2 (Golf 4, Audi A3/A4 anciennes, BMW E46, Peugeot 206)
  "ATSP0"   // Détection automatique ELM (Recherche universelle de secours)
};
static const char* const OBD_PROTO_NAMES[OBD_PROTO_COUNT] = {
  "CAN 11b/500k (Récent)",
  "KWP2000 fast (Renault Symbol / Dacia)",
  "CAN 29b/500k",
  "CAN 11b/250k",
  "KWP2000 slow",
  "ISO 9141-2 (Ancien)",
  "Auto (Recherche Universelle)"
};

// ── Limites jauges dashboard ──────────────────────────────────
#define RPM_MAX         8000
#define SPEED_MAX       260
#define TEMP_MAX        130

// ── Rafraîchissement données ──────────────────────────────────
#define LIVE_REFRESH_MS 1500
