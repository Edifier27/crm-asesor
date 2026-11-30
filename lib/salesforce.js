// Puente CRM ↔ Salesforce (Darío, 9-nov-2026; migración 0074). Salesforce de Swiss Medical no tiene una API para los
// asesores: lo opera un script de Tampermonkey en la compu de cada uno. El CRM deja el pedido en una cola
// (acciones_salesforce) y el script la consulta, hace los pasos en Salesforce y devuelve el N° de precarga.
// Con el DNI y ese número el CRM arma el link de alta (linkBienvenida en lib/venta.js), el mismo que ya se manda a mano.
//  · 'transicionar': el lead vino de Salesforce (tiene salesforce_id o entró por el script): se lo busca y se cotiza.
//  · 'cargar_nuevo': no vino de Salesforce (referido, web, WhatsApp): el script lo da de alta y sigue igual.
// Cada asesor tiene su clave para el script (Mi perfil); se guarda solo el hash y con ella se sabe de qué cuenta es.
import 'server-only';
import crypto from 'node:crypto';
import { linkAsociarme, linkBienvenida, mensajeAltaOnline, mensajeCobro, tipoDeModalidad } from '@/lib/venta';
import { cierreAutomatico, enviarConLink, linkDePago, tramiteDelLink } from '@/lib/cobro';
import { enHorasHabiles } from '@/lib/horario';
import { datosProvincia } from '@/lib/provincias';
import { zonaPorCaracteristica } from '@/lib/caracteristicas';
import { nombreLindo, ventaDelAlta } from '@/lib/altas-mail';

/** Los pedidos que quedaron "en curso" más de este tiempo vuelven a la cola (el script se cerró a mitad de camino). */
export const VENCE_EN_CURSO_MIN = 20;

export const hashDeClave = (clave) => crypto.createHash('sha256').update(String(clave)).digest('hex');

/** Clave nueva para el script: se muestra una sola vez y se guarda solo su hash. */
export async function generarClave(supabase, cuenta) {
  const clave = `sf_${crypto.randomBytes(24).toString('base64url')}`;
  const { error } = await supabase.from('claves_script').upsert({ cuenta, hash: hashDeClave(clave), creado_at: new Date().toISOString() }, { onConflict: 'cuenta' });
  if (error) throw new Error(error.message);
  return clave;
}

/** De quién es la clave que mandó el script, o null. */
export async function cuentaDeClave(supabase, clave) {
  if (!clave || String(clave).length < 20) return null;
  const { data } = await supabase.from('claves_script').select('cuenta').eq('hash', hashDeClave(clave)).maybeSingle();
  return data?.cuenta ?? null;
}

/** El candidato de Salesforce: "00Q" + 12 o 15 letras y números (lo que aparece en la dirección de la pestaña). */
export const idSalesforceValido = (id) => (/^00Q[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(String(id ?? '').trim()) ? String(id).trim() : null);

/** Lo que el script necesita para encontrar (o cargar) y cotizar al lead, tomado de la ficha. */
// Provincia del CRM → la de la lista de Salesforce (alta B2C). CABA, el GBA y el interior de Buenos Aires son 2 opciones
const PROVINCIA_SF = { CABA: 'Capital Federal', 'GBA Sur': 'Buenos Aires', 'GBA Norte': 'Buenos Aires', 'GBA Oeste': 'Buenos Aires',
  'GBA Noroeste': 'Buenos Aires', 'GBA (zona AMBA)': 'Buenos Aires', 'Bs.As. Interior': 'Buenos Aires' };

/** Nombres y apellido para el alta: del DNI leído (nombre completo) y el nombre que dio en el chat */
function partirNombre(nombreCompleto, nombreChat) {
  const completo = String(nombreCompleto ?? '').trim().replace(/\s+/g, ' ');
  const pila = String(nombreChat ?? '').trim().split(/\s+/)[0] ?? '';
  if (!completo) {
    const partes = String(nombreChat ?? '').trim().split(/\s+/);
    return partes.length > 1 ? { nombres: partes.slice(0, -1).join(' '), apellido: partes.at(-1) } : { nombres: partes[0] || null, apellido: null };
  }
  // DNI argentino: suele venir "APELLIDO NOMBRES" o "Nombres Apellido"; el nombre del chat dice cuál es cuál
  const palabras = completo.split(' ');
  const i = pila ? palabras.findIndex((w) => w.toLowerCase() === pila.toLowerCase()) : -1;
  if (i > 0) return { nombres: palabras.slice(i).join(' '), apellido: palabras.slice(0, i).join(' ') };
  if (i === 0) return { nombres: palabras.slice(0, -1).join(' ') || palabras[0], apellido: palabras.length > 1 ? palabras.at(-1) : null };
  return { nombres: palabras.slice(1).join(' ') || null, apellido: palabras[0] };
}

export function datosDelPedido(contacto, { dni, nombreCompleto, fechaNacimiento, domicilio } = {}) {
  const rel = contacto.relevamiento ?? {};
  const cot = contacto.cotizacion ?? {};
  const ultima = (cot.enviadas ?? []).find((e) => e.tipo === 'cotizacion');
  const modalidad = ultima?.modalidad ?? cot.modalidad ?? 'directo';
  const tel = String(contacto.telefono ?? '');
  return {
    nombre: contacto.nombre ?? null,
    telefono: tel || null,
    // Como lo carga Salesforce: característica + número, sin el 54 ni el 9 (ej. 1144556677)
    telefono_local: tel.startsWith('549') ? tel.slice(3) : tel || null,
    email: contacto.email ?? null,
    dni: String(dni ?? contacto.venta?.dni ?? '').replace(/\D/g, '') || null,
    // Del DNI (foto): para cargar el candidato y para chequear los datos que ya tiene Salesforce
    fecha_nacimiento: fechaNacimiento ?? null,
    domicilio: domicilio ?? null,
    salesforce_id: contacto.salesforce_id ?? null,
    provincia: rel.provincia ?? null,
    localidad: rel.localidad ?? null,
    zona: datosProvincia(rel.provincia)?.zona ?? contacto.zona ?? null,
    integrantes: (rel.integrantes ?? []).map((i) => ({ parentesco: i.parentesco ?? null, edad: i.edad ?? null })),
    plan: contacto.venta?.plan ?? contacto.plan_cotizado ?? ultima?.planes?.[0]?.plan ?? null,
    modalidad,
    tipo_venta: tipoDeModalidad(modalidad),
    sueldos: (cot.sueldos ?? []).map(Number).filter((n) => n > 0),
    campania: ultima?.campania ?? cot.campania ?? null,
    // Para cargarlo como candidato B2C si no vino de Salesforce (script de Ventas v0.7)
    ...(() => {
      const { nombres, apellido } = partirNombre(nombreCompleto, contacto.nombre);
      const area = zonaPorCaracteristica(tel)?.codigo ?? null;
      const nacional = tel.replace(/^549?/, '');
      return {
        nombres, apellido,
        codigo_area: area,
        // Al crear, Salesforce pide el número sin la característica (le antepone 549 + área solo)
        telefono_numero: area && nacional.startsWith(area) ? nacional.slice(area.length) : null,
        provincia_sf: PROVINCIA_SF[rel.provincia] ?? rel.provincia ?? null,
        relacion_laboral: modalidad === 'derivacion' ? 'Relación de Dependencia' : 'Particular',
        edad_titular: (rel.integrantes ?? [])[0]?.edad ?? null
      };
    })()
  };
}

/** La Oportunidad de Salesforce: "006" + 12 o 15 letras y números. */
export const idOportunidadValido = (id) => (/^006[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(String(id ?? '').trim()) ? String(id).trim() : null);

/** Vino de Salesforce: se lo transiciona. Si no, se lo carga como lead nuevo. */
export const tipoDePedido = (contacto) =>
  (contacto.salesforce_id || /^salesforce/i.test(contacto.origen_detalle ?? '') ? 'transicionar' : 'cargar_nuevo');

async function nota(supabase, conversacionId, texto) {
  if (!conversacionId) return;
  await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', estado: 'enviado', texto });
}

/**
 * El script terminó. Lo normal es que devuelva el "Link de autogestión" de la Oportunidad (manual B2C de Salesforce) y
 * el N° de trámite; si solo trae un N° de precarga, con el DNI se arma el link de bienvenida. Queda en el pedido y en la
 * venta de la ficha, listo para "Enviar al cliente". Devuelve el pedido actualizado o { error }.
 */
export async function cerrarPedido(supabase, accion, { precarga, dni, link, salesforceId, oportunidad }) {
  const numero = String(precarga ?? '').replace(/\D/g, '');
  const documento = String(dni ?? accion.datos?.dni ?? '').replace(/\D/g, '');
  const final = linkAsociarme(link) ?? linkBienvenida(documento, numero);
  if (!final) return { error: 'Falta el link de autogestión (o el N° de precarga y el DNI) para el link de alta.' };
  const { data, error } = await supabase.from('acciones_salesforce').update({
    estado: 'listo', precarga: numero || null, link: final, error: null, terminado_at: new Date().toISOString(),
    datos: { ...accion.datos, ...(documento ? { dni: documento } : {}) }
  }).eq('id', accion.id).select().single();
  if (error) return { error: error.message };
  const { data: contacto } = await supabase.from('contactos').select('venta').eq('id', accion.contacto_id).maybeSingle();
  await supabase.from('contactos').update({
    // El N° de precarga solo si el link se armó con él (bienvenida); el de trámite de la cotización queda en el pedido
    venta: { ...(contacto?.venta ?? {}), ...(documento ? { dni: documento } : {}), ...(numero && !linkAsociarme(link) ? { precarga: numero } : {}), link_alta: final,
      // La Oportunidad de Salesforce: el script la mira para saber cuándo está en cobro o impactada (etapaDeOportunidad)
      ...(idOportunidadValido(oportunidad) ? { oportunidad: idOportunidadValido(oportunidad) } : {}) }
  }).eq('id', accion.contacto_id);
  const id = idSalesforceValido(salesforceId);
  if (id) await supabase.from('contactos').update({ salesforce_id: id }).eq('id', accion.contacto_id);
  // Pedido automático (lo pidió el CRM cuando la IA cerró la salud): el link sale solo, con lo que tiene que hacer
  if (accion.datos?.automatico) {
    const nombre = String(accion.datos.nombre ?? '').trim().split(/\s+/)[0] || null;
    const r = await enviarConLink(supabase, accion.conversacion_id, { texto: mensajeAltaOnline(nombre, final, accion.datos.tipo_venta), link: final });
    if (r.ok) {
      const tramite = tramiteDelLink(final);
      const { data: c } = await supabase.from('contactos').select('venta').eq('id', accion.contacto_id).maybeSingle();
      await supabase.from('contactos').update({ venta: { ...(c?.venta ?? {}), link_alta_enviado_at: new Date().toISOString(), ...(tramite ? { tramite } : {}) } }).eq('id', accion.contacto_id);
      await nota(supabase, accion.conversacion_id, `Salesforce generó el link de alta${numero ? ` (trámite ${numero})` : ''} y el CRM se lo mandó al cliente${r.via === 'plantilla' ? ' (con la plantilla de link de pago)' : ''}.`);
      return { accion: data };
    }
    await nota(supabase, accion.conversacion_id, `Salesforce generó el link de alta, pero no se pudo mandar solo (${r.error}): está en la ficha, mandáselo vos.`);
    return { accion: data };
  }
  await nota(supabase, accion.conversacion_id, `Salesforce generó el link de alta${numero ? ` (trámite ${numero})` : ''}: está en la ficha, listo para mandárselo.`);
  return { accion: data };
}

/** DNI y nombre completo del titular: los de la venta o los que se leyeron de la foto del DNI que mandó. */
export async function dniDelContacto(supabase, contacto) {
  const { data: docs } = await supabase.from('documentos_cliente').select('tipo, persona, datos').eq('contacto_id', contacto.id);
  const dnis = (docs ?? []).filter((d) => String(d.tipo ?? '').startsWith('dni') && (d.datos?.dni || d.datos?.nombre_completo));
  const titular = dnis.find((d) => !d.persona || /titular/i.test(d.persona)) ?? dnis[0];
  const dni = contacto.venta?.dni ?? titular?.datos?.dni ?? null;
  // El domicilio figura en el dorso: se toma de cualquier documento del titular que lo traiga
  const delTitular = dnis.filter((d) => !d.persona || /titular/i.test(d.persona));
  const leido = (campo) => delTitular.map((d) => d.datos?.[campo]).find(Boolean) ?? null;
  return { dni: dni ? String(dni).replace(/\D/g, '') : null, nombreCompleto: titular?.datos?.nombre_completo ?? null, fechaNacimiento: leido('fecha_nacimiento'), domicilio: leido('domicilio') };
}

/** Lo que falta para que el script lo cargue solo en Salesforce (lead que no vino de Salesforce). null si nada. */
export function faltaParaCargar(contacto) {
  if (tipoDePedido(contacto) !== 'cargar_nuevo') return null;
  return contacto.email ? null : 'el mail';
}

/**
 * La IA dejó al cliente "listo para cerrar" con la salud OK (Darío, 9-nov-2026): el CRM pide solo el link de alta a la
 * cola del script. Cuando vuelve, se le manda al cliente sin que el asesor toque nada (ver cerrarPedido).
 * Devuelve { ok } o { falta: 'qué' } (para que el asesor lo complete a mano).
 */
export async function pedirLinkAutomatico(supabase, { contactoId, conversacionId, cuenta }) {
  if (!(await cierreAutomatico(supabase, cuenta))) return { manual: true };
  const { data: contacto } = await supabase.from('contactos').select('*').eq('id', contactoId).maybeSingle();
  if (!contacto) return { falta: 'el contacto' };
  const { dni, nombreCompleto, fechaNacimiento, domicilio } = await dniDelContacto(supabase, contacto);
  const datos = { ...datosDelPedido(contacto, { dni, nombreCompleto, fechaNacimiento, domicilio }), automatico: true };
  if (!datos.dni) return { falta: 'el DNI del titular (no llegó la foto o no se pudo leer)' };
  if (!datos.plan) return { falta: 'el plan' };
  // No vino de Salesforce: el script lo carga como candidato B2C y Salesforce pide el mail
  if (faltaParaCargar(contacto)) return { falta: `${faltaParaCargar(contacto)} (no vino de Salesforce: hace falta para cargarlo)` };
  const { error } = await supabase.from('acciones_salesforce').insert({ cuenta, contacto_id: contacto.id, conversacion_id: conversacionId, tipo: tipoDePedido(contacto), datos });
  if (error) return error.code === '23505' ? { ok: true, yaHabia: true } : { falta: `el pedido (${error.message})` };
  await supabase.from('contactos').update({ venta: { ...(contacto.venta ?? {}), dni: datos.dni } }).eq('id', contacto.id);
  await nota(supabase, conversacionId, 'Salud OK: el CRM pidió solo el link de alta al script de Salesforce. Cuando vuelva, se lo manda al cliente.');
  return { ok: true };
}

/** El script no pudo: queda el error en el pedido y una nota en el chat para hacerlo a mano. */
export async function fallarPedido(supabase, accion, motivo) {
  const texto = String(motivo ?? 'sin detalle').slice(0, 300);
  const { data } = await supabase.from('acciones_salesforce').update({ estado: 'error', error: texto, terminado_at: new Date().toISOString() })
    .eq('id', accion.id).select().single();
  await nota(supabase, accion.conversacion_id, `El script de Salesforce no pudo generar el link: ${texto}. Probá de nuevo o hacelo a mano.`);
  return { accion: data };
}

// ───────────── Etapa de la Oportunidad (Darío, 9-nov-2026) ─────────────
// "En Proceso de Cobro" = falta de cobro: ya se generó el link de pago (24 h después de que el cliente completa el alta)
// y el CRM se lo manda. "Cerrada" = impactada: la venta pasa a Ganado y la planilla se actualiza sola (trigger de 0075).
export const ETAPAS_OPORTUNIDAD = ['A cotizar', 'Propuesta Enviada', 'AM', 'En Proceso de Alta', 'En Proceso de Cobro', 'Cerrada'];

/** Las ventas de la cuenta con Oportunidad que todavía no están impactadas: el script les mira la etapa. */
export async function ventasParaSeguir(supabase, cuenta) {
  const { data } = await supabase.from('contactos').select('id, nombre, venta, etapa:etapas(nombre)')
    .eq('cuenta', cuenta).not('venta->>oportunidad', 'is', null).is('venta->>impactada_at', null).limit(100);
  return (data ?? [])
    .filter((c) => !['Perdido'].includes(c.etapa?.nombre))
    .map((c) => ({ contacto_id: c.id, oportunidad: c.venta.oportunidad, etapa: c.venta.etapa_sf ?? null, revisada_at: c.venta.etapa_sf_at ?? null }))
    // Primero las que hace más que no se miran
    .sort((a, b) => String(a.revisada_at ?? '').localeCompare(String(b.revisada_at ?? '')))
    .slice(0, 20);
}

async function etapaCrm(supabase, nombre) {
  const { data } = await supabase.from('etapas').select('id').eq('nombre', nombre).maybeSingle();
  return data?.id ?? null;
}

/** El script vio la Oportunidad en esta etapa. Devuelve qué hizo el CRM. */
export async function etapaDeOportunidad(supabase, cuenta, { contactoId, etapa }) {
  if (!ETAPAS_OPORTUNIDAD.includes(etapa)) return { error: `Etapa desconocida: ${etapa}` };
  const { data: contacto } = await supabase.from('contactos').select('id, nombre, venta, etapa:etapas(nombre)').eq('id', contactoId).eq('cuenta', cuenta).maybeSingle();
  if (!contacto?.venta?.oportunidad) return { error: 'Venta inexistente' };
  const { data: conv } = await supabase.from('conversaciones').select('id').eq('contacto_id', contacto.id).order('ultimo_mensaje_at', { ascending: false }).limit(1).maybeSingle();
  const ahora = new Date().toISOString();
  let venta = { ...contacto.venta, etapa_sf: etapa, etapa_sf_at: ahora };
  let hizo = 'nada';

  if (etapa === 'Cerrada' && !venta.impactada_at) {
    venta = { ...venta, impactada_at: ahora, ...(venta.tipo === 'directo' && !venta.pagado_at ? { pagado_at: ahora } : {}) };
    const ganado = await etapaCrm(supabase, 'Ganado');
    await supabase.from('contactos').update({ venta, ...(ganado ? { etapa_id: ganado } : {}) }).eq('id', contacto.id);
    if (conv) {
      await supabase.from('conversaciones').update({ modo: 'pausada', seguimiento_at: null, seguimiento_motivo: null, seguimiento_cadencia: null, seguimiento_responsable: 'ia' }).eq('id', conv.id);
      await nota(supabase, conv.id, 'Salesforce: la venta quedó impactada (Oportunidad cerrada). Pasó a Ganado.');
    }
    return { hizo: 'impactada' };
  }

  if (etapa === 'En Proceso de Cobro' && venta.tipo !== 'desregulado' && !venta.link_enviado_at && !venta.pagado_at) {
    // El link real (del mail de Swiss o cargado por el asesor); si todavía no llegó, lo manda el script de Outlook
    const link = (/\/bienvenida/.test(venta.link_pago ?? '') ? venta.link_pago : null) ?? linkDePago(venta);
    const falta = await etapaCrm(supabase, 'Falta de cobro');
    if (link && conv && (await cierreAutomatico(supabase, cuenta))) {
      const nombre = contacto.nombre?.trim().split(/\s+/)[0] ?? null;
      const r = await enviarConLink(supabase, conv.id, { texto: mensajeCobro(nombre, link, 1), link });
      if (r.ok) {
        venta = { ...venta, link_pago: link, link_enviado_at: ahora };
        await supabase.from('conversaciones').update({
          modo: 'ia', seguimiento_responsable: 'ia', seguimiento_at: enHorasHabiles(48).toISOString(),
          seguimiento_motivo: 'Cobro: si no pagó, "¿pudiste abonar?"', seguimiento_cadencia: null
        }).eq('id', conv.id);
        await nota(supabase, conv.id, 'Salesforce: la venta está en falta de cobro (ya se generó el link de pago). El CRM se lo mandó al cliente.');
        hizo = 'link_de_pago';
      } else {
        await nota(supabase, conv.id, `Salesforce: la venta está en falta de cobro, pero no se pudo mandar el link de pago solo (${r.error}). Mandáselo vos.`);
        hizo = 'link_de_pago_fallo';
      }
    } else if (conv && !link && (await cierreAutomatico(supabase, cuenta))) {
      await nota(supabase, conv.id, 'Salesforce: la venta está en falta de cobro. El link de pago se le manda cuando llegue el mail de Swiss "Pago de primera cuota" (lo lee el script de Outlook).');
      hizo = 'esperando_mail';
    } else if (conv) {
      await nota(supabase, conv.id, 'Salesforce: la venta está en falta de cobro (ya se generó el link de pago). Mandáselo desde la ficha.');
      hizo = 'aviso_asesor';
    }
    await supabase.from('contactos').update({ venta, ...(falta && contacto.etapa?.nombre !== 'Falta de cobro' ? { etapa_id: falta } : {}) }).eq('id', contacto.id);
    return { hizo };
  }

  await supabase.from('contactos').update({ venta }).eq('id', contacto.id);
  return { hizo };
}

// ───────────── Ventas viejas: enganche por nombre con la lista "Mis Oportunidades" (Darío, 9-nov-2026) ─────────────
// Las ventas hechas antes del circuito automático (o por fuera) no tienen la Oportunidad guardada. El script manda todas
// las filas de la lista (id, nombre de la Oportunidad, cuenta, etapa) y el CRM engancha cada venta abierta con la fila
// que tiene EXACTAMENTE el mismo nombre y apellido (sin importar el orden ni las tildes), solo si hay una sola de cada
// lado. Con un solo nombre ("María") no se engancha: es ambiguo.
const palabrasDe = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-zñ ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1);
const claveNombre = (t) => { const p = palabrasDe(t); return p.length >= 2 ? [...p].sort().join(' ') : null; };

/** Ventas abiertas sin Oportunidad guardada, con los nombres completos que se le conocen */
async function ventasSinOportunidad(supabase, cuenta) {
  const { data } = await supabase.from('contactos').select('id, nombre, venta, etapa:etapas(nombre)')
    .eq('cuenta', cuenta).not('venta->>fecha', 'is', null).is('venta->>oportunidad', null).is('venta->>impactada_at', null).limit(200);
  const abiertas = (data ?? []).filter((c) => !['Perdido'].includes(c.etapa?.nombre));
  if (!abiertas.length) return [];
  const ids = abiertas.map((c) => c.id);
  const [{ data: planilla }, { data: docs }] = await Promise.all([
    supabase.from('ventas').select('contacto_id, nombre').in('contacto_id', ids),
    supabase.from('documentos_cliente').select('contacto_id, tipo, datos').in('contacto_id', ids)
  ]);
  return abiertas.map((c) => {
    const nombres = [c.nombre, ...(planilla ?? []).filter((v) => v.contacto_id === c.id).map((v) => v.nombre),
      ...(docs ?? []).filter((d) => d.contacto_id === c.id && String(d.tipo ?? '').startsWith('dni')).map((d) => d.datos?.nombre_completo)];
    return { contacto: c, claves: [...new Set(nombres.map(claveNombre).filter(Boolean))] };
  }).filter((v) => v.claves.length);
}

/**
 * El script leyó la lista de Oportunidades: [{ oportunidad, nombre, cuenta, etapa }]. Actualiza la etapa de las ventas
 * que ya tienen Oportunidad y engancha las viejas por nombre. Devuelve { actualizadas, enganchadas }.
 */
export async function procesarListaOportunidades(supabase, cuenta, filas) {
  const validas = (Array.isArray(filas) ? filas : []).slice(0, 300)
    .map((f) => ({ id: idOportunidadValido(f?.oportunidad), nombre: String(f?.nombre ?? '').replace(/-+\s*$/, '').trim(), cuenta: String(f?.cuenta ?? '').trim(), etapa: String(f?.etapa ?? '') }))
    .filter((f) => f.id && ETAPAS_OPORTUNIDAD.includes(f.etapa));
  const porId = new Map(validas.map((f) => [f.id.slice(0, 15), f]));
  let actualizadas = 0;
  let enganchadas = 0;

  // 1. Las que ya tienen Oportunidad: solo si cambió la etapa
  const { data: seguidas } = await supabase.from('contactos').select('id, venta').eq('cuenta', cuenta)
    .not('venta->>oportunidad', 'is', null).is('venta->>impactada_at', null).limit(300);
  const yaUsadas = new Set((seguidas ?? []).map((c) => String(c.venta.oportunidad).slice(0, 15)));
  for (const c of seguidas ?? []) {
    const f = porId.get(String(c.venta.oportunidad).slice(0, 15));
    if (f && f.etapa !== c.venta.etapa_sf) { await etapaDeOportunidad(supabase, cuenta, { contactoId: c.id, etapa: f.etapa }); actualizadas++; }
  }

  // 2. Las viejas: enganche por nombre y apellido, solo si es único de los dos lados
  const libres = validas.filter((f) => !yaUsadas.has(f.id.slice(0, 15)));
  const clavesFila = libres.map((f) => ({ f, claves: [claveNombre(f.nombre), claveNombre(f.cuenta)].filter(Boolean) }));
  const ventas = await ventasSinOportunidad(supabase, cuenta);
  for (const v of ventas) {
    const candidatas = clavesFila.filter((x) => x.claves.some((k) => v.claves.includes(k)));
    if (candidatas.length !== 1) continue;
    const { f } = candidatas[0];
    const otras = ventas.filter((o) => o !== v && o.claves.some((k) => candidatas[0].claves.includes(k)));
    if (otras.length) continue; // dos ventas con el mismo nombre: a mano
    await supabase.from('contactos').update({ venta: { ...v.contacto.venta, oportunidad: f.id, enganchada_por_nombre: true } }).eq('id', v.contacto.id);
    const { data: conv } = await supabase.from('conversaciones').select('id').eq('contacto_id', v.contacto.id).order('ultimo_mensaje_at', { ascending: false }).limit(1).maybeSingle();
    if (conv) await nota(supabase, conv.id, `Salesforce: esta venta se enganchó por nombre con la Oportunidad "${f.nombre}" (${f.etapa}). Si no es la misma persona, avisá.`);
    await etapaDeOportunidad(supabase, cuenta, { contactoId: v.contacto.id, etapa: f.etapa });
    clavesFila.splice(clavesFila.indexOf(candidatas[0]), 1);
    enganchadas++;
  }
  return { actualizadas, enganchadas };
}

/** Cuántas ventas abiertas no tienen Oportunidad (el script mira la lista si hay alguna) */
export async function cuantasSinOportunidad(supabase, cuenta) {
  const { count } = await supabase.from('contactos').select('id', { count: 'exact', head: true })
    .eq('cuenta', cuenta).not('venta->>fecha', 'is', null).is('venta->>oportunidad', null).is('venta->>impactada_at', null);
  return count ?? 0;
}

// ───────────── Link de pago desde el mail de Swiss (Darío, 9-nov-2026) ─────────────
// Swiss manda "Pago de primera cuota" (notificaciones@mails.swissmedical.com.ar) al cliente y en copia al asesor, con el
// botón "Pagar primera cuota" → …/personas/DU/<DNI>/solicitudes/<N°>/bienvenida (el script de Outlook lo saca del
// tracker de clics sin seguirlo). Es el link real: se cruza por DNI (o por el mail del cliente) y, si todavía no se le
// mandó, el CRM se lo manda y la venta pasa a Falta de cobro.
const LINK_PAGO_MAIL = /^https:\/\/asociarme\.swissmedical\.com\.ar\/personas\/DU\/(\d{7,9})\/solicitudes\/(\d{4,12})\/bienvenida\/?$/i;

export async function linkDePagoDesdeMail(supabase, cuenta, { link, para, monto, vence, soloGuardar = false }) {
  const m = String(link ?? '').trim().match(LINK_PAGO_MAIL);
  if (!m) return { error: 'El link no es un link de pago de Swiss (…/personas/DU/<DNI>/solicitudes/<N°>/bienvenida)' };
  const [url, dni, solicitud] = [m[0], m[1], m[2]];
  const mail = String(para ?? '').trim().toLowerCase();
  // Primero en la cuenta de la clave; si no, en las otras (el mail del cliente puede llegarle a otro asesor en copia)
  const buscar = async (filtro) => {
    const { data } = await filtro(supabase.from('contactos').select('id, cuenta, nombre, email, venta, etapa:etapas(nombre)')).limit(5);
    return (data ?? []).sort((a, b) => (a.cuenta === cuenta ? -1 : 0) - (b.cuenta === cuenta ? -1 : 0));
  };
  let candidatos = await buscar((q) => q.eq('venta->>dni', dni));
  if (!candidatos.length && mail.includes('@')) candidatos = await buscar((q) => q.ilike('email', mail));
  const contacto = candidatos[0];
  const venceIso = (String(vence ?? '').match(/^(\d{2})-(\d{2})-(\d{4})$/) || []).slice(1).reverse().join('-') || null;
  if (!contacto) {
    // Sin lead en el CRM: puede ser una venta cargada a mano en la planilla, que se encuentra por N° de precarga o por DNI
    const fila = await filaDeLaPlanilla(supabase, [cuenta], { contactoId: null, dni, precarga: solicitud });
    if (!fila) return { encontrado: false, dni_final: dni.slice(-3) };
    await guardarLinkEnLaPlanilla(supabase, fila.id, { url, monto, venceIso, dni, solicitud, enviado: false });
    return { encontrado: true, hizo: 'planilla' };
  }

  const venta = contacto.venta ?? {};
  const ahora = new Date().toISOString();
  const nueva = { ...venta, dni, precarga: solicitud, link_pago: url, link_pago_mail_at: ahora, ...(monto ? { monto_primera_cuota: monto } : {}), ...(vence ? { vence_primera_cuota: vence } : {}) };
  const { data: conv } = await supabase.from('conversaciones').select('id').eq('contacto_id', contacto.id).order('ultimo_mensaje_at', { ascending: false }).limit(1).maybeSingle();
  const falta = await etapaCrm(supabase, 'Falta de cobro');
  const pasarAFalta = falta && !['Falta de cobro', 'Ganado', 'Perdido'].includes(contacto.etapa?.nombre);
  const fila = await filaDeLaPlanilla(supabase, [contacto.cuenta, cuenta], { contactoId: contacto.id, dni, precarga: solicitud });
  // soloGuardar: el barrido diario del mail deja el link en la planilla y NO lo manda: lo manda Darío con el botón
  if (soloGuardar || venta.link_enviado_at || venta.pagado_at || venta.tipo === 'desregulado' || !conv || !(await cierreAutomatico(supabase, contacto.cuenta))) {
    if (fila) await guardarLinkEnLaPlanilla(supabase, fila.id, { url, monto, venceIso, dni, solicitud, enviado: Boolean(venta.link_enviado_at), enviadoAt: venta.link_enviado_at });
    await supabase.from('contactos').update({ venta: nueva, ...(pasarAFalta && venta.tipo !== 'desregulado' ? { etapa_id: falta } : {}) }).eq('id', contacto.id);
    if (conv && !venta.link_enviado_at && !venta.pagado_at && venta.tipo !== 'desregulado') {
      await nota(supabase, conv.id, `Llegó el mail de Swiss con el link de pago${vence ? ` (vence el ${vence})` : ''}: quedó en la ficha, mandáselo.`);
    }
    return { encontrado: true, hizo: 'guardado' };
  }
  const nombre = contacto.nombre?.trim().split(/\s+/)[0] ?? null;
  const r = await enviarConLink(supabase, conv.id, { texto: mensajeCobro(nombre, url, 1), link: url });
  if (!r.ok) {
    await supabase.from('contactos').update({ venta: nueva, ...(pasarAFalta ? { etapa_id: falta } : {}) }).eq('id', contacto.id);
    await nota(supabase, conv.id, `Llegó el mail de Swiss con el link de pago, pero no se pudo mandar solo (${r.error}). Está en la ficha: mandáselo vos.`);
    if (fila) await guardarLinkEnLaPlanilla(supabase, fila.id, { url, monto, venceIso, dni, solicitud, enviado: false });
    return { encontrado: true, hizo: 'fallo_envio' };
  }
  if (fila) await guardarLinkEnLaPlanilla(supabase, fila.id, { url, monto, venceIso, dni, solicitud, enviado: true, enviadoAt: ahora });
  await supabase.from('contactos').update({ venta: { ...nueva, link_enviado_at: ahora }, ...(pasarAFalta ? { etapa_id: falta } : {}) }).eq('id', contacto.id);
  await supabase.from('conversaciones').update({
    modo: 'ia', seguimiento_responsable: 'ia', seguimiento_at: enHorasHabiles(48).toISOString(),
    seguimiento_motivo: 'Cobro: si no pagó, "¿pudiste abonar?"', seguimiento_cadencia: null
  }).eq('id', conv.id);
  await nota(supabase, conv.id, `Llegó el mail de Swiss con el link de pago${vence ? ` (vence el ${vence})` : ''}: el CRM se lo mandó al cliente.`);
  return { encontrado: true, hizo: 'link_enviado' };
}

// ───────────── Mail "Informe de Alta Total/Parcial impactada" (Darío, 16-nov-2026) ─────────────
// Swiss le avisa al asesor por mail cada alta impactada (lib/altas-mail.js lee el mail). El CRM busca la venta en la
// planilla de esa cuenta (por N° de precarga, por DNI o por nombre y apellido si es único) y la pasa a Impactada: si
// tiene lead, el lead va a Ganado y el estado de la planilla lo sigue; si se cargó a mano, se cambia la fila. Pone el DNI y
// el N° de precarga del mail (el de Swiss manda: si la venta tenía otro, por ejemplo el de una solicitud rechazada que se
// volvió a presentar, se reemplaza) y completa la vigencia si estaba vacía. Una venta en auditoría médica también sale de ahí: ya impactó.
export async function altaImpactadaDesdeMail(supabase, cuenta, alta) {
  const solicitud = String(alta?.solicitud ?? '').replace(/\D/g, '').slice(0, 12) || null;
  const dni = String(alta?.dni ?? '').replace(/\D/g, '').slice(0, 9) || null;
  const nombre = String(alta?.nombre ?? '').slice(0, 120).trim() || null;
  const asociado = String(alta?.asociado ?? '').replace(/\D/g, '').slice(0, 12) || null;
  const vigencia = /^\d{4}-\d{2}-\d{2}$/.test(String(alta?.vigencia ?? '')) ? alta.vigencia : null;
  if (!solicitud && !dni) return { error: 'Falta el N° de solicitud o el DNI del alta.' };

  const { data: filas } = await supabase.from('ventas').select('id, contacto_id, nombre, dni, precarga, estado, vigencia, notas')
    .eq('cuenta', cuenta).neq('estado', 'baja').order('fecha_venta', { ascending: false }).limit(500);
  const ids = (filas ?? []).map((f) => f.contacto_id).filter(Boolean);
  const [{ data: contactos }, { data: docs }] = ids.length ? await Promise.all([
    supabase.from('contactos').select('id, nombre, venta').in('id', ids),
    // Los DNI que el cliente mandó al chat (nombre completo y número): sirven para cruzar cuando la planilla tiene solo el nombre de pila
    supabase.from('documentos_cliente').select('contacto_id, tipo, datos').in('contacto_id', ids)
  ]) : [{ data: [] }, { data: [] }];
  const contactoDe = new Map((contactos ?? []).map((c) => [c.id, c]));
  const dniDe = (d) => String(d.tipo ?? '').startsWith('dni');
  const ventas = (filas ?? []).map((f) => {
    const c = contactoDe.get(f.contacto_id);
    const propios = (docs ?? []).filter((d) => d.contacto_id === f.contacto_id && dniDe(d));
    return {
      id: f.id, fila: f, contacto: c ?? null,
      nombres: [f.nombre, c?.nombre, ...propios.map((d) => d.datos?.nombre_completo)].filter(Boolean),
      dni: f.dni ?? c?.venta?.dni ?? null, dnis: propios.map((d) => d.datos?.dni).filter(Boolean), precarga: f.precarga ?? c?.venta?.precarga ?? null
    };
  });
  const { venta, por, motivo } = ventaDelAlta(ventas, { solicitud, dni, nombre });
  if (!venta) {
    // Nadie con ese nombre, DNI ni precarga: es una venta que no pasó por la planilla. Se crea ya impactada
    // (Darío, 16-nov-2026). Con dos ventas que podrían ser (nombre repetido) no se inventa nada: a mano.
    if (motivo !== 'sin_coincidencia') return { encontrado: false, motivo, dni_final: dni?.slice(-3) ?? null };
    return crearVentaDelAlta(supabase, cuenta, { solicitud, dni, nombre, asociado, vigencia, fechaAlta: alta?.fecha_alta ?? alta?.fechaAlta, plan: alta?.plan });
  }

  const { fila, contacto } = venta;
  const ahora = new Date().toISOString();
  const yaEstaba = fila.estado === 'impactada';
  if (contacto) {
    const v = contacto.venta ?? {};
    const nueva = { ...v, ...(dni ? { dni } : {}), ...(solicitud ? { precarga: solicitud } : {}), ...(asociado ? { asociado } : {}), ...(vigencia ? { vigencia } : {}), alta_mail_at: v.alta_mail_at ?? ahora,
      impactada_at: v.impactada_at ?? ahora, ...(v.tipo !== 'desregulado' && !v.pagado_at ? { pagado_at: ahora } : {}) };
    const ganado = await etapaCrm(supabase, 'Ganado');
    await supabase.from('contactos').update({ venta: nueva, ...(ganado ? { etapa_id: ganado } : {}) }).eq('id', contacto.id);
    if (!v.impactada_at) {
      const { data: conv } = await supabase.from('conversaciones').select('id').eq('contacto_id', contacto.id).order('ultimo_mensaje_at', { ascending: false }).limit(1).maybeSingle();
      if (conv) {
        await supabase.from('conversaciones').update({ modo: 'pausada', seguimiento_at: null, seguimiento_motivo: null, seguimiento_cadencia: null, seguimiento_responsable: 'ia' }).eq('id', conv.id);
        await nota(supabase, conv.id, `Llegó el mail de Swiss: el alta quedó impactada${asociado ? ` (asociado N° ${asociado})` : ''}. Pasó a Ganado.${por === 'nombre' ? ' Se cruzó por nombre y apellido: si no es la misma persona, avisá.' : ''}`);
      }
    }
  }
  // La fila de la planilla: el estado (las del CRM ya lo siguieron por el lead) y lo que faltaba completar
  const marca = asociado ? `Asociado N° ${asociado}` : null;
  await supabase.from('ventas').update({
    estado: 'impactada', ...(dni ? { dni } : {}), ...(solicitud ? { precarga: solicitud } : {}), vigencia: fila.vigencia ?? vigencia,
    ...(marca && !String(fila.notas ?? '').includes(marca) ? { notas: [fila.notas, marca].filter(Boolean).join(' · ') } : {}),
    actualizado_at: ahora
  }).eq('id', fila.id);
  return { encontrado: true, hizo: yaEstaba ? 'ya_estaba' : 'impactada', por, venta: fila.nombre ?? null };
}

/** Una venta impactada que no estaba en la planilla: la fila se crea con lo que trae el mail (la carga BU queda para completar). */
async function crearVentaDelAlta(supabase, cuenta, { solicitud, dni, nombre, asociado, vigencia, fechaAlta, plan }) {
  // Si la venta ya existe como baja (o con ese mismo N° de precarga), no se duplica
  const { data: previas } = solicitud ? await supabase.from('ventas').select('id, estado').eq('cuenta', cuenta).eq('precarga', solicitud).limit(1) : { data: [] };
  if (previas?.length) return { encontrado: false, motivo: 'ya_existe_como_' + previas[0].estado, dni_final: dni?.slice(-3) ?? null };
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? v : null);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  const fecha = iso(fechaAlta) ?? hoy;
  const planLimpio = String(plan ?? '').toUpperCase().replace(/[^A-Z0-9+]/g, '').slice(0, 12) || null;
  const marca = [asociado ? `Asociado N° ${asociado}` : null, 'Creada por el mail de alta de Swiss'].filter(Boolean).join(' · ');
  const { error } = await supabase.from('ventas').insert({
    cuenta, nombre: nombreLindo(nombre), dni, precarga: solicitud, plan: planLimpio, estado: 'impactada', fecha_venta: fecha,
    mes: `${fecha.slice(0, 7)}-01`, vigencia: iso(vigencia), notas: marca, editada_a_mano: true
  });
  if (error) return { error: error.message };
  return { encontrado: true, hizo: 'creada', por: 'nuevo', venta: nombreLindo(nombre) };
}

/** La fila de la planilla de la venta: por el lead, por N° de precarga o por DNI (en ese orden), en las cuentas dadas. */
async function filaDeLaPlanilla(supabase, cuentas, { contactoId, dni, precarga }) {
  const unicas = [...new Set(cuentas.filter(Boolean))];
  const buscar = async (campo, valor) => {
    if (!valor) return null;
    const { data } = await supabase.from('ventas').select('id, cuenta').in('cuenta', unicas).neq('estado', 'baja').eq(campo, valor).limit(2);
    return data?.length === 1 ? data[0] : null;
  };
  return (contactoId ? await buscar('contacto_id', contactoId) : null) ?? (await buscar('precarga', precarga)) ?? (await buscar('dni', dni));
}

/** El link del mail pasa a la planilla: el botón "Enviar link de pago" aparece solo si todavía no se mandó. */
async function guardarLinkEnLaPlanilla(supabase, filaId, { url, monto, venceIso, dni, solicitud, enviado, enviadoAt }) {
  const ahora = new Date().toISOString();
  const { data: previa } = await supabase.from('ventas').select('dni, precarga, link_pago_enviado_at').eq('id', filaId).maybeSingle();
  await supabase.from('ventas').update({
    link_pago: url, link_pago_mail_at: ahora, monto_primera_cuota: monto ?? null, vence_primera_cuota: venceIso,
    dni: previa?.dni ?? dni, precarga: previa?.precarga ?? solicitud,
    // Si ya se había mandado (a mano o por el CRM) se respeta; un link nuevo del mismo cliente no borra el "Enviado"
    ...(enviado && !previa?.link_pago_enviado_at ? { link_pago_enviado_at: enviadoAt ?? ahora } : {}),
    actualizado_at: ahora
  }).eq('id', filaId);
}
