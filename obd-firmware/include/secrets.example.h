#pragma once

// ═══════════════════════════════════════════════════════════════
//  secrets.example.h — Modèle des secrets du boîtier
//
//  Copier ce fichier en include/secrets.h et le remplir.
//  include/secrets.h est dans .gitignore : il ne doit jamais être commité.
// ═══════════════════════════════════════════════════════════════

// ── Wi-Fi Internet (box, partage de connexion du téléphone) ───
#define WIFI_SSID             ""
#define WIFI_PASSWORD         ""

// ── Supabase Warsha (clé publique "anon") ─────────────────────
#define SUPABASE_ANON         ""

// ── Secret de CE boîtier dans Warsha ──────────────────────────
// Warsha → OBD Analyser → Ajouter un appareil (lié à un véhicule).
// Un secret par boîtier ; jamais celui du simulateur Warsha.
#define DEVICE_SECRET         ""

// ── Backend Node (obd-backend), en-tête x-device-secret ───────
// Utilisé seulement si ENABLE_BACKEND_PUSH vaut 1 (config.h)
#define BACKEND_DEVICE_SECRET ""

// ── Point d'accès direct "ESP32-OBD2" (8 caractères minimum) ──
#define AP_PASSWORD           ""

// ── Pages locales protégées (/cleardtc, /reboot, /set_vehicle…) ─
#define WEB_ADMIN_USER        "atelier"
#define WEB_ADMIN_PASSWORD    ""
