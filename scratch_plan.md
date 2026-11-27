# Plan d'intégration

## 1. platformio.ini
- Ajouter `links2004/WebSockets @ ^2.4.1`

## 2. web_server.h + web_server.cpp
- Ajouter `#include <WebSocketsServer.h>`
- Ajouter `WebSocketsServer _ws(81)`
- Route `begin()`: démarrer `_ws`
- `handle()`: appeler `_ws.loop()`
- Ajouter `broadcastState()` → envoie JSON complet à tous les clients WebSocket
- Ajouter route `/delete_diag?id=X` → supprime session historique par index
- Modifier `/history_data` pour retourner historique complet depuis Supabase aussi

## 3. cloud_push.h + cloud_push.cpp
- Ajouter méthode `pushDiagnostic(state, ts)` → table `obd_diagnostics`
- Ajouter méthode `pushDtcClear(session_id)` → marque codes effacés dans Supabase
- Ajouter méthode `fetchHistory()` → retourne JSON historique depuis Supabase
- Table Supabase: `obd_live_data` (déjà via push_obd_data rpc)
- Table Supabase: `obd_diagnostics` (new) — sessions avec codes DTC

## 4. main.cpp
- Ajouter `webServer.broadcastState(state)` après chaque lecture live (1500ms)
- Après clearDTC: appeler `cloud.pushDtcClear()`

## 5. diagnostic_pro.html
- Remplacer polling HTTP (`setInterval fetch /data 1500ms`) par WebSocket ws://IP:81
- Ajouter section historique depuis Supabase (fetch /supabase_history)
- Ajouter bouton supprimer diagnostic par ID (appel /delete_diag?id=X)
