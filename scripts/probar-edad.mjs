// Prueba de edadDesde (lib/formato.js): node scripts/probar-edad.mjs
import { edadDesde } from '../lib/formato.js';
const hoy = new Date('2026-12-02T15:00:00Z');
const casos = [
  ['1986-04-06', '40 años'],   // el del DNI de la captura
  ['1986-12-02', '40 años'],   // cumple hoy
  ['1986-12-03', '39 años'],   // cumple mañana
  ['1986-12-01', '40 años'],
  ['2025-12-02', '1 año'],
  ['2026-06-02', '6 meses'],
  ['2026-06-03', '5 meses'],
  ['2026-11-20', 'menos de 1 mes'],
  ['2027-01-01', null],        // futura
  ['1986-13-40', null],        // inválida
  ['06/04/1986', null],        // formato que no es AAAA-MM-DD
  [null, null],
  [undefined, null],
];
let fallas = 0;
for (const [f, esperado] of casos) { const r = edadDesde(f, hoy); const ok = r === esperado; if (!ok) fallas++; console.log(ok ? '✓' : '✗', String(f).padEnd(12), '->', r); }
// Cerca de la medianoche Argentina: 2-dic 01:30 UTC sigue siendo 1-dic en Argentina (UTC-3)
console.log(edadDesde('1986-12-02', new Date('2026-12-02T01:30:00Z')) === '39 años' ? '✓ medianoche AR' : '✗ medianoche AR');
process.exit(fallas ? 1 : 0);
