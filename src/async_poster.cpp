#include "async_poster.h"
#include <utility>

// ═══════════════════════════════════════════════════════════════
//  async_poster.cpp — Envoi HTTP dans une tâche FreeRTOS (cœur 0)
// ═══════════════════════════════════════════════════════════════

void AsyncPoster::start(uint32_t stackBytes, UBaseType_t priority, BaseType_t core) {
  if (_task) return;
  _lock = xSemaphoreCreateMutex();
  if (!_lock) {
    Serial.printf("[%s] ✗ Mutex impossible à créer (RAM)\n", _name);
    return;
  }
  if (xTaskCreatePinnedToCore(_entry, _name, stackBytes, this, priority, &_task, core) != pdPASS) {
    _task = nullptr;
    Serial.printf("[%s] ✗ Tâche réseau impossible à créer (RAM libre %u o)\n", _name, (unsigned)ESP.getFreeHeap());
  }
}

void AsyncPoster::submit(String body) {
  if (!_task || !lock()) return;
  if (_hasPending) _replaced++;
  _pending = std::move(body);
  _hasPending = true;
  unlock();
  xTaskNotifyGive(_task);
}

uint32_t AsyncPoster::takeReplacedCount() {
  if (!lock()) return 0;
  const uint32_t n = _replaced;
  _replaced = 0;
  unlock();
  return n;
}

void AsyncPoster::release(uint32_t waitMs) {
  if (!_task) return;
  _releaseReq = true;
  xTaskNotifyGive(_task);
  const unsigned long t0 = millis();
  while (_releaseReq && millis() - t0 < waitMs) delay(10);
}

void AsyncPoster::_entry(void* self) {
  static_cast<AsyncPoster*>(self)->_loop();
}

void AsyncPoster::_loop() {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    for (;;) {
      if (_releaseReq) {
        closeConnection();
        _releaseReq = false;
      }
      String body;
      bool have = false;
      if (lock()) {
        have = _hasPending;
        if (have) {
          body = std::move(_pending);
          _pending = String();
          _hasPending = false;
        }
        unlock();
      }
      if (!have) break;
      send(body);
    }
  }
}
