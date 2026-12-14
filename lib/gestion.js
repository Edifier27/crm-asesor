// Gestión (Darío, 14-dic-2026): lógica pura de la sección liviana para trabajar al lado de WhatsApp Web, sin IA.
// Nada se manda solo: acá se arman los grupos, el cupo diario, el mensaje con el nombre y el link que deja el chat abierto
// con el texto escrito; el asesor revisa y aprieta Enter. Sirve en servidor y navegador (sin importar nada de afuera).

export const ETAPAS = [
  { id: 'nuevo', rotulo: 'Nuevo' },
  { id: 'en_conversacion', rotulo: 'En conversación' },
  { id: 'cotizado', rotulo: 'Cotizado' },
  { id: 'por_cerrar', rotulo: 'Por cerrar' },
  { id: 'ganado', rotulo: 'Ganado' },
  { id: 'perdido', rotulo: 'Perdido' }
];
export const rotuloEtapa = (id) => ETAPAS.find((e) => e.id === id)?.rotulo ?? id;
const CERRADAS = ['ganado', 'perdido'];

// ---------- Fechas (Argentina, UTC-3 sin horario de verano) ----------
const OFFSET_AR_MS = -3 * 3_600_000;
const pared = (d) => new Date(new Date(d).getTime() + OFFSET_AR_MS);
const dos = (n) => String(n).padStart(2, '0');

/** "2026-12-14": el día en Argentina de un instante. */
export const diaAR = (d = new Date()) => { const p = pared(d); return `${p.getUTCFullYear()}-${dos(p.getUTCMonth() + 1)}-${dos(p.getUTCDate())}`; };
/** El instante en que empieza ese día (00:00 de Argentina). */
export const inicioDiaAR = (ymd) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() - OFFSET_AR_MS);
/** Instante a partir de un día y una hora de Argentina ("2026-12-14", "10:30"). */
export const instanteAR = (ymd, hhmm = '09:00') => new Date(new Date(`${ymd}T${hhmm}:00Z`).getTime() - OFFSET_AR_MS);
export const horaAR = (d) => { const p = pared(d); return `${dos(p.getUTCHours())}:${dos(p.getUTCMinutes())}`; };
export const sumarDias = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const nombreMes = (mes0) => MESES[mes0];
export const DIAS_SEMANA = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

/** "hoy 17:30", "mañana 10:00", "mié 16 dic 10:00". */
export function cuandoLindo(d, ahora = new Date()) {
  const dia = diaAR(d); const hoy = diaAR(ahora);
  const hora = horaAR(d);
  if (dia === hoy) return `hoy ${hora}`;
  if (dia === sumarDias(hoy, 1)) return `mañana ${hora}`;
  const p = pared(d);
  const sem = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][p.getUTCDay()];
  return `${sem} ${p.getUTCDate()} ${MESES[p.getUTCMonth()].slice(0, 3)} ${hora}`;
}

/** Semanas del mes (lunes primero) con el día "YYYY-MM-DD" o null para rellenar. mes0: 0 = enero. */
export function semanasDelMes(anio, mes0) {
  const primero = new Date(Date.UTC(anio, mes0, 1, 12));
  const huecos = (primero.getUTCDay() + 6) % 7; // lunes = 0
  const total = new Date(Date.UTC(anio, mes0 + 1, 0, 12)).getUTCDate();
  const celdas = [...Array(huecos).fill(null), ...Array.from({ length: total }, (_, i) => `${anio}-${dos(mes0 + 1)}-${dos(i + 1)}`)];
  while (celdas.length % 7) celdas.push(null);
  return Array.from({ length: celdas.length / 7 }, (_, i) => celdas.slice(i * 7, i * 7 + 7));
}

// ---------- Mensajes ----------
/** Primer nombre con mayúscula inicial ("MARCELA ROSSI" → "Marcela"); '' si no hay. */
export function primerNombre(nombre) {
  const p = String(nombre ?? '').trim().split(/\s+/)[0] ?? '';
  if (!p || /^\d/.test(p)) return '';
  return p.charAt(0).toLocaleUpperCase('es-AR') + p.slice(1).toLocaleLowerCase('es-AR');
}

/** Pone el nombre donde dice {nombre}. Sin nombre, el saludo queda limpio ("Hola {nombre}, ¿…" → "Hola, ¿…"). */
export function aplicarPlantilla(texto, contacto) {
  const n = primerNombre(contacto?.nombre);
  return String(texto ?? '')
    .replace(/(\s?)\{nombre\}/gi, (_, sp) => (n ? `${sp}${n}` : ''))
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Abre WhatsApp Web en ese chat con el texto ya escrito: el asesor lo revisa y aprieta Enter (no se manda solo). */
export const linkWhatsApp = (telefono, texto = '') => `https://web.whatsapp.com/send?phone=${String(telefono).replace(/\D/g, '')}${texto ? `&text=${encodeURIComponent(texto)}` : ''}`;

// ---------- Grupos y campaña ----------
export const GRUPOS = [
  { id: 'mes_pasado', rotulo: 'Los del mes pasado', ayuda: 'Los que cargaste el mes pasado' },
  { id: 'no_contestaron', rotulo: 'No contestaron', ayuda: 'Les escribiste y no respondieron' },
  { id: 'contestaron_no_cerraron', rotulo: 'Contestaron y no cerraron', ayuda: 'Hablaste con ellos pero no compraron' }
];

const mesDe = (d) => diaAR(d).slice(0, 7);
const mesAnterior = (ahora) => { const p = pared(ahora); return `${p.getUTCMonth() === 0 ? p.getUTCFullYear() - 1 : p.getUTCFullYear()}-${dos(p.getUTCMonth() === 0 ? 12 : p.getUTCMonth())}`; };

const perteneceAlGrupo = (c, grupo, ahora) => {
  if (grupo === 'mes_pasado') return mesDe(c.creado_at) === mesAnterior(ahora) && !CERRADAS.includes(c.etapa);
  if (grupo === 'no_contestaron') return c.contesto === false && !CERRADAS.includes(c.etapa);
  if (grupo === 'contestaron_no_cerraron') return c.contesto === true && ['en_conversacion', 'cotizado', 'por_cerrar'].includes(c.etapa);
  return false;
};

const MS_DIA = 86_400_000;
/**
 * Los que se pueden contactar en una campaña: del grupo, sin "no escribirle más", y que no recibieron nada en los últimos
 * `diasMin` días (lo que se manda hoy actualiza ultimo_contacto, así que nadie recibe dos veces). Primero los que hace más
 * que no se tocan.
 */
export function elegibles(contactos, grupo, ahora = new Date(), { diasMin = 3 } = {}) {
  const corte = new Date(ahora).getTime() - diasMin * MS_DIA;
  return contactos
    .filter((c) => !c.no_escribir && perteneceAlGrupo(c, grupo, ahora) && !(c.ultimo_contacto && new Date(c.ultimo_contacto).getTime() > corte))
    .sort((a, b) => new Date(a.ultimo_contacto ?? a.creado_at) - new Date(b.ultimo_contacto ?? b.creado_at));
}

export const contarPorGrupo = (contactos, ahora = new Date()) => Object.fromEntries(GRUPOS.map((g) => [g.id, elegibles(contactos, g.id, ahora).length]));

/** Cupo del día: cuántos se enviaron hoy (hora de Argentina) y cuántos quedan. */
export function cupoDelDia(envios, tope, ahora = new Date()) {
  const hoy = diaAR(ahora);
  const hechos = envios.filter((e) => diaAR(e.enviado_at) === hoy).length;
  return { hechos, tope, quedan: Math.max(0, tope - hechos) };
}

/** La variante que toca (se rotan para no mandar siempre el mismo texto). Sin variantes: null. */
export function varianteQueToca(variantes, totalEnviados) {
  const v = (variantes ?? []).map((t) => String(t).trim()).filter(Boolean);
  if (!v.length) return null;
  const i = ((totalEnviados % v.length) + v.length) % v.length;
  return { indice: i, texto: v[i], total: v.length };
}

// ---------- Agenda y alarmas ----------
export const agendaPorDia = (agenda) => {
  const por = {};
  for (const a of agenda) (por[diaAR(a.cuando)] ??= []).push(a);
  for (const k of Object.keys(por)) por[k].sort((x, y) => new Date(x.cuando) - new Date(y.cuando));
  return por;
};

/** Lo pendiente: vencido (ya pasó la hora), para hoy (más tarde) y lo de otros días. */
export function clasificarAgenda(agenda, ahora = new Date()) {
  const pend = agenda.filter((a) => a.estado === 'pendiente').sort((x, y) => new Date(x.cuando) - new Date(y.cuando));
  const hoy = diaAR(ahora);
  const vencidos = pend.filter((a) => new Date(a.cuando) <= ahora);
  const paraHoy = pend.filter((a) => new Date(a.cuando) > ahora && diaAR(a.cuando) === hoy);
  const despues = pend.filter((a) => diaAR(a.cuando) > hoy);
  return { vencidos, paraHoy, despues };
}

/** Qué alarmas tienen que sonar ahora: pendientes ya vencidas que todavía no se avisaron. */
export const alarmasPorAvisar = (agenda, avisadas, ahora = new Date()) => agenda.filter((a) => a.estado === 'pendiente' && new Date(a.cuando) <= ahora && !avisadas.has(a.id));
