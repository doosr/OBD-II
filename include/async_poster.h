#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>

// ═══════════════════════════════════════════════════════════════
//  async_poster.h — Envoi HTTP dans une tâche FreeRTOS (cœur 0)
//
//  La boucle principale dépose le dernier corps JSON avec submit() et repart
//  aussitôt lire la voiture. La tâche l'envoie sur une connexion TLS gardée
//  ouverte. Si un envoi est encore en cours quand le suivant arrive, le corps
//  en attente est remplacé : jamais de file de vieilles lectures, et le réseau
//  ne ralentit jamais la lecture OBD.
// ═══════════════════════════════════════════════════════════════

class AsyncPoster {
public:
  explicit AsyncPoster(const char* name) : _name(name) {}
  virtual ~AsyncPoster() = default;

  // Crée la tâche (à appeler une fois, dans setup())
  void start(uint32_t stackBytes = 8192, UBaseType_t priority = 1, BaseType_t core = 0);

  // Remplace le corps en attente par celui-ci et réveille la tâche
  void submit(String body);

  // Ferme la connexion TLS (~40 Ko de RAM), ex. avant de démarrer le Bluetooth.
  // Attend au plus waitMs que la tâche ait fini son envoi en cours.
  void release(uint32_t waitMs = 4000);

  // Lectures remplacées avant d'avoir pu partir (réseau trop lent), depuis le dernier appel
  uint32_t takeReplacedCount();

protected:
  virtual void send(const String& body) = 0;   // exécuté dans la tâche réseau
  virtual void closeConnection() = 0;          // exécuté dans la tâche réseau

  // Verrou partagé avec les classes filles (données échangées avec la boucle principale)
  bool lock() { return _lock && xSemaphoreTake(_lock, portMAX_DELAY) == pdTRUE; }
  void unlock() { xSemaphoreGive(_lock); }

  const char* _name;

private:
  static void _entry(void* self);
  void _loop();

  SemaphoreHandle_t _lock = nullptr;
  TaskHandle_t      _task = nullptr;
  String            _pending;
  bool              _hasPending = false;
  uint32_t          _replaced = 0;
  volatile bool     _releaseReq = false;
};
