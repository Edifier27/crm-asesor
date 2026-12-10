// Prueba de audioDeSuZona (lib/ia/cotizar-ia.js): node scripts/probar-audio-zona.mjs
// El caso de Gabriel Van de Velde (10-dic-2026): lead de GBA, la IA mandó el audio del S2 ("Genérico interior") y cotizó el S1.
import { audioDeSuZona, planYaCotizado } from '../lib/ia/cotizar-ia.js';

const audios = [
  { id: 's1-amba', titulo: 'S1 general GABY', zona: 'AMBA', planes: ['S1'] },
  { id: 'smg02-amba', titulo: 'SMG02 general GABY', zona: 'AMBA', planes: ['SMG02'] },
  { id: 'smg20-amba', titulo: 'SMG20 general AMBA', zona: 'AMBA', planes: ['SMG20'] },
  { id: 's2-resto', titulo: 'S2 general GABY', zona: 'RESTO', planes: ['S2'] },
  { id: 'smg20-resto', titulo: 'SMG20 general interior', zona: 'RESTO', planes: ['SMG20'] },
  { id: 'smg20-todas', titulo: 'SMG20 todo el país', zona: 'todas', planes: ['SMG20'] },
  { id: 'comp-resto', titulo: 'Del SMG20 al S2', zona: 'RESTO', planes: ['SMG20', 'S2'] },
  { id: 's1-sur', titulo: 'S1 GBA Sur', zona: 'GBA_SUR', planes: ['S1'] }
];
const lead = (provincia, localidad, confirmada = true) => ({ zona: null, relevamiento: { provincia, localidad, zona_confirmada: confirmada }, cotizacion: {} });
let fallas = 0;
function caso(nombre, ctto, lista, audioId, esperado) {
  const r = audioDeSuZona(ctto, lista, audioId);
  const real = r === null ? null : r.sinAudio ? `sinAudio:${r.plan}` : r.audio.id;
  const ok = real === esperado;
  if (!ok) fallas++;
  console.log(ok ? 'OK  ' : 'FALLA', nombre.padEnd(70), '→', real, ok ? '' : `(esperaba ${esperado})`);
}
const gba = lead('GBA Sur', 'Quilmes');
const caba = lead('CABA', 'Palermo');
const santaFe = lead('Santa Fe', 'Rosario');
const interiorBA = lead('Bs.As. Interior', 'Tandil');
caso('GBA Sur: la IA elige el audio del S2 (interior) → el del S1 de su zona', gba, audios, 's2-resto', 's1-sur');
caso('CABA: elige el del S2 → el del S1 (genérico AMBA)', caba, audios, 's2-resto', 's1-amba');
caso('CABA: elige el SMG20 del interior → el SMG20 de AMBA', caba, audios, 'smg20-resto', 'smg20-amba');
caso('CABA: elige el S1 → bien, no se toca', caba, audios, 's1-amba', null);
caso('CABA: elige el SMG02 → bien, no se toca', caba, audios, 'smg02-amba', null);
caso('CABA: elige uno de todo el país → bien', caba, audios, 'smg20-todas', null);
caso('Santa Fe: elige el S1 → el del S2 (equivalente del interior)', santaFe, audios, 's1-amba', 's2-resto');
caso('Santa Fe: elige el SMG02 → el del SMG20 del interior', santaFe, audios, 'smg02-amba', 'smg20-resto');
caso('Bs.As. interior: elige el SMG20 de AMBA → el del interior', interiorBA, audios, 'smg20-amba', 'smg20-resto');
caso('Bs.As. interior: elige el S2 → bien', interiorBA, audios, 's2-resto', null);
caso('CABA: elige el comparativo SMG20/S2 (tiene el S2) → ninguno (no hay del S1)', caba, audios, 'comp-resto', 'sinAudio:SMG20 / S1');
caso('CABA: no hay audio del S1 en la biblioteca → ninguno', caba, audios.filter((a) => !a.planes.includes('S1')), 's2-resto', 'sinAudio:S1');
caso('zona sin confirmar: no se toca', lead('CABA', 'Palermo', false), audios, 's2-resto', null);
caso('audio que no es de plan: no se toca', caba, audios, 'otro', null);
// planYaCotizado: el audio de un plan ya cotizado hace poco no se repite
const cot = (plan, horas) => ({ cotizacion: { enviadas: [{ tipo: 'cotizacion', fecha: new Date(Date.now() - horas * 3_600_000).toISOString(), planes: [{ plan, final: 1 }] }] } });
const casoCot = (nombre, ctto, planes, esperado) => {
  const real = planYaCotizado(ctto, planes);
  if (real !== esperado) fallas++;
  console.log(real === esperado ? 'OK  ' : 'FALLA', nombre.padEnd(70), '→', real);
};
casoCot('cotizó el S1 hace 1 hora: el audio del S1 no se repite', cot('S1', 1), ['S1'], true);
casoCot('cotizó el S1 hace 1 hora: el del SMG20 sí puede ir', cot('S1', 1), ['SMG20'], false);
casoCot('cotizó el S1 hace 3 días: vuelve a poder', cot('S1', 72), ['S1'], false);
casoCot('sin cotizaciones: se puede', { cotizacion: {} }, ['S1'], false);
casoCot('comparativo SMG20/S2 con solo uno cotizado: se puede', cot('SMG20', 1), ['SMG20', 'S2'], false);
console.log(fallas ? `\n${fallas} FALLAS` : '\nTodo bien');
process.exit(fallas ? 1 : 0);
