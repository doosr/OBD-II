#pragma once
#include <stdint.h>

// ═══════════════════════════════════════════════════════════════
//  config.h — Paramètres globaux du projet OBD-II ESP32
// ═══════════════════════════════════════════════════════════════

// ── Secrets (Wi-Fi, clé Supabase, secret du boîtier, mots de passe) ──
// Dans include/secrets.h, jamais commité. Modèle : include/secrets.example.h
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "include/secrets.h manquant : copier include/secrets.example.h en include/secrets.h et le remplir"
#endif
static_assert(sizeof(AP_PASSWORD) - 1 >= 8, "secrets.h : AP_PASSWORD doit faire au moins 8 caractères");
static_assert(sizeof(WEB_ADMIN_PASSWORD) - 1 >= 8, "secrets.h : WEB_ADMIN_PASSWORD doit faire au moins 8 caractères");

// ── Warsha (Supabase, rpc/push_obd_data) ──────────────────────
#define SUPABASE_URL    "https://wyfgchvdywttajkyezxb.supabase.co"
// Un envoi après chaque lecture rapide (LIVE_REFRESH_MS), seulement moteur tournant.
#define PUSH_HTTP_TIMEOUT_MS  1500   // connexion et réponse HTTP
#define PUSH_TLS_HANDSHAKE_S  5      // poignée de main TLS (120 s par défaut dans le cœur ESP32)
#define PUSH_LOG_EVERY_BODY   0      // 1 = afficher chaque corps envoyé ; 0 = le premier de chaque trajet
#define NTP_SERVER      "pool.ntp.org"   // horloge pour le champ "ts" (ms Unix)

// ── Backend Inovaria (obd-backend : Render ou PC) ─────────────
// 1 (défaut) = envoi aux deux : Warsha (rpc/push_obd_data, moteur tournant) ET backend
// Node (état complet pour l'application web, contact mis ou moteur tournant), qui
// renvoie ses commandes (CLEAR_DTC, REBOOT…). Deux tâches réseau indépendantes :
// un backend lent ou endormi (Render gratuit) ne retarde pas les envois Warsha.
// 0 = Warsha seul : ni tâche ni connexion TLS vers le backend, un peu de RAM et de flash
// en plus.
// Peut aussi se régler dans platformio.ini : build_flags = -DENABLE_BACKEND_PUSH=0
#ifndef ENABLE_BACKEND_PUSH
#define ENABLE_BACKEND_PUSH   1
#endif
// URL de base du backend Node, sans "/" final. Exemples :
//   "https://<votre-service>.onrender.com"   ou   "http://192.168.1.20:3001"
// Laisser "" pour désactiver l'envoi direct (le pont PC esp32_bridge.js reste utilisable).
#define BACKEND_URL           "https://obd-pro-backend.onrender.com"
#define BACKEND_PUSH_MS       2000UL    // cadence d'envoi quand la voiture est connectée
#define BACKEND_IDLE_PUSH_MS  10000UL   // cadence quand la voiture n'est pas connectée

// ── VIN (numéro de châssis, mode 09 02) ───────────────────────
// Lu à chaque connexion à la voiture. S'il n'est pas lu, nouvel essai contact mis moteur
// arrêté toutes les VIN_RETRY_MS, jusqu'à VIN_TRIES lectures au total.
#define VIN_TRIES       4
#define VIN_RETRY_MS    10000UL

// ── Éco-conduite : conseil de passage de rapport ──────────────
// 1 = moteur tournant, le boîtier conseille de monter ou de descendre un rapport d'après
// le régime, la charge moteur, le papillon (essence), la vitesse et le carburant.
// Affiché sur la page locale, dans l'application ("eco_shift") et sur le port série
// ([ÉCO], à chaque changement). Jamais envoyé à Warsha.
#define ECO_MODE              1
#define ECO_MIN_SPEED         5      // km/h : en dessous, pas de conseil (arrêt, manœuvre)
#define ECO_UP_PETROL         2500   // tr/min : monter un rapport (essence)
#define ECO_UP_DIESEL         2000   // tr/min : monter un rapport (diesel)
#define ECO_UP_STRONG_PETROL  3500   // forte accélération (charge ≥ 85 % ou papillon ≥ 50 %)
#define ECO_UP_STRONG_DIESEL  2800
#define ECO_DOWN_PETROL       1300   // tr/min : en dessous avec charge ≥ 60 % → rétrograder
#define ECO_DOWN_DIESEL       1100
// Boîte automatique (choisie dans l'application) : pas de conseil de rapport, la boîte
// choisit. Au-dessus de ce régime avec forte charge → « Accélérez plus doucement ».
#define ECO_AUTO_RPM_PETROL   3000
#define ECO_AUTO_RPM_DIESEL   2500
// Boîte manuelle — rapport conseillé d'après la vitesse : le plus haut possible (« 4e ou plus à 50 km/h »).
// Le nombre de rapports (4 à 7) se choisit dans l'application avec le véhicule (il ne se lit
// pas par OBD). Non renseigné : ECO_GEARS_DEFAULT. 5 par défaut : « 5e ou plus » reste vrai
// sur une 6 vitesses, alors que « 6e » n'existe pas sur une 5 vitesses.
#define ECO_GEARS_DEFAULT     5
// km/h à partir desquels 2e, 3e, 4e… selon le nombre de rapports
#define ECO_GEAR_SPEEDS_4     {20, 35, 55}
#define ECO_GEAR_SPEEDS_5     {15, 30, 45, 60}
#define ECO_GEAR_SPEEDS_6     {15, 30, 45, 60, 75}
#define ECO_GEAR_SPEEDS_7     {15, 30, 45, 60, 75, 90}

// ── Descriptions des codes défaut dans le boîtier ─────────────
// 1 = tables de descriptions (codes génériques + P1xxx par constructeur) dans le boîtier.
// 0 (depuis le 2026-12-07, flash plein) : le serveur et Warsha ont les leurs ; la page locale
// du boîtier affiche la catégorie du code (moteur, châssis, réseau…).
#define DTC_DESCRIPTIONS 0

// ── Lecture des défauts ───────────────────────────────────────
#define DTC_RESCAN_MS   60000UL   // relecture complète des défauts (bloque l'UART jusqu'à 15 s)
#define OBD_UDS_SCAN    1         // 1 = lire aussi les codes constructeur (UDS 0x19) sur CAN

// ── Connexion à la voiture : câble seul ───────────────────────
// Carte SparkFun OBD-II UART (STN1110) reliée à l'ESP32. Plus de mode Bluetooth (supprimé le
// 2026-12-20) : rien n'est gardé dans l'ESP32, le boîtier lit la voiture et envoie au serveur.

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
// Groupe rapide (rpm, vitesse, papillon, charge, débit d'air) : lu puis envoyé chaque seconde.
#define LIVE_REFRESH_MS 1000
// Groupe lent (température, batterie, MAP, avance, correcteurs, O2, carburant, huile,
// air extérieur, rampe) : relu toutes les 10 s, par petites tranches après chaque
// lecture rapide, tant que le cycle a duré moins de SLOW_BUDGET_MS.
#define SLOW_REFRESH_MS 10000UL
#define SLOW_BUDGET_MS  650
// Moteur arrêté : régime non lu ou à 0 pendant ce nombre de cycles rapides consécutifs
#define ENGINE_OFF_CYCLES 3
// Contact mis, moteur arrêté : lecture des valeurs pour la page locale et le backend
// (rien pour Warsha), régime compris pour repartir dès le démarrage
#define ENGINE_POLL_MS  2000UL
// Levier de boîte automatique (lecture constructeur réglée par le backend) : relu toutes les
// LEVER_PERIOD_MS ; refusé ou sans réponse, nouvel essai toutes les LEVER_RETRY_MS seulement
#define LEVER_PERIOD_MS 2000UL
#define LEVER_RETRY_MS  30000UL
// Contacteurs de frein et d'embrayage (lectures réglées sur le site) : relus au plus toutes les
// PEDAL_PERIOD_MS, à chaque cycle et entre deux cycles, seulement s'il reste PEDAL_READ_MS (durée
// d'une lecture) avant le cycle suivant : l'envoi Warsha garde son rythme. Le boîtier compte les
// appuis à chaque lecture et prévient le backend aussitôt que l'état change. Refusé ou sans
// réponse : nouvel essai toutes les LEVER_RETRY_MS.
#define PEDAL_PERIOD_MS 250UL
#define PEDAL_READ_MS   350UL
// Recherche d'adresse (SCAN_IDS) : identifiants lus par morceau, moteur arrêté / moteur tournant
// (un morceau par cycle rapide : l'envoi Warsha garde son rythme), taille maximale des résultats
// et durée pendant laquelle ils restent envoyés au backend
#define IDS_SLICE_IDLE  12
#define IDS_SLICE_RUN   4
#define IDS_MAX_CHARS   3000
#define IDS_KEEP_MS     60000UL
// Écoute du bus CAN (SCAN_CAN, recherche des contacteurs de pédales quand le calculateur refuse les
// lectures 1A / 21 / 22) : identifiants 11 bits écoutés par groupes de 16 (ATCRA 12X) pendant la durée
// demandée par le site (CAN_WINDOW_MS par défaut, de CAN_WINDOW_MIN à CAN_WINDOW_MAX) ; un groupe qui
// déborde (BUFFER FULL : la liaison série ne suit pas) est réécouté identifiant par identifiant.
// Temps d'écoute par tour moteur arrêté (moteur tournant : une écoute par cycle rapide), identifiants
// gardés au plus, taille maximale des résultats (gardés IDS_KEEP_MS comme ceux de SCAN_IDS).
#define CAN_WINDOW_MS   150
#define CAN_WINDOW_MIN  50
#define CAN_WINDOW_MAX  1000
#define CAN_SLICE_MS    1500UL
#define CAN_MAX_IDS     160
#define CAN_MAX_CHARS   6000
// Contacteur lu sur le bus (réglage « CAN:0C9:… ») : attente du message au plus CAN_READ_MS ;
// message pas entendu : nouvel essai toutes les CAN_RETRY_MS
#define CAN_READ_MS     250
#define CAN_RETRY_MS    5000UL
// 1 = une ligne par cycle sur le port série (durée de lecture, écart entre envois)
#define LOG_CYCLES      1
// 1 = toutes les valeurs lues dans la voiture sur le port série : chaque seconde moteur
// tournant, toutes les 2 s contact mis moteur arrêté. « — » = valeur non lue.
#define LOG_ALL_VALUES  1
// 1 = chaque échange brut avec la voiture : commande envoyée, réponse de l'adaptateur
// ELM327 / STN1110 et temps de réponse. Très bavard (plusieurs lignes par seconde) :
// mettre 0 pour ne garder que les valeurs décodées ci-dessus.
#define LOG_OBD_RAW     1
