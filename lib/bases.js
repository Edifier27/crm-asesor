// Bases por mes y difusiones.
// · archivarVencidos: a los 30 días de entrado, el lead sale del embudo y queda en la base de su mes de entrada
//   (los que siguen activos —Por cerrar, Falta de cobro o que escribieron hace menos de 3 días— esperan).
// · procesarDifusiones: manda las plantillas de campaña en tandas, solo en horario hábil.
// · alVolverDeLaBase: si alguien de la base escribe, vuelve al embudo (o queda afuera si pidió no recibir más).
import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { enviarMensaje } from '@/lib/whatsapp/enviar';
import { enHorarioHabil, HORARIO } from '@/lib/horario';
import { COLUMNAS_60, mesDe, nombreMes } from '@/lib/formato';
import { configDe } from '@/lib/config-cuenta';

const DIAS_EN_EMBUDO = 30;
// Por cerrar y Falta de cobro siguen activos; las columnas de 60 días esperan ahí su campaña (no van a la base del mes)
// Auditoría médica tampoco: espera en su columna y nunca entra en una campaña
const ACTIVAS = ['Por cerrar', 'Falta de cobro', 'Auditoría médica', ...COLUMNAS_60];
const TANDA = 40;
// Incluye los botones de las plantillas ("No, gracias", "No me interesa")
const NO_ME_INTERESA = /\b(no me interesa|no quiero|no,? gracias|no molest|baja|stop|no me escrib|dej[aá] de escrib)/i;

async function nota(supabase, conversacionId, texto) {
  await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', texto, estado: 'enviado' });
}

export async function archivarVencidos(supabase = createAdminClient()) {
  const limite = new Date(Date.now() - DIAS_EN_EMBUDO * 86_400_000).toISOString();
  const { data, error } = await supabase.from('conversaciones')
    .select('id, ventana_expira_at, fecha_acordada, contacto:contactos!inner(creado_at, etapa:etapas(nombre))')
    .is('archivada_at', null).is('importante_at', null) // Importante no pasa a la base: lo sigue el asesor
    .lt('contacto.creado_at', limite).limit(200);
  if (error) throw new Error(error.message);
  // Si escribió hace menos de 3 días (la ventana de 24 h vence después de hace 48 h), sigue en el embudo
  const charlando = (c) => c.ventana_expira_at && new Date(c.ventana_expira_at).getTime() > Date.now() - 48 * 3_600_000;
  // Le escribimos el día acordado hace menos de 7 días: sigue en el embudo para ver si contesta
  const recienAcordado = (c) => c.fecha_acordada && new Date(c.fecha_acordada) <= new Date() && new Date(c.fecha_acordada).getTime() > Date.now() - 7 * 86_400_000;
  const aArchivar = (data ?? []).filter((c) => !ACTIVAS.includes(c.contacto?.etapa?.nombre) && !charlando(c) && !recienAcordado(c));
  for (const c of aArchivar) {
    const ganado = c.contacto?.etapa?.nombre === 'Ganado';
    // Con una fecha acordada por delante pasa a la base igual, pero ese día le escribimos (no se borra el seguimiento)
    const esperaFecha = c.fecha_acordada && new Date(c.fecha_acordada) > new Date();
    await supabase.from('conversaciones').update({
      archivada_at: new Date().toISOString(), modo: 'pausada',
      ...(esperaFecha ? {} : { seguimiento_at: null, seguimiento_motivo: null, seguimiento_cadencia: null, seguimientos_sin_respuesta: 0 })
    }).eq('id', c.id);
    await nota(supabase, c.id, ganado
      ? 'Cumplió 30 días: pasó a Clientes.'
      : `Cumplió 30 días sin cerrar: pasó a la base de ${nombreMes(mesDe(c.contacto.creado_at))}.`);
  }
  return aArchivar.length;
}

// Comienzo del día de hoy en Argentina (para el tope diario de cada difusión)
const inicioDelDia = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())}T00:00:00-03:00`).toISOString();

/** Cuántos le toca mandar ahora a una difusión: su tanda, sin pasarse del tope del día (Darío, 14-oct-2026: de a poco). */
async function cupoDe(supabase, d) {
  if (d.desde && new Date(d.desde) > new Date()) return 0;           // todavía no arranca
  if (d.plantilla && d.plantilla.activa === false) return 0;          // la plantilla no está aprobada: espera
  const tanda = d.por_tanda ?? TANDA;
  if (!d.por_dia) return tanda;
  const hoy = inicioDelDia();
  const [{ count: deHoy }, { count: antes }] = await Promise.all([
    supabase.from('difusion_envios').select('contacto_id', { count: 'exact', head: true }).eq('difusion_id', d.id).in('estado', ['enviado', 'error']).gte('enviado_at', hoy),
    supabase.from('difusion_envios').select('contacto_id', { count: 'exact', head: true }).eq('difusion_id', d.id).in('estado', ['enviado', 'error']).lt('enviado_at', hoy)
  ]);
  const tope = antes ? d.por_dia : (d.por_dia_inicial ?? d.por_dia);
  return Math.max(0, Math.min(tanda, tope - (deHoy ?? 0)));
}

// Las campañas salen de lunes a viernes de 9 a 18 (Darío, 15-dic-2026; antes de 10 a 17 desde el 19-oct-2026: a las 8 o a las 20 no contesta nadie)
const CAMPANIAS = { desde: 9, hasta: 18 };
function enHorarioDeCampania(fecha = new Date()) {
  const p = new Date(fecha.getTime() - 3 * 3_600_000);
  return HORARIO.dias.includes(p.getUTCDay()) && p.getUTCHours() >= CAMPANIAS.desde && p.getUTCHours() < CAMPANIAS.hasta;
}
// Etapas de la base: a esos sí les llega la campaña. Un lead que está en el embudo (cotizado, en conversación, etc.)
// tiene su propio seguimiento: no recibe la promo de la base (Darío, 19-oct-2026: "hace un tiempo hablamos, 15%" a cotizados)
// Las columnas de 60 días también, pero recién cuando se cumplen los 60 días (contactos.campania_desde).
const ETAPAS_DE_BASE = ['Kommo (importados)', ...COLUMNAS_60];

export async function procesarDifusiones(supabase = createAdminClient()) {
  if (!enHorarioDeCampania()) return { enviados: 0, motivo: 'fuera del horario de campañas (lun a vie de 9 a 18)' };
  // Difusiones con envíos pendientes; cada una manda lo que le toca (tanda y tope del día)
  const { data: conPendientes, error } = await supabase.from('difusion_envios').select('difusion_id').eq('estado', 'pendiente').limit(1000);
  if (error) throw new Error(error.message);
  const ids = [...new Set((conPendientes ?? []).map((e) => e.difusion_id))];
  if (!ids.length) return { enviados: 0 };
  const { data: difusiones } = await supabase.from('difusiones').select('id, plantilla_id, desde, por_tanda, por_dia_inicial, por_dia, plantilla:plantillas(activa)').in('id', ids);
  let enviados = 0;
  for (const d of difusiones ?? []) {
    const cupo = await cupoDe(supabase, d);
    if (!cupo) continue;
    const { data: pendientes } = await supabase.from('difusion_envios')
      .select('difusion_id, contacto_id, contacto:contactos(no_campanas, campania_desde, etapa:etapas(nombre), conversacion:conversaciones(id, archivada_at, ia_bloqueada))')
      .eq('difusion_id', d.id).eq('estado', 'pendiente').limit(cupo);
    for (const e of pendientes ?? []) {
      const clave = { difusion_id: e.difusion_id, contacto_id: e.contacto_id };
      const conv = Array.isArray(e.contacto?.conversacion) ? e.contacto.conversacion[0] : e.contacto?.conversacion;
      // Reclamar el envío para que dos corridas no lo manden dos veces
      const { data: tomado } = await supabase.from('difusion_envios').update({ estado: 'enviado', enviado_at: new Date().toISOString() })
        .match(clave).eq('estado', 'pendiente').select('contacto_id');
      if (!tomado?.length) continue;
      // Perdido y Ganado no reciben campañas (Darío, 14-oct-2026: la IA no toca esas bandejas)
      const enElEmbudo = conv && !conv.archivada_at && !ETAPAS_DE_BASE.includes(e.contacto?.etapa?.nombre);
      // Sin IA o en Importante: tampoco campañas
      // Columna de 60 días: antes de cumplirlos no le llega nada (a quien no contesta, no más de 3 mensajes en el mes)
      const esperando = e.contacto?.campania_desde && new Date(e.contacto.campania_desde) > new Date();
      // Auditoría médica: nunca una campaña, aunque haya quedado en la lista (Darío, 20-oct-2026)
      if (e.contacto?.no_campanas || !conv || conv.ia_bloqueada || enElEmbudo || esperando || ['Perdido', 'Ganado', 'Auditoría médica'].includes(e.contacto?.etapa?.nombre)) {
        await supabase.from('difusion_envios').update({ estado: 'omitido', enviado_at: null }).match(clave);
        continue;
      }
      const r = await enviarMensaje({ conversacionId: conv.id, tipo: 'plantilla', plantillaId: d.plantilla_id, autor: 'ia' })
        .catch((err) => ({ error: err.message }));
      if (r?.error) await supabase.from('difusion_envios').update({ estado: 'error', error: String(r.error).slice(0, 300) }).match(clave);
      else enviados++;
      // El envío no saca la conversación de la base: sigue pausada hasta que responda
      await supabase.from('conversaciones').update({ modo: 'pausada' }).eq('id', conv.id).not('archivada_at', 'is', null);
    }
  }
  return { enviados };
}

/**
 * Un lead de la base escribió. Devuelve true si pidió no recibir más (queda en la base, sin respuesta).
 * Si no, vuelve al embudo: los clientes a Mis chats; el resto a la IA (o al asesor si la IA está apagada).
 */
export async function alVolverDeLaBase(supabase, conversacionId, texto) {
  const { data: conv } = await supabase.from('conversaciones')
    .select('id, archivada_at, cuenta, contacto:contactos(id, etapa:etapas(nombre))').eq('id', conversacionId).single();
  if (!conv?.archivada_at) return false;
  const contacto = conv.contacto;

  // ¿Respondió a una difusión?
  const { data: envio } = await supabase.from('difusion_envios')
    .select('difusion_id, difusion:difusiones(mes)').eq('contacto_id', contacto.id).eq('estado', 'enviado').is('respondio_at', null)
    .order('enviado_at', { ascending: false }).limit(1).maybeSingle();
  if (envio) await supabase.from('difusion_envios').update({ respondio_at: new Date().toISOString() }).match({ difusion_id: envio.difusion_id, contacto_id: contacto.id });

  if (NO_ME_INTERESA.test(texto ?? '') || /^\s*no[\s.!]*$/i.test(texto ?? '')) {
    await supabase.from('contactos').update({ no_campanas: true }).eq('id', contacto.id);
    await nota(supabase, conversacionId, 'Pidió no recibir más mensajes: queda en la base y no entra en próximas difusiones.');
    return true;
  }

  const ganado = contacto.etapa?.nombre === 'Ganado';
  const config = await configDe(supabase, conv.cuenta, 'activo');
  if (!ganado) {
    const cambios = { temperatura: 'tibio', motivo_perdida: null };
    if (contacto.etapa?.nombre === 'Perdido') {
      const { data: etapa } = await supabase.from('etapas').select('id').eq('nombre', 'En conversación').single();
      if (etapa) cambios.etapa_id = etapa.id;
    }
    await supabase.from('contactos').update(cambios).eq('id', contacto.id);
  }
  await supabase.from('conversaciones').update({
    archivada_at: null, modo: ganado || !config?.activo ? 'humano' : 'ia',
    ...(ganado ? { seguimiento_responsable: 'asesor', seguimiento_at: new Date().toISOString(), seguimiento_motivo: 'Cliente escribió' } : {})
  }).eq('id', conversacionId);

  if (envio) {
    const rotulo = `Campaña ${nombreMes(envio.difusion.mes).split(' ')[0]}`;
    let { data: tag } = await supabase.from('etiquetas').select('id').eq('cuenta', conv.cuenta).eq('nombre', rotulo).maybeSingle();
    if (!tag) ({ data: tag } = await supabase.from('etiquetas').insert({ nombre: rotulo, color: '#7C3AED', cuenta: conv.cuenta }).select('id').single());
    if (tag) await supabase.from('contacto_etiquetas').upsert({ contacto_id: contacto.id, etiqueta_id: tag.id }, { onConflict: 'contacto_id,etiqueta_id', ignoreDuplicates: true });
  }
  await nota(supabase, conversacionId, envio
    ? `Respondió a la difusión de la base de ${nombreMes(envio.difusion.mes)}: volvió al embudo.`
    : 'Escribió desde la base: volvió al embudo.');
  return false;
}

// "Sí" a una campaña (botón "Si, cotizame" / "Si, pasame el valor" o un "sí" escrito)
const DIJO_QUE_SI = /^\s*s[ií]\b/i;

/**
 * Respondió a una campaña un contacto que esperaba fuera del embudo sin estar archivado (los traídos de Kommo:
 * modo pausada). Si dijo que sí y la IA de la cuenta está en automático, el chat pasa a la IA: le pide las edades y si
 * es particular o con recibo y se lo pasa al asesor para que cotice (Darío, 16-oct-2026). Cualquier otra respuesta
 * ("Ya tengo prepaga", un texto) sigue yendo a Mis chats. Devuelve true si el chat quedó para la IA.
 */
export async function alResponderCampania(supabase, conversacionId, texto) {
  const { data: conv } = await supabase.from('conversaciones')
    .select('modo, archivada_at, cuenta, contacto_id, contacto:contactos(etapa:etapas(nombre))').eq('id', conversacionId).single();
  if (!conv || conv.archivada_at) return false;
  const hace7dias = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: envio } = await supabase.from('difusion_envios').select('difusion_id')
    .eq('contacto_id', conv.contacto_id).eq('estado', 'enviado').is('respondio_at', null).gte('enviado_at', hace7dias)
    .order('enviado_at', { ascending: false }).limit(1).maybeSingle();
  if (!envio) return false;
  await supabase.from('difusion_envios').update({ respondio_at: new Date().toISOString() }).match({ difusion_id: envio.difusion_id, contacto_id: conv.contacto_id });
  if (conv.modo !== 'pausada' || !DIJO_QUE_SI.test(texto ?? '') || ['Perdido', 'Ganado'].includes(conv.contacto?.etapa?.nombre)) return false;
  const config = await configDe(supabase, conv.cuenta, 'activo, modo_ia');
  if (!config?.activo || config.modo_ia !== 'automatico') return false;
  await supabase.from('conversaciones').update({ modo: 'ia' }).eq('id', conversacionId);
  return true;
}
