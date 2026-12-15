// Pruebas de la lógica de la extensión (extension/comun.js) sin navegador: node scripts/probar-extension.mjs
// Los datos se simulan con un chrome.storage.local en memoria.
import assert from 'node:assert/strict';

const memoria = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => (typeof k === 'string' ? (k in memoria ? { [k]: structuredClone(memoria[k]) } : {}) : Object.fromEntries(k.filter((x) => x in memoria).map((x) => [x, structuredClone(memoria[x])]))),
  set: async (o) => { for (const [k, v] of Object.entries(o)) memoria[k] = structuredClone(v); }
} } };
await import('../extension/comun.js');
const GS = globalThis.GS;

let n = 0; const t = async (nombre, f) => { await f(); n++; console.log('ok  ' + nombre); };
const limpiar = () => { for (const k of Object.keys(memoria)) delete memoria[k]; };

await t('teléfonos', () => {
  assert.equal(GS.normalizarTelefono('11 5555-1234'), '5491155551234'); assert.equal(GS.normalizarTelefono('011 15 5555-1234'), '5491155551234');
  assert.equal(GS.normalizarTelefono('+54 9 11 5555-1234'), '5491155551234'); assert.equal(GS.normalizarTelefono('351 555 1234'), '5493515551234'); assert.equal(GS.normalizarTelefono('abc'), '');
  assert.equal(GS.telefonoDelTitulo('+54 9 11 2233-4455'), '5491122334455'); assert.equal(GS.telefonoDelTitulo('Marcela Rossi'), '');
});
await t('plantilla con y sin nombre', () => {
  assert.equal(GS.aplicarPlantilla('Hola {nombre}, ¿cómo va?', { nombre: 'marcela rossi' }), 'Hola Marcela, ¿cómo va?');
  assert.equal(GS.aplicarPlantilla('Hola {nombre}, ¿cómo va?', { nombre: '' }), 'Hola, ¿cómo va?'); assert.equal(GS.aplicarPlantilla('¡Hola {nombre}! ¿Todo bien?', { nombre: '+54 9 11' }), '¡Hola! ¿Todo bien?');
});
await t('link de WhatsApp', () => assert.equal(GS.linkWhatsApp('5491122334455', 'Hola Ana'), 'https://web.whatsapp.com/send?phone=5491122334455&text=Hola%20Ana'));
await t('fechas de Argentina', () => {
  assert.equal(GS.diaAR(Date.parse('2026-12-14T02:30:00Z')), '2026-12-13'); assert.equal(GS.horaAR(Date.parse('2026-12-14T13:30:00Z')), '10:30');
  assert.equal(GS.instanteAR('2026-12-14', '10:30'), Date.parse('2026-12-14T13:30:00Z'));
  assert.equal(GS.enHorarioHabil(Date.parse('2026-12-14T15:00:00Z')), true);  // lunes 12:00
  assert.equal(GS.enHorarioHabil(Date.parse('2026-12-13T15:00:00Z')), false); // domingo
  assert.equal(GS.enHorarioHabil(Date.parse('2026-12-14T01:00:00Z')), false); // domingo 22:00 AR
  assert.equal(GS.enHorarioHabil(Date.parse('2026-12-14T23:30:00Z')), false); // lunes 20:30 AR
});

const ahora = Date.parse('2026-12-14T15:00:00Z');
const c = (id, o) => ({ id, telefono: `54911${id.padStart(7, '1')}`, nombre: id, etapa: 'cotizado', contesto: null, noEscribir: false, ultimoContacto: null, creado: Date.parse('2026-10-01T12:00:00Z'), ...o });
const lista = [
  c('a', { contesto: true, ultimoContacto: Date.parse('2026-11-01T12:00:00Z') }), c('b', { contesto: true, ultimoContacto: Date.parse('2026-10-01T12:00:00Z') }),
  c('c', { contesto: true, ultimoContacto: Date.parse('2026-12-13T12:00:00Z') }), c('d', { contesto: true, noEscribir: true }), c('e', { contesto: true, etapa: 'ganado' }),
  c('f', { contesto: false, etapa: 'nuevo', ultimoContacto: Date.parse('2026-11-20T12:00:00Z') }), c('g', { contesto: false, etapa: 'perdido' }),
  c('h', { creado: Date.parse('2026-11-10T12:00:00Z'), etapa: 'nuevo' }), c('i', { contesto: true, telefono: null })
];
await t('grupos de campaña', () => {
  assert.deepEqual(GS.elegibles(lista, 'contestaron_no_cerraron', ahora).map((x) => x.id), ['b', 'a']);
  assert.deepEqual(GS.elegibles(lista, 'no_contestaron', ahora).map((x) => x.id), ['f']);
  assert.deepEqual(GS.elegibles(lista, 'mes_pasado', ahora).map((x) => x.id), ['h']);
  assert.deepEqual(GS.contarPorGrupo(lista, ahora), { mes_pasado: 1, no_contestaron: 1, contestaron_no_cerraron: 2 });
});
await t('cupo y variantes', () => {
  const envios = [{ at: Date.parse('2026-12-14T12:00:00Z') }, { at: Date.parse('2026-12-13T14:00:00Z') }, { at: Date.parse('2026-12-14T02:00:00Z') }];
  assert.deepEqual(GS.cupoDelDia(envios, 30, ahora), { hechos: 1, tope: 30, quedan: 29 });
  assert.equal(GS.varianteQueToca(['uno', 'dos', 'tres'], 4).texto, 'dos'); assert.equal(GS.varianteQueToca([' '], 1), null);
});
await t('agenda: clasificar y calendario', () => {
  const ag = [{ id: '1', cuando: Date.parse('2026-12-14T14:00:00Z'), estado: 'pendiente' }, { id: '2', cuando: Date.parse('2026-12-14T20:00:00Z'), estado: 'pendiente' }, { id: '3', cuando: Date.parse('2026-12-15T13:00:00Z'), estado: 'pendiente' }, { id: '4', cuando: Date.parse('2026-12-14T13:00:00Z'), estado: 'hecho' }];
  const r = GS.clasificarAgenda(ag, ahora); assert.deepEqual([r.vencidos.length, r.paraHoy.length, r.despues.length], [1, 1, 1]);
  assert.equal(Object.keys(GS.agendaPorDia(ag)).length, 2);
  const s = GS.semanasDelMes(2026, 11); assert.equal(s[0][1], '2026-12-01'); assert.equal(s.flat().filter(Boolean).length, 31);
  assert.equal(GS.cuandoLindo(Date.parse('2026-12-14T20:30:00Z'), ahora), 'hoy 17:30'); assert.equal(GS.cuandoLindo(Date.parse('2026-12-15T13:00:00Z'), ahora), 'mañana 10:00');
});

await t('datos: guardar, reconocer por teléfono o nombre y no duplicar', async () => {
  limpiar();
  const a = await GS.DB.guardarContacto({ nombre: 'Marcela', telefono: null });
  const b = await GS.DB.guardarContacto({ nombre: 'marcela', telefono: null }); assert.equal(a.id, b.id);          // mismo nombre sin teléfono = el mismo
  const c1 = await GS.DB.guardarContacto({ id: a.id, telefono: '5491155551234', etapa: 'cotizado' }); assert.equal(c1.id, a.id); assert.equal(c1.telefono, '5491155551234');
  const d = await GS.DB.guardarContacto({ nombre: 'Otra', telefono: '5491155551234' }); assert.equal(d.id, a.id); // mismo teléfono = el mismo
  assert.equal((await GS.DB.contactos()).length, 1);
});
await t('datos: importar lista', async () => {
  limpiar();
  const r = await GS.DB.importarLista('Marcela Rossi, 11 2233 4455\n351 555 1234\nJulián;+54 9 11 5566-7788\nabc\n11 2233 4455');
  assert.deepEqual(r, { creados: 3, repetidos: 1, invalidos: 1 });
});
await t('datos: agenda y borrar contacto', async () => {
  limpiar();
  const c1 = await GS.DB.guardarContacto({ nombre: 'Ana', telefono: '5491122223333' });
  const a = await GS.DB.programar({ contactoId: c1.id, cuando: ahora, mensaje: ' Hola {nombre} ' }); assert.equal(a.mensaje, 'Hola {nombre}');
  await GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }); assert.equal((await GS.DB.agenda())[0].estado, 'hecho');
  await GS.DB.borrarContacto(c1.id); assert.equal((await GS.DB.agenda()).length, 0);
});
await t('datos: registrar envío respeta el cupo y marca el último contacto', async () => {
  limpiar();
  const c1 = await GS.DB.guardarContacto({ nombre: 'Ana', telefono: '5491122223333' });
  await GS.DB.guardarConfig({ variantes: ['x'], tope: 2, pausa: 0 });
  assert.equal((await GS.DB.registrarEnvio({ contactoId: c1.id, grupo: 'g', variante: 0 })).ok, true);
  assert.equal((await GS.DB.registrarEnvio({ contactoId: c1.id })).ok, true);
  assert.match((await GS.DB.registrarEnvio({ contactoId: c1.id })).error, /Ya hiciste los 2/);
  assert.ok((await GS.DB.contactos())[0].ultimoContacto > 0);
});
await t('datos: respaldo exporta e importa y rechaza archivos ajenos', async () => {
  limpiar();
  await GS.DB.guardarContacto({ nombre: 'Ana', telefono: '5491122223333' }); const resp = await GS.DB.exportar(); limpiar();
  assert.equal((await GS.DB.importarRespaldo(resp)).ok, true); assert.equal((await GS.DB.contactos()).length, 1);
  assert.ok((await GS.DB.importarRespaldo({ foo: 1 })).error);
});
await t('datos: escrituras seguidas no se pisan', async () => {
  limpiar();
  await Promise.all(Array.from({ length: 20 }, (_, i) => GS.DB.guardarContacto({ nombre: `N${i}`, telefono: `54911555500${String(i).padStart(2, '0')}` })));
  assert.equal((await GS.DB.contactos()).length, 20);
});
await t('fechas rápidas: mañana, en 3 días, el lunes y cómo se muestran', () => {
  assert.equal(GS.enDias(1), GS.instanteAR(GS.sumarDias(GS.diaAR(), 1), '10:00'));
  const lunes = GS.proximoLunes(); assert.equal(GS.diaSemanaAR(lunes), 1); assert.ok(lunes > Date.now()); assert.ok(lunes - Date.now() <= 8 * 86_400_000);
  const ahoraMs = Date.parse('2026-12-14T15:00:00Z'); // lunes 12:00 AR
  assert.equal(GS.cuandoCorto(Date.parse('2026-12-14T20:30:00Z'), ahoraMs), 'hoy 17:30'); assert.equal(GS.cuandoCorto(Date.parse('2026-12-15T13:00:00Z'), ahoraMs), 'mañana'); assert.equal(GS.cuandoCorto(Date.parse('2026-12-18T13:00:00Z'), ahoraMs), 'vie 18');
});
await t('"¿Cómo terminó?": cambia etapa y deja un solo aviso', async () => {
  limpiar();
  const c1 = await GS.DB.guardarContacto({ nombre: 'Ana', telefono: '5491122223333' });
  await GS.DB.programar({ contactoId: c1.id, cuando: Date.now() + 1000, mensaje: 'viejo' });
  let c2 = await GS.DB.aplicarResultado(c1.id, 'lo_piensa'); assert.equal(c2.etapa, 'cotizado'); assert.equal(c2.contesto, true); assert.equal(c2.resultado, 'lo_piensa');
  let ag = await GS.DB.agenda(); assert.equal(ag.length, 1); assert.equal(ag[0].cuando, GS.enDias(2)); assert.equal(ag[0].estado, 'pendiente');
  c2 = await GS.DB.aplicarResultado(c1.id, 'no_contesto'); assert.equal(c2.contesto, false); assert.equal(c2.etapa, 'cotizado'); ag = await GS.DB.agenda(); assert.equal(ag.length, 1); assert.equal(ag[0].cuando, GS.enDias(3));
  c2 = await GS.DB.aplicarResultado(c1.id, 'no_le_interesa'); assert.equal(c2.etapa, 'perdido'); assert.equal(c2.noEscribir, true); assert.equal((await GS.DB.agenda()).length, 0);
  c2 = await GS.DB.aplicarResultado(c1.id, 'compro'); assert.equal(c2.etapa, 'ganado'); assert.equal(await GS.DB.aplicarResultado(c1.id, 'inexistente'), null);
});
console.log(`\n${n} pruebas OK`);
