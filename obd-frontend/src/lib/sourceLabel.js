// Nom affiché de la source d'une lecture ou d'une session. Les identifiants internes ('esp32',
// 'esp32-bridge'…) restent tels quels (sessions déjà enregistrées, comparaisons) ; seul le nom
// montré devient celui du boîtier, Diaginov. Même règle que sourceLabel() de obd-backend/report_pdf.js.
export function sourceLabel(src) {
  if (!src) return '';
  const s = String(src);
  if (/^esp-?32$/i.test(s)) return 'Diaginov';
  if (/^esp-?32-bridge/i.test(s)) return 'Diaginov (pont)';
  return s.replace(/esp-?32/gi, 'Diaginov');
}
