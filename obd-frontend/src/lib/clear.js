import { apiFetch } from '../api';

// Effacement dans la voiture d'un ou plusieurs codes (UDS 14), fait par le boîtier.
// items : [{ ecu: "7E8" | addr: "760", code: "P0133", ftb: "1C" | 28, name: "Moteur" }]
//         ou [{ addr: "760", all: true, name: "ABS" }] pour tous les codes d'un calculateur.
// Le résultat arrive plus tard (WebSocket « clear_state ») : rien n'est retiré de la page avant.
export async function requestClear(items) {
  return apiFetch('/api/obd/dtc/clear', { method: 'POST', body: JSON.stringify({ items }) });
}

// Le code est-il encore lu dans la voiture ? (liste des défauts et calculateurs de la dernière trame)
export function stillPresent(liveData, code, addr) {
  if (!code) return false;
  const inDtc = (liveData?.dtc || []).some((d) => d.code === code);
  const inModules = (liveData?.modules || []).some(
    (m) => (!addr || m.addr === addr) && (m.dtcs || []).some((d) => d.code === code)
  );
  return inDtc || inModules;
}
