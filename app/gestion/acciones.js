'use server';

import { createClient, usuarioActual } from '@/lib/supabase/server';
import { normalizarTelefono } from '@/lib/telefono';
import { ZONAS, CAMPANIAS, cotizar, edadCotizable, EDAD_MAX_HIJO, miembrosDesdeRelevamiento } from '@/lib/cotizador';
import { cupoDelDia, ETAPAS } from '@/lib/gestion';
import { leerLineas } from '@/lib/gestion-importar';

// Gestión (14-dic-2026): lo que hace cada botón. Nada de acá manda un mensaje: solo guarda, programa y registra.
// Cada cuenta ve solo lo suyo (RLS); la cuenta se completa sola en la base.

async function sesion() {
  const supabase = await createClient();
  const user = await usuarioActual(supabase);
  return user ? { supabase, user } : null;
}
const SIN_SESION = { error: 'Tu sesión expiró. Volvé a ingresar.' };
const CAMPOS = ['nombre', 'integrantes', 'zona', 'situacion', 'etapa', 'notas', 'contesto', 'no_escribir'];
// Un casillero vacío no es edad 0
const edadNumero = (e) => (e === '' || e === null || e === undefined ? NaN : Number(e));
const ETAPAS_VALIDAS = ETAPAS.map((e) => e.id);

export async function crearContacto({ nombre, telefono }) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const tel = normalizarTelefono(telefono);
  if (!tel) return { error: 'El teléfono no tiene formato de celular. Probá con código de área y sin el 15.' };
  const { data: ya } = await s.supabase.from('gestion_contactos').select('id').eq('telefono', tel).maybeSingle();
  if (ya) return { ok: true, id: ya.id, yaExistia: true };
  const { data, error } = await s.supabase.from('gestion_contactos').insert({ cuenta: s.user.id, telefono: tel, nombre: String(nombre ?? '').trim() || null, origen: 'manual' }).select('id').single();
  return error ? { error: error.message } : { ok: true, id: data.id };
}

export async function importarContactos(texto) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const { filas, invalidos } = leerLineas(texto);
  if (!filas.length) return { error: invalidos ? 'Ningún teléfono tiene formato de celular.' : 'No hay nada para importar.', invalidos };
  const unicas = [...new Map(filas.map((f) => [f.telefono, f])).values()];
  const { data: existentes } = await s.supabase.from('gestion_contactos').select('telefono').in('telefono', unicas.map((f) => f.telefono));
  const ya = new Set((existentes ?? []).map((e) => e.telefono));
  const nuevas = unicas.filter((f) => !ya.has(f.telefono)).map((f) => ({ cuenta: s.user.id, telefono: f.telefono, nombre: f.nombre, origen: 'importado' }));
  if (nuevas.length) {
    const { error } = await s.supabase.from('gestion_contactos').insert(nuevas);
    if (error) return { error: error.message };
  }
  return { ok: true, creados: nuevas.length, repetidos: filas.length - nuevas.length, invalidos };
}

export async function guardarContacto(id, campos) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const cambios = Object.fromEntries(Object.entries(campos ?? {}).filter(([k]) => CAMPOS.includes(k)));
  if ('etapa' in cambios && !ETAPAS_VALIDAS.includes(cambios.etapa)) return { error: 'Etapa inválida.' };
  if ('integrantes' in cambios) {
    cambios.integrantes = (Array.isArray(cambios.integrantes) ? cambios.integrantes : [])
      .map((i) => ({ parentesco: ['titular', 'conyuge', 'hijo'].includes(i.parentesco) ? i.parentesco : 'titular', edad: edadNumero(i.edad) }))
      .filter((i) => Number.isFinite(i.edad) && i.edad >= 0 && i.edad < 100);
  }
  if ('nombre' in cambios) cambios.nombre = String(cambios.nombre ?? '').trim() || null;
  const { error } = await s.supabase.from('gestion_contactos').update({ ...cambios, actualizado_at: new Date().toISOString() }).eq('id', id);
  return error ? { error: error.message } : { ok: true };
}

export async function borrarContacto(id) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const { error } = await s.supabase.from('gestion_contactos').delete().eq('id', id);
  return error ? { error: error.message } : { ok: true };
}

export async function noEscribirMas(id) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const { error } = await s.supabase.from('gestion_contactos').update({ no_escribir: true, actualizado_at: new Date().toISOString() }).eq('id', id);
  if (!error) await s.supabase.from('gestion_agenda').update({ estado: 'cancelado' }).eq('contacto_id', id).eq('estado', 'pendiente');
  return error ? { error: error.message } : { ok: true };
}

// ---------- Agenda ----------
/** Programa a quién escribirle y cuándo, con o sin mensaje listo. cuando = ISO. */
export async function programar({ contactoId, cuando, mensaje }) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const fecha = new Date(cuando);
  if (Number.isNaN(fecha.getTime())) return { error: 'Falta el día y la hora.' };
  const { data: c } = await s.supabase.from('gestion_contactos').select('id, no_escribir').eq('id', contactoId).maybeSingle();
  if (!c) return { error: 'No encuentro el contacto.' };
  if (c.no_escribir) return { error: 'Este contacto está marcado como "no escribirle más".' };
  const { data, error } = await s.supabase.from('gestion_agenda').insert({ cuenta: s.user.id, contacto_id: contactoId, cuando: fecha.toISOString(), mensaje: String(mensaje ?? '').trim() || null }).select('id').single();
  return error ? { error: error.message } : { ok: true, id: data.id };
}

/** "Mandarle hoy": queda en Hoy ahora mismo (vencido, listo para escribirle). */
export async function mandarHoy(contactoId, mensaje) {
  return programar({ contactoId, cuando: new Date().toISOString(), mensaje });
}

export async function marcarHecho(agendaId) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const ahora = new Date().toISOString();
  const { data, error } = await s.supabase.from('gestion_agenda').update({ estado: 'hecho', hecho_at: ahora }).eq('id', agendaId).select('contacto_id').maybeSingle();
  if (error) return { error: error.message };
  if (data) await s.supabase.from('gestion_contactos').update({ ultimo_contacto: ahora }).eq('id', data.contacto_id);
  return { ok: true };
}

export async function reprogramar(agendaId, cuando) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const fecha = new Date(cuando);
  if (Number.isNaN(fecha.getTime())) return { error: 'Falta el día y la hora.' };
  const { error } = await s.supabase.from('gestion_agenda').update({ cuando: fecha.toISOString(), estado: 'pendiente', hecho_at: null }).eq('id', agendaId);
  return error ? { error: error.message } : { ok: true };
}

export async function cancelarAgenda(agendaId) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const { error } = await s.supabase.from('gestion_agenda').update({ estado: 'cancelado' }).eq('id', agendaId);
  return error ? { error: error.message } : { ok: true };
}

/** Lo pendiente que ya venció (para las alarmas). La pantalla lo pide cada minuto. */
export async function proximasAlarmas() {
  const s = await sesion(); if (!s) return [];
  const { data } = await s.supabase.from('gestion_agenda').select('id, cuando, mensaje, contacto:gestion_contactos(id, nombre, telefono)')
    .eq('estado', 'pendiente').lte('cuando', new Date().toISOString()).order('cuando').limit(20);
  return data ?? [];
}

// ---------- Campaña manual ----------
export async function guardarConfig({ variantes, tope, pausa }) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const limpias = (variantes ?? []).map((v) => String(v).trim()).filter(Boolean).slice(0, 8);
  const { error } = await s.supabase.from('gestion_config').upsert({
    cuenta: s.user.id, variantes: limpias,
    tope_diario: Math.min(200, Math.max(1, Number(tope) || 30)), pausa_seg: Math.min(600, Math.max(0, Number(pausa) || 45))
  }, { onConflict: 'cuenta' });
  return error ? { error: error.message } : { ok: true };
}

/** El asesor confirma que mandó el mensaje. Respeta el cupo del día. */
export async function registrarEnvio({ contactoId, grupo, variante }) {
  const s = await sesion(); if (!s) return SIN_SESION;
  const [{ data: cfg }, { data: envios }] = await Promise.all([
    s.supabase.from('gestion_config').select('tope_diario').maybeSingle(),
    s.supabase.from('gestion_envios').select('enviado_at').gte('enviado_at', new Date(Date.now() - 36 * 3_600_000).toISOString())
  ]);
  const cupo = cupoDelDia(envios ?? [], cfg?.tope_diario ?? 30);
  if (cupo.quedan <= 0) return { error: `Ya hiciste los ${cupo.tope} de hoy. Mañana seguís.` };
  const ahora = new Date().toISOString();
  const { error } = await s.supabase.from('gestion_envios').insert({ cuenta: s.user.id, contacto_id: contactoId, grupo: grupo ?? null, variante: Number.isInteger(variante) ? variante : null });
  if (error) return { error: error.message };
  await s.supabase.from('gestion_contactos').update({ ultimo_contacto: ahora }).eq('id', contactoId);
  return { ok: true };
}

// ---------- Cotizar (con la lista vigente; el navegador no recibe la tabla de precios, solo el resultado) ----------
export async function cotizarGestion({ zona, campania, integrantes }) {
  const s = await sesion(); if (!s) return SIN_SESION;
  if (!ZONAS.includes(zona)) return { error: 'Elegí la zona.' };
  const camp = CAMPANIAS.some((c) => c.id === campania) ? campania : 'individual50';
  const ints = (integrantes ?? []).map((i) => ({ parentesco: i.parentesco, edad: edadNumero(i.edad) })).filter((i) => Number.isFinite(i.edad) && i.edad >= 0);
  const hijoGrande = ints.find((i) => i.parentesco === 'hijo' && i.edad > EDAD_MAX_HIJO);
  if (hijoGrande) return { error: `Un hijo no puede tener más de ${EDAD_MAX_HIJO} años.` };
  const miembros = miembrosDesdeRelevamiento(ints.map((i) => ({ ...i, edad: edadCotizable(i.edad) })));
  if (!miembros.length) return { error: 'Cargá al menos una edad.' };
  const { data: lista } = await s.supabase.from('listas_precios').select('precios, tope_aportes, aumento').eq('activa', true).maybeSingle();
  if (!lista) return { error: 'No hay una lista de precios activa. Cargala en Precios.' };
  const planes = cotizar(lista, { miembros, zona, modalidad: 'directo', campania: camp });
  if (!planes.length) return { error: 'No hay precios para esa zona.' };
  return { ok: true, personas: miembros.length, planes: planes.map((p) => ({ plan: p.plan, total: p.final })) };
}
