// Formatos de fecha, nombres y colores para la interfaz (hora de Argentina).
const TZ = 'America/Argentina/Buenos_Aires';

// Los formateadores se arman una sola vez (12-nov-2026): crear un Intl.DateTimeFormat es de lo más lento que hay en un
// celular, y el chat y la lista de chats lo hacían varias veces por mensaje en cada dibujo.
const fmt = (local, opciones) => new Intl.DateTimeFormat(local, { timeZone: TZ, ...opciones });
const F_CLAVE = fmt('en-CA', {});
const F_HORA = fmt('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
const F_DIA_CORTO = fmt('es-AR', { weekday: 'short' });
const F_DIA_MES = fmt('es-AR', { day: '2-digit', month: '2-digit' });
const F_DIA_LARGO = fmt('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });

const diaClave = (d) => F_CLAVE.format(d); // YYYY-MM-DD

// ahora (en las funciones que lo reciben): contra qué momento se compara; por defecto, este instante. Las pantallas
// le pasan el del reloj compartido (componentes/Reloj.js) para que el servidor y el navegador escriban lo mismo.
function diasAtras(iso, ahora = Date.now()) {
  const hoy = new Date(diaClave(new Date(ahora)));
  const dia = new Date(diaClave(new Date(iso)));
  return Math.round((hoy - dia) / 86_400_000);
}

export function hora(iso) {
  return F_HORA.format(new Date(iso));
}

// Para la lista de chats: 10:42 · Ayer · Lun · 12/09
export function fechaCorta(iso, ahora) {
  if (!iso) return '';
  const d = diasAtras(iso, ahora);
  if (d <= 0) return hora(iso);
  if (d === 1) return 'Ayer';
  if (d < 7) {
    const dia = F_DIA_CORTO.format(new Date(iso));
    return dia.charAt(0).toUpperCase() + dia.slice(1, 3);
  }
  return F_DIA_MES.format(new Date(iso));
}

// Separador de día dentro de la conversación
export function separadorDia(iso, ahora) {
  const d = diasAtras(iso, ahora);
  if (d <= 0) return 'Hoy';
  if (d === 1) return 'Ayer';
  return F_DIA_LARGO.format(new Date(iso));
}

export const mismoDia = (a, b) => diaClave(new Date(a)) === diaClave(new Date(b));

export function nombreVisible(contacto) {
  return contacto?.nombre || telefonoLindo(contacto?.telefono) || contacto?.telefono_original || 'Teléfono a revisar';
}

export function iniciales(contacto) {
  const n = (contacto?.nombre || '').trim();
  if (!n) return '#';
  const partes = n.split(/\s+/);
  return ((partes[0]?.[0] ?? '') + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase();
}

// 5491122334455 → +54 9 11 2233-4455 (formato simple para Argentina; otros países tal cual)
export function telefonoLindo(t) {
  if (!t) return '';
  const m = t.match(/^549(11|\d{3,4})(\d{3,4})(\d{4})$/);
  return m ? `+54 9 ${m[1]} ${m[2]}-${m[3]}` : `+${t}`;
}

// El mismo teléfono sin el +54 9 (11 2233-4455): para el celular, donde la cabecera es angosta
export function telefonoCorto(t) {
  if (!t) return '';
  const m = t.match(/^549(11|\d{3,4})(\d{3,4})(\d{4})$/);
  return m ? `${m[1]} ${m[2]}-${m[3]}` : `+${t}`;
}

// Avatares sin foto con la paleta de WhatsApp (fondo, letra): cobalto, verde, naranja, rosa, violeta, celeste, turquesa, amarillo, marrón
const AVATARES = [
  ['#D2E8FE', '#0063CB'], ['#D9FDD3', '#1B8755'], ['#FEE2D8', '#C4532D'], ['#FFDAE7', '#D42A66'], ['#E8E0FF', '#5E47DE'],
  ['#CAECFA', '#027EB5'], ['#CBF2EE', '#028377'], ['#FFF0D4', '#9D6C2C'], ['#F4DED1', '#855538']
];

export function colorAvatar(semilla = '') {
  let h = 0;
  for (const c of semilla ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [bg, fg] = AVATARES[h % AVATARES.length];
  return { background: bg, color: fg };
}

export function colorEtiqueta(color = '#3E4A47') {
  return { background: `${color}1F`, color };
}

// Ventana de 24 h de WhatsApp
export function ventana(expiraIso, ahora = Date.now()) {
  if (!expiraIso) return { abierta: false, texto: 'Sin ventana · solo plantillas', corto: 'Cerrada' };
  const ms = new Date(expiraIso) - ahora;
  if (ms <= 0) return { abierta: false, texto: 'Ventana cerrada · solo plantillas', corto: 'Cerrada' };
  const h = Math.floor(ms / 3_600_000);
  const resta = h >= 1 ? `${h} h` : `${Math.ceil(ms / 60_000)} min`;
  return { abierta: true, texto: `Ventana abierta · quedan ${resta}`, corto: `⏱ ${resta}` };
}

// ───────────── Seguimiento ─────────────
export const MOTIVOS_PERDIDA = {
  precio: 'Precio', otra_prepaga: 'Eligió otra prepaga', no_le_interesa: 'No le interesa',
  no_responde: 'No responde', sin_cobertura_en_zona: 'Sin cobertura en su zona', no_abono: 'No abonó', ya_es_afiliado: 'Ya es afiliado de Swiss', otro: 'Otro'
};

export const TEMPERATURAS = {
  caliente: { rotulo: 'Caliente', color: '#C2410C' },
  tibio: { rotulo: 'Tibio', color: '#B45309' },
  frio: { rotulo: 'Frío', color: '#2563EB' }
};

// "Hoy 15:30", "Mañana 10:00", "Lun 10:00", "12/10 10:00"; vencido = ya pasó
export function cuandoSeguimiento(iso, ahora = Date.now()) {
  if (!iso) return null;
  const fecha = new Date(iso);
  const vencido = fecha.getTime() <= ahora;
  const d = diasAtras(iso, ahora); // negativo = futuro
  const h = hora(iso);
  let texto;
  if (vencido) {
    const min = Math.round((ahora - fecha) / 60_000);
    texto = min < 60 ? `Vencido hace ${Math.max(min, 1)} min` : min < 1440 ? `Vencido hace ${Math.round(min / 60)} h` : `Vencido hace ${Math.round(min / 1440)} d`;
  } else if (d === 0) texto = `Hoy ${h}`;
  else if (d === -1) texto = `Mañana ${h}`;
  else if (d > -7) {
    const dia = F_DIA_CORTO.format(fecha);
    texto = `${dia.charAt(0).toUpperCase()}${dia.slice(1, 3)} ${h}`;
  } else texto = `${F_DIA_MES.format(fecha)} ${h}`;
  return { texto, vencido, hoy: vencido || d === 0 };
}

// Monto compacto para el embudo: $ 1,2 M · $ 580 k
export function pesosCorto(n) {
  if (!n) return '$ 0';
  if (n >= 1_000_000) return `$ ${(n / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
  if (n >= 1000) return `$ ${Math.round(n / 1000)} k`;
  return `$ ${Math.round(n)}`;
}

// "hace 5 min" / "hace 2 h" / "hace 3 d"
export function haceCuanto(iso, ahora = Date.now()) {
  const min = Math.max(0, Math.round((ahora - new Date(iso)) / 60_000));
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.floor(min / 60)} h${min % 60 && min < 600 ? ` ${min % 60} min` : ''}`;
  return `hace ${Math.floor(min / 1440)} d`;
}

/**
 * Minutero del último mensaje del cliente. "esperando" = el último mensaje de la conversación es del cliente
 * (nadie le respondió todavía): ámbar desde 1 h, rojo desde 4 h.
 */
export function ultimoDelCliente(mensajes, ahora = Date.now()) {
  const ultimo = [...(mensajes ?? [])].reverse().find((m) => m.direccion === 'entrante');
  if (!ultimo) return null;
  const ultimoDeTodos = [...mensajes].reverse().find((m) => m.autor !== 'sistema');
  const esperando = ultimoDeTodos?.id === ultimo.id;
  const min = (ahora - new Date(ultimo.creado_at)) / 60_000;
  const dia = fechaCorta(ultimo.creado_at, ahora);
  return {
    texto: `${dia === hora(ultimo.creado_at) ? 'hoy ' : `${dia} `}${hora(ultimo.creado_at)} · ${haceCuanto(ultimo.creado_at, ahora)}`,
    nivel: !esperando ? 'ok' : min >= 240 ? 'urgente' : min >= 60 ? 'atencion' : 'ok'
  };
}

// Colores de etiquetas (texto; el fondo se deriva con transparencia), estilo WhatsApp Business
export const COLORES_ETIQUETA = ['#1E3A8A', '#0E7490', '#0B5A4E', '#15803D', '#4D7C0F', '#B45309', '#8A3410', '#B91C1C', '#8C1D4D', '#4C2A9E', '#475569', '#3E4A47'];

// Seguimiento de un mes (días 1, 3, 7, 14, 21 y 30): horas de espera entre intentos y qué aporta cada uno.
// Regla: cada mensaje tiene que sumar algo; "¿pudiste verlo?" seis veces quema el contacto.
export const SECUENCIA_MES = [24, 48, 96, 168, 168, 216];
export const ANGULOS_MES = [
  'preguntar si le quedó alguna duda de la cotización o de lo que hablaron',
  'aportar un dato útil para él: un prestador o la cartilla de su zona, o un beneficio del plan',
  'comparar con lo que tiene o paga hoy (si lo sabés) o con lo que busca',
  'ofrecer una alternativa más económica o una facilidad concreta (solo promociones que estén en la base de conocimiento)',
  'darle permiso para decir que no: preguntar si lo seguimos o lo dejamos para más adelante',
  'cierre amable: dejarle el contacto para cuando lo necesite, sin pedir nada'
];
export const anguloMes = (cadencia, intento) =>
  cadencia?.length === SECUENCIA_MES.length && cadencia.every((h, i) => h === SECUENCIA_MES[i]) ? ANGULOS_MES[intento - 1] ?? null : null;

// Bases por mes: el mes de entrada del lead (hora argentina) como 'AAAA-MM-01' y su nombre ("Octubre 2026")
export const mesDe = (iso) => {
  const p = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return `${p.getUTCFullYear()}-${String(p.getUTCMonth() + 1).padStart(2, '0')}-01`;
};
export const nombreMes = (mes) => {
  const t = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(mes).slice(0, 10)}T12:00:00Z`));
  return (t.charAt(0).toUpperCase() + t.slice(1)).replace(' de ', ' ');
};

// Modo copiloto: secuencias de plantillas aprobadas para quien no responde (la IA solo manda esto).
// horas[i] = espera antes de la plantilla i+1 (y la última, antes de darla por terminada).
export const SECUENCIAS_PLANTILLAS = {
  nunca: { rotulo: 'Nunca contestó', horas: [24, 48, 96, 168], plantillas: ['nunca_1', 'nunca_2', 'nunca_3', 'nunca_4'] },
  contestaron: { rotulo: 'Dejó de contestar', horas: [48, 72, 120, 240], plantillas: ['seguimiento_duda', 'seguimiento_alternativa', 'seguimiento_mas_adelante', 'seguimiento_cierre'] }
};
export const tipoSecuencia = (plantillas) => (plantillas?.[0]?.startsWith('nunca') ? 'nunca' : 'contestaron');

// Documentación del cliente: qué se pide según la modalidad (pedido de Darío)
// CUIT con guiones: 30-12345678-9
export const cuitLindo = (c) => { const d = String(c ?? '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : (c ?? ''); };

export const TIPOS_DOCUMENTO = {
  dni_frente: 'DNI frente', dni_dorso: 'DNI dorso', dni_completo: 'DNI frente y dorso',
  recibo: 'Recibo de sueldo', opcion_cambio: 'Opción de cambio', comprobante_pago: 'Comprobante de pago', otro: 'Otro', pendiente: 'Sin clasificar'
};
export const DOCUMENTOS_REQUERIDOS = {
  directo: ['dni_frente', 'dni_dorso', 'email'],
  desregulado: ['dni_frente', 'dni_dorso', 'recibo', 'opcion_cambio', 'email']
};

// Nombre corto del documento, como lo pidió Darío: "DNI TITULAR", "DNI CÓNYUGE · dorso", "RECIBO DE SUELDO (Juan Pérez)"
export const PERSONAS_DOCUMENTO = { titular: 'TITULAR', conyuge: 'CÓNYUGE', hijo: 'HIJO', otro: '' };
export function etiquetaDocumento(tipo, persona, nombre) {
  const quien = PERSONAS_DOCUMENTO[persona] ?? '';
  const n = nombre ? ` (${nombre})` : '';
  if (tipo?.startsWith('dni')) {
    const lado = tipo === 'dni_frente' ? ' · frente' : tipo === 'dni_dorso' ? ' · dorso' : '';
    return `DNI${quien ? ` ${quien}` : n}${lado}`;
  }
  if (tipo === 'recibo') return `RECIBO DE SUELDO${n}`;
  if (tipo === 'opcion_cambio') return `OPCIÓN DE CAMBIO${n}`;
  if (tipo === 'comprobante_pago') return 'COMPROBANTE DE PAGO';
  return null;
}

// ───────────── Bandeja: a quién le debo respuesta ─────────────
export const ESPERA_LARGA_MIN = 60; // pasada la hora, la fila pasa de azul a rojo

/** Cuánto hace que el cliente espera respuesta: "recién", "6 min", "1 h 20", "2 d". larga = pasó la hora. */
export function tiempoDeEspera(iso, ahora = Date.now()) {
  if (!iso) return null;
  const min = Math.max(0, Math.floor((ahora - new Date(iso).getTime()) / 60_000));
  const texto = min < 1 ? 'recién'
    : min < 60 ? `${min} min`
    : min < 1440 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`
    : `${Math.floor(min / 1440)} d`;
  return { texto, larga: min >= ESPERA_LARGA_MIN };
}

// ───────────── Seguimiento con la plantilla que elige la IA (modo copiloto) ─────────────
// Horas de espera ENTRE un envío y el siguiente (así trabaja el motor de seguimientos).
// Darío, 20-oct-2026: a quien nunca contestó, no más de 3 mensajes en el mes. Terminada la secuencia sin respuesta, el
// lead pasa a su columna de 60 días (COLUMNAS_60) y ahí espera la campaña.
// Nunca contestó (Darío, 22-oct-2026): la bienvenida y UNA plantilla más a los 5 días (si cae sábado o domingo, el lunes);
// sin respuesta pasa enseguida a "No contesta 30 días". Los mensajes 3º y 4º casi no traían respuestas y se pagaban igual.
// MAX_PLANTILLAS_NUNCA también corta las secuencias que ya estaban en curso y las listas fijas.
export const SEGUIMIENTO_NUNCA = [120];
export const MAX_PLANTILLAS_NUNCA = 1;
export const SEGUIMIENTO_RESPONDIDO = [24, 24, 24, 48]; // le respondiste y no volvió a escribir: a las 24 h, 48 h, 72 h y 5 días
// Se le cotizó (Darío, 22-oct-2026): "pudiste ver el plan?" a las 24 h, 72 h, 7 días y 20 días del último mensaje, nunca
// promos; sin respuesta pasa enseguida a "Cotizado 30 días"
export const SEGUIMIENTO_COTIZADO = [24, 48, 96, 312];
// Cadencias que usó el sistema antes, para reconocerlas en los chats que ya estaban en curso
export const SEGUIMIENTOS_VIEJOS = [[24, 96, 240], [24, 96], [24, 48, 48]];
export const ESPERA_FINAL_H = 48;                       // después de la última plantilla, antes de darlo por no respondido

// Columnas de 60 días del embudo: ahí esperan, sin mensajes, los que terminaron el seguimiento sin contestar.
// A los 60 días (contactos.campania_desde) ya pueden recibir una campaña. Si escriben antes, vuelven al embudo.
export const ETAPA_COTIZADO_60 = 'Cotizado 60 días';
export const ETAPA_NO_CONTESTA_60 = 'No contesta 60 días';
// "Por ahora no" (Darío, 20-oct-2026): lo pasa el asesor a mano desde la ficha y a los 60 días se lo vuelve a contactar
// solo (fecha acordada: la IA si la ventana está abierta, si no la plantilla retomar_fecha_acordada)
export const ETAPA_CONTACTAR_60 = 'Contactar en 60 días';
export const DIAS_HASTA_CAMPANIA = 60;
// Columnas de 30 días (Darío, 21-oct-2026, migración 0066): desde ahora el que termina las plantillas sin contestar va
// acá ("Cotizado 30 días" si se le cotizó, si no "No contesta 30 días") y queda para campaña a los 30 días. Las de 60
// siguen con los que ya estaban.
export const ETAPA_COTIZADO_30 = 'Cotizado 30 días';
export const ETAPA_NO_CONTESTA_30 = 'No contesta 30 días';
export const DIAS_COLUMNAS_30 = 30;
// Todas las columnas donde se espera una campaña sin recibir mensajes (el nombre quedó de cuando eran solo de 60 días)
// Las que el asesor también puede elegir a mano (ficha o Embudo): hacen lo mismo que cuando lo pasa el CRM solo
export const COLUMNAS_ESPERA_A_MANO = { [ETAPA_COTIZADO_30]: DIAS_COLUMNAS_30, [ETAPA_NO_CONTESTA_30]: DIAS_COLUMNAS_30, [ETAPA_COTIZADO_60]: DIAS_HASTA_CAMPANIA, [ETAPA_NO_CONTESTA_60]: DIAS_HASTA_CAMPANIA };
export const COLUMNAS_60 = [ETAPA_COTIZADO_30, ETAPA_NO_CONTESTA_30, ETAPA_COTIZADO_60, ETAPA_NO_CONTESTA_60, ETAPA_CONTACTAR_60];
/** Se le cotizó: está en "Cotizado" o tiene una cotización enviada en la ficha. */
export const fueCotizado = (contacto) => contacto?.etapa?.nombre === 'Cotizado' || (contacto?.cotizacion?.enviadas ?? []).some((e) => e.tipo === 'cotizacion');
// Globitos de la ficha, "que la IA lo retome en…": la primera plantilla sale en ese plazo y sigue con los que quedan
export const GLOBITOS = [
  { rotulo: '24 h', horas: 24, esperas: [24, 24, 24, 48] },
  { rotulo: '48 h', horas: 48, esperas: [48, 24, 48] },
  { rotulo: '72 h', horas: 72, esperas: [72, 48] },
  { rotulo: '5 días', horas: 120, esperas: [120] }
];
/** Las esperas como marcas desde el arranque: [48, 24, 48] → [48, 72, 120]. */
export const marcasDe = (esperas = []) => esperas.reduce((m, h) => [...m, (m.at(-1) ?? 0) + h], []);

/**
 * Edad a partir de una fecha de nacimiento AAAA-MM-DD, al día de hoy en Argentina (Darío, 2-dic-2026: en el visor del DNI,
 * al lado de la fecha de nacimiento). "40 años", "1 año", "7 meses". null si la fecha no es válida o es futura.
 */
export function edadDesde(nacimiento, ahora = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nacimiento ?? '');
  const h = /^(\d{4})-(\d{2})-(\d{2})$/.exec(F_CLAVE.format(ahora));
  if (!m || !h) return null;
  const [ny, nm, nd] = [+m[1], +m[2], +m[3]];
  const [hy, hm, hd] = [+h[1], +h[2], +h[3]];
  if (nm < 1 || nm > 12 || nd < 1 || nd > 31) return null;
  let anios = hy - ny;
  if (hm < nm || (hm === nm && hd < nd)) anios--;
  if (anios < 0) return null;
  if (anios >= 1) return anios === 1 ? '1 año' : `${anios} años`;
  let meses = (hy - ny) * 12 + (hm - nm) - (hd < nd ? 1 : 0);
  if (meses < 1) return 'menos de 1 mes';
  return meses === 1 ? '1 mes' : `${meses} meses`;
}
