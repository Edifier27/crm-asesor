// Pruebas de lib/gestion.js (sin red ni base): node scripts/probar-gestion.mjs
import assert from 'node:assert/strict';
import { leerLineas } from '../lib/gestion-importar.js';
import { aplicarPlantilla, primerNombre, linkWhatsApp, elegibles, cupoDelDia, varianteQueToca, diaAR, instanteAR, horaAR, semanasDelMes, cuandoLindo, clasificarAgenda, agendaPorDia, alarmasPorAvisar, sumarDias, contarPorGrupo } from '../lib/gestion.js';

let n = 0; const t = (nombre, f) => { f(); n++; console.log('ok  ' + nombre); };

t('primer nombre', () => { assert.equal(primerNombre('MARCELA ROSSI'), 'Marcela'); assert.equal(primerNombre('  juan  carlos'), 'Juan'); assert.equal(primerNombre(''), ''); assert.equal(primerNombre(null), ''); assert.equal(primerNombre('5491122'), ''); });
t('plantilla con nombre', () => assert.equal(aplicarPlantilla('Hola {nombre}, ¿pudiste ver el plan?', { nombre: 'marcela rossi' }), 'Hola Marcela, ¿pudiste ver el plan?'));
t('plantilla sin nombre queda limpia', () => { assert.equal(aplicarPlantilla('Hola {nombre}, ¿pudiste ver el plan?', { nombre: '' }), 'Hola, ¿pudiste ver el plan?'); assert.equal(aplicarPlantilla('¡Hola {nombre}! ¿Cómo va?', {}), '¡Hola! ¿Cómo va?'); });
t('plantilla con el nombre al principio', () => assert.equal(aplicarPlantilla('{nombre}, te escribo por el plan', { nombre: 'ana' }), 'Ana, te escribo por el plan'));
t('link de WhatsApp', () => { assert.equal(linkWhatsApp('5491122334455', 'Hola Ana, ¿cómo estás?'), 'https://web.whatsapp.com/send?phone=5491122334455&text=Hola%20Ana%2C%20%C2%BFc%C3%B3mo%20estás%3F'.replace('estás', 'est%C3%A1s')); assert.equal(linkWhatsApp('+54 9 11 2233-4455'), 'https://web.whatsapp.com/send?phone=5491122334455'); });
t('día en Argentina', () => { assert.equal(diaAR('2026-12-14T02:30:00Z'), '2026-12-13'); assert.equal(diaAR('2026-12-14T03:00:00Z'), '2026-12-14'); assert.equal(horaAR('2026-12-14T13:30:00Z'), '10:30'); assert.equal(instanteAR('2026-12-14', '10:30').toISOString(), '2026-12-14T13:30:00.000Z'); assert.equal(sumarDias('2026-12-31', 1), '2027-01-01'); });
t('semanas de diciembre 2026 (arranca martes)', () => { const s = semanasDelMes(2026, 11); assert.equal(s[0][0], null); assert.equal(s[0][1], '2026-12-01'); assert.equal(s.at(-1).at(-1) === null || s.at(-1).at(-1) === '2026-12-31', true); assert.equal(s.flat().filter(Boolean).length, 31); assert.ok(s.every((w) => w.length === 7)); });
t('cuando lindo', () => { const ahora = new Date('2026-12-14T15:00:00Z'); assert.equal(cuandoLindo('2026-12-14T20:30:00Z', ahora), 'hoy 17:30'); assert.equal(cuandoLindo('2026-12-15T13:00:00Z', ahora), 'mañana 10:00'); assert.match(cuandoLindo('2026-12-18T13:00:00Z', ahora), /^vie 18 dic 10:00$/); });

const ahora = new Date('2026-12-14T15:00:00Z');
const c = (o) => ({ id: o.id, creado_at: '2026-10-01T12:00:00Z', etapa: 'cotizado', no_escribir: false, ultimo_contacto: null, contesto: null, ...o });
const lista = [
  c({ id: 'a', contesto: true, ultimo_contacto: '2026-11-01T12:00:00Z' }),
  c({ id: 'b', contesto: true, ultimo_contacto: '2026-10-01T12:00:00Z' }),
  c({ id: 'c', contesto: true, ultimo_contacto: '2026-12-13T12:00:00Z' }),  // hace menos de 3 días
  c({ id: 'd', contesto: true, no_escribir: true }),
  c({ id: 'e', contesto: true, etapa: 'ganado' }),
  c({ id: 'f', contesto: false, etapa: 'nuevo', ultimo_contacto: '2026-11-20T12:00:00Z' }),
  c({ id: 'g', contesto: false, etapa: 'perdido' }),
  c({ id: 'h', creado_at: '2026-11-10T12:00:00Z', etapa: 'nuevo' }),
  c({ id: 'i', creado_at: '2026-10-10T12:00:00Z', etapa: 'nuevo' })
];
t('contestaron y no cerraron: sin ganados, sin no_escribir, sin los de hace poco, los más viejos primero', () => assert.deepEqual(elegibles(lista, 'contestaron_no_cerraron', ahora).map((x) => x.id), ['b', 'a']));
t('no contestaron', () => assert.deepEqual(elegibles(lista, 'no_contestaron', ahora).map((x) => x.id), ['f']));
t('mes pasado (noviembre) por fecha de carga', () => assert.deepEqual(elegibles(lista, 'mes_pasado', ahora).map((x) => x.id), ['h']));
t('mes pasado en enero mira diciembre', () => assert.deepEqual(elegibles([c({ id: 'x', creado_at: '2026-12-20T12:00:00Z' }), c({ id: 'y', creado_at: '2026-11-20T12:00:00Z' })], 'mes_pasado', new Date('2027-01-05T15:00:00Z')).map((x) => x.id), ['x']));
t('contar por grupo', () => assert.deepEqual(contarPorGrupo(lista, ahora), { mes_pasado: 1, no_contestaron: 1, contestaron_no_cerraron: 2 }));
t('cupo del día cuenta solo hoy (Argentina)', () => { const envios = [{ enviado_at: '2026-12-14T12:00:00Z' }, { enviado_at: '2026-12-14T14:00:00Z' }, { enviado_at: '2026-12-13T14:00:00Z' }, { enviado_at: '2026-12-14T02:00:00Z' }]; assert.deepEqual(cupoDelDia(envios, 30, ahora), { hechos: 2, tope: 30, quedan: 28 }); assert.equal(cupoDelDia(Array(35).fill({ enviado_at: '2026-12-14T12:00:00Z' }), 30, ahora).quedan, 0); });
t('variantes rotan', () => { const v = ['uno', 'dos', 'tres']; assert.equal(varianteQueToca(v, 0).texto, 'uno'); assert.equal(varianteQueToca(v, 4).texto, 'dos'); assert.equal(varianteQueToca([' ', ''], 3), null); assert.equal(varianteQueToca(undefined, 1), null); });

const ag = [
  { id: '1', cuando: '2026-12-14T14:00:00Z', estado: 'pendiente' },   // vencido (11:00 AR)
  { id: '2', cuando: '2026-12-14T20:00:00Z', estado: 'pendiente' },   // hoy 17:00
  { id: '3', cuando: '2026-12-15T13:00:00Z', estado: 'pendiente' },   // mañana
  { id: '4', cuando: '2026-12-14T13:00:00Z', estado: 'hecho' },
  { id: '5', cuando: '2026-12-14T12:00:00Z', estado: 'cancelado' }
];
t('clasificar agenda', () => { const r = clasificarAgenda(ag, ahora); assert.deepEqual(r.vencidos.map((x) => x.id), ['1']); assert.deepEqual(r.paraHoy.map((x) => x.id), ['2']); assert.deepEqual(r.despues.map((x) => x.id), ['3']); });
t('agenda por día', () => { const p = agendaPorDia(ag); assert.deepEqual(Object.keys(p).sort(), ['2026-12-14', '2026-12-15']); assert.equal(p['2026-12-14'].length, 4); });
t('alarmas: solo vencidas y no avisadas', () => { assert.deepEqual(alarmasPorAvisar(ag, new Set(), ahora).map((x) => x.id), ['1']); assert.deepEqual(alarmasPorAvisar(ag, new Set(['1']), ahora), []); });

t('importar: nombre y teléfono, solo teléfono, separadores y basura', () => {
  const r = leerLineas('Marcela Rossi, 11 2233 4455\n351 555 1234\nJulián;+54 9 11 5566-7788\n\nabc\n123');
  assert.deepEqual(r.filas.map((f) => f.telefono), ['5491122334455', '5493515551234', '5491155667788']);
  assert.deepEqual(r.filas.map((f) => f.nombre), ['Marcela Rossi', null, 'Julián']);
  assert.equal(r.invalidos, 2);
});

console.log(`\n${n} pruebas OK`);
