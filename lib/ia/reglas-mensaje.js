// Frases que la IA no puede mandar nunca (regla de Darío). La IA escribe COMO el asesor, en primera persona:
//   - nunca nombra al asesor en tercera persona ni dice que le pasa/deriva algo a alguien ("le paso la imagen a Darío");
//   - nunca dice que no sabe, que no lo maneja o que lo consulta ("te lo consulto y te escribo").
// Si no sabe algo, manda "aguardame un segundo" y pasa a humano. Se chequea antes de mandar cada mensaje:
// si una frase cae acá no sale y la IA tiene que reescribirla. Sin dependencias de servidor (lo prueba scripts/).

const PROHIBIDAS = [
  // "lo consulto", "te lo consulto", "lo tengo que consultar", "consultarlo", "dejame consultar"
  [/\b(lo|la|los|las|se\s+lo|te\s+lo|se\s+la|te\s+la)\s+(consult(o|amos|ar[eé]|aremos|ando))(?!\p{L})/iu, 'dice que lo consulta'],
  // Tampoco "te consulto" para preguntar (pedido de Darío, 10-oct): se pregunta directo o con "contame" / "decime"
  [/\bte\s+consulto(?!\p{L})/iu, 'usa "te consulto" (preguntá directo o con "contame" o "decime")'],
  [/\b(tengo|tendr[ií]a|voy|vamos)\s+(que\s+|a\s+)consultar|\bconsult[aá]r(lo|la|los|las)(?!\p{L})|\bd[eé]jame\s+consultar/iu, 'dice que lo consulta'],
  [/\bno\s+(lo\s+|la\s+)?(s[eé]|sabr[ií]a|manejo|conozco)(?!\p{L})/iu, 'dice que no sabe o no lo maneja'],
  [/\bno\s+(quiero\s+)?decirte\s+(algo|nada)\s+incorrecto/i, 'dice que no sabe'],
  [/\b(te\s+|lo\s+|la\s+|le\s+)?(paso|pasar[eé]|derivo|derivar[eé]|transfiero)\b[^.?!\n]{0,40}\b(asesor|asesora|compa[nñ]er[oa]|colega|encargad[oa])\b/i, 'dice que lo pasa a otra persona'],
  [/\b(el|la|un|una|mi)\s+(asesor|asesora|compa[nñ]er[oa]|colega|encargad[oa])\s+(te|lo|la|se)\b/i, 'nombra a otra persona que lo va a atender'],
  // Promociones: solo se dice el 15% (y si pregunta). El 25% del monotributo y el 50% de los menores no se nombran (Darío, 13-oct-2026)
  [/\b(25|50)\s*(%|por\s*ciento)/i, 'nombra un descuento del 25% o del 50% (solo se dice el 15%, y si pregunta; al monotributista, "precio especial")'],
  // Débito automático: solo se dice que se puede adherir. NUNCA se habla de fechas de débito ni de poder elegir o cambiar la
  // fecha de vencimiento, porque no es verdad (Darío, 2-dic-2026; la IA le dijo a una clienta "se elige entre el 5, el 10 o el 20")
  [/d[eé]bito[^.?!\n]{0,40}\bel\s+(5|10|20)\b|\bel\s+5,\s*(el\s+)?10\s+(o|y)\s+(el\s+)?20\b|\b(fecha|d[ií]a)\s+(de|del)\s+(d[eé]bito|cobro)\b|(cambiar|modificar|elegir|eleg[ií]s|elige|mover)\w*\s+(la\s+)?(fecha|d[ií]a)\s+(de\s+|del\s+)?(vencimiento|d[eé]bito|cobro|pago)/i, 'habla de la fecha del débito (no se puede elegir ni cambiar: del débito automático solo se dice que se puede adherir)'],
  // Copago de estudios: no es fijo (tres niveles) y no se dan montos (Darío, 5-nov-2026). Frena "14 mil en consultas y
  // estudios" y cualquier monto pegado a "estudio"; el copago fijo de $14.000 de las consultas sí se puede decir
  [/estudio[^.?!\n]{0,50}(\$\s?\d|\d+[.,]?\d*\s?mil\b|\d{1,3}\.\d{3})|(\$\s?\d[\d.]*|\d+\s?mil\b)[^.?!\n]{0,40}(y|en)\s+(los\s+)?estudios/i, 'da un monto de copago para los estudios (en estudios no es fijo, hay tres niveles: no se dan montos)']
];

// "Hola sí, pero por ahora no, estoy complicada con los números" (Vale, de Gaby, 4-nov-2026): la IA leyó el "sí",
// contestó "me alegra" y cerró con fecha y plan. Si el cliente acaba de poner un freno (por ahora no, un tema
// económico, más adelante), el mensaje no puede festejar ni empujar el cierre.
const FRENO = new RegExp([
  String.raw`por\s+ahora\s+no`, String.raw`ahora\s+no\s+(puedo|me\s+da|estoy)`, String.raw`no\s+me\s+(da|alcanza|cierra)\b`,
  String.raw`complicad[oa]s?\s+(con|de|por)\s+(los\s+n[uú]meros|la\s+plata|plata|guita|dinero|lo\s+econ[oó]mico)`,
  String.raw`(tema|momento|problema)s?\s+econ[oó]mic`, String.raw`(no\s+tengo|sin)\s+(plata|un\s+peso|guita)`,
  String.raw`m[aá]s\s+adelante`, String.raw`no\s+estoy\s+(pudiendo|en\s+condiciones)`
].join('|'), 'i');
const FESTEJA = /^\s*(me\s+alegr|buen[ií]sim|genial|excelente|qu[eé]\s+bueno|perfecto|b[aá]rbaro|espectacular)/i;
const EMPUJA_CIERRE = /lo\s+(armamos|dejamos\s+listo)|arranc[aá]s\s+el\s+1|alta\s+en\s+24|antes\s+de\s+fin\s+de\s+mes/i;

/**
 * El cliente acaba de decir que por ahora no (o que es un tema económico) y el mensaje festeja o empuja el cierre.
 * @param {string} texto  lo que la IA quiere mandar
 * @param {string[]} textosCliente  lo que escribió el cliente desde el último mensaje nuestro
 * @returns {string|null}
 */
export function motivoIgnoraFreno(texto, textosCliente = []) {
  if (!textosCliente.some((t) => FRENO.test(String(t ?? '')))) return null;
  const t = String(texto ?? '');
  return FESTEJA.test(t) || EMPUJA_CIERRE.test(t) ? 'festeja o empuja el cierre cuando el cliente acaba de decir que por ahora no o que es un tema económico' : null;
}

/**
 * @param {string} texto  lo que la IA quiere mandar
 * @param {string[]} nombres  nombres del asesor dueño del chat y del equipo (ej. ["Darío", "Gabriela", "Gaby"])
 * @returns {string|null}  por qué no se puede mandar, o null si está bien
 */
export function motivoProhibido(texto, nombres = []) {
  const t = String(texto ?? '');
  for (const [patron, motivo] of PROHIBIDAS) if (patron.test(t)) return motivo;
  // El asesor en tercera persona ("le paso la imagen a Darío", "Darío te confirma"). Presentarse sí: "mi nombre es Darío", "soy Darío"
  for (const nombre of nombres.filter(Boolean)) {
    const base = nombre.normalize('NFD').replace(/\p{Diacritic}/gu, '');
    const letras = [...base].map((c) => ({ a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uú]' }[c.toLowerCase()] ?? c)).join('');
    const menciones = [...t.matchAll(new RegExp(`(^|[^\\p{L}])(${letras})(?![\\p{L}])`, 'giu'))];
    for (const m of menciones) {
      const antes = t.slice(Math.max(0, m.index - 20), m.index + m[1].length).toLowerCase();
      if (!/(mi nombre es|me llamo|soy|habla|ac[aá] es)\s*$/.test(antes)) return `nombra a ${nombre} en tercera persona`;
    }
  }
  return null;
}

// Planes según la zona de precios del cliente (regla de Darío). La Plata y todo el GBA son AMBA.
// El SMG20 existe en todo el país, también en AMBA, y ahí es un plan distinto del SMG02 (Darío, 16-nov-2026: a Claudio,
// de Castelar, la IA le dijo que "el SMG20 en AMBA se llama SMG02"). Lo que no existe en AMBA es el S2; fuera de AMBA,
// el S1 y el SMG02.
const SOLO_AMBA = ['SMG02', 'S1'];
const SOLO_RESTO = ['S2'];
// Plan parecido en la otra zona, para el que no se vende en la del cliente: S1 y S2 son "con copago" ($14.000 fijo en
// consultas; en estudios, tres niveles); el SMG02 es "sin copago" y fuera de AMBA lo más parecido es el SMG20
export const EQUIVALENTE = { S2: 'S1', S1: 'S2', SMG02: 'SMG20' };

/** Línea para la ficha que lee la IA: qué planes existen para este cliente y por cuál empezar. */
export function planesParaZona(zona) {
  if (zona === 'AMBA') return 'AMBA (CABA y GBA, incluye La Plata): SMG02 (sin copago), S1 (con copago: $14.000 fijo en consultas) y SMG20 (sin copago, el plan que sigue al SMG02). Empezá por el SMG02; si le parece caro, el S1. El SMG20 TAMBIÉN existe en AMBA y es OTRO plan, no es el SMG02 con otro nombre: nunca digas que son el mismo. Cotizá el SMG20 si lo pide por nombre o si vive en AMBA pero se atiende en el interior (ej.: vive en CABA y se atiende en Mar del Plata): el SMG02 es un plan de AMBA. El S2 NO existe en su zona: si lo pide, equivale al S1 (con copago).';
  if (zona) return 'Fuera de AMBA: S2 (con copago: $14.000 fijo en consultas) y SMG20 (sin copago). Empezá por el S2; si pide un plan sin copago, el SMG20. El S1 y el SMG02 NO existen en su zona: si los pide, el S1 equivale al S2 (con copago) y el SMG02 al SMG20 (sin copago).';
  return 'Zona sin confirmar: preguntá dónde vive antes de nombrar un plan.';
}

/** El mensaje nombra un plan que no existe en la zona del cliente (ej. S2 a alguien de La Plata). */
// Al cliente se le habla de vos (Darío, 15-dic-2026: a Xiomara le pidió "el DNI de Xiomara"). Frena "el DNI de <su nombre>",
// "los datos de <su nombre>", "le paso a <su nombre>"; los demás integrantes se nombran por parentesco, no por nombre.
export function motivoTerceraPersona(texto, nombreCliente = '') {
  const nombre = String(nombreCliente ?? '').trim().split(/\s+/)[0];
  if (nombre.length < 3) return null;
  const n = nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(dni|d\\.n\\.i|mail|correo|domicilio|direcci[oó]n|fotos?|datos|recibo|documentaci[oó]n|cotizaci[oó]n|plan|alta|ficha)\\s+(?:completos?\\s+)?(de|del|para)\\s+${n}(?!\\p{L})|\\b(le|les)\\s+(paso|mando|env[ií]o|pido|escribo)\\b[^.?!\\n]{0,25}\\b${n}(?!\\p{L})`, 'iu');
  return re.test(texto) ? 'habla del cliente en tercera persona por su nombre (tratalo de vos: "tu DNI", "tu mail")' : null;
}

export function motivoPlanFueraDeZona(texto, zona) {
  if (!zona) return null;
  const ajenos = zona === 'AMBA' ? SOLO_RESTO : SOLO_AMBA;
  const t = String(texto ?? '');
  const nombra = (p) => new RegExp(`(^|[^A-Za-z0-9])${p}(?![0-9])`, 'i').test(t);
  // Explicar la equivalencia ("el S2 en Capital es el S1") está bien: se bloquea solo si no nombra el plan de su zona
  const nombrado = ajenos.find((p) => nombra(p) && !nombra(EQUIVALENTE[p]));
  return nombrado ? `nombra el ${nombrado}, que no existe en la zona del cliente (${zona === 'AMBA' ? 'AMBA: SMG02, S1 o SMG20' : 'fuera de AMBA: S2 o SMG20'})` : null;
}

/**
 * Precio especial de monotributo cuando en el grupo alguien deriva aportes con recibo de sueldo (Darío, 2-nov-2026:
 * Facundo con recibo y su pareja monotributista; las campañas no se acumulan, así que ese precio no existe y el
 * cliente lo pide). Con un solo monotributista (o todos directos) sí se dice.
 * @param {string} texto  lo que la IA quiere mandar
 * @param {{cotizacion?: {modalidad?: string, sueldos?: string[]}, relevamiento?: {situacion?: string}}} contacto
 */
export function motivoPrecioEspecialConRecibo(texto, contacto = {}) {
  if (!/precio\s+especial/i.test(String(texto ?? ''))) return null;
  const cot = contacto.cotizacion ?? {};
  const situacion = contacto.relevamiento?.situacion ?? '';
  const conRecibo = cot.modalidad === 'derivacion' || (cot.sueldos ?? []).some((s) => Number(s) > 0)
    || /recibo|relaci[oó]n\s+de\s+dependencia|deriva(ndo)?\s+(sus\s+)?aportes/i.test(situacion);
  return conRecibo ? 'habla del precio especial de monotributo, pero en el grupo alguien deriva aportes con recibo de sueldo y ese precio no se suma (las campañas no se acumulan): no lo nombres, seguí con la cotización' : null;
}

/**
 * Mayores de 66 sin nadie que pueda ser titular (Darío, 3-nov-2026): si el lead es una persona sola de 66 o más
 * (o todo el grupo tiene 66 o más), la IA no le escribe más: lo atiende el asesor (complementos AMBU 1 / INTER 1).
 * Si hay alguien de 65 o menos (ej. un matrimonio de 65 y 69), la IA sigue.
 * @param {{edad?: number|string|null}[]} integrantes  relevamiento.integrantes de la ficha
 */
export function soloMayores66(integrantes = []) {
  const edades = (integrantes ?? []).map((i) => Number(i?.edad)).filter((n) => Number.isFinite(n) && n > 0);
  return edades.length > 0 && edades.every((n) => n >= 66);
}

/**
 * SMG02 → S1 (Darío, 9-dic-2026): si la IA va a mandar el audio GENERAL del S1 (un solo plan, S1) y la biblioteca tiene el audio de
 * TRANSICIÓN "Del SMG02 al S1" para esa zona (o para todo el país), devuelve ese audio de transición; si no, null.
 * El audio de transición se reconoce por el título ("Del SMG02 al S1…"): en la biblioteca figura con el plan SMG02, no con el S1.
 * Función pura: quien la llama decide si corresponde (ya se le cotizó el SMG02 y el de transición todavía no se mandó).
 * @param {{id: string, titulo?: string, zona?: string|null, planes?: string[]|null}[]} audios  audios disponibles de la cuenta
 * @param {string} audioPedidoId  el audio que la IA quiere mandar
 */
export function transicionSmg02S1(audios, audioPedidoId) {
  const pedido = audios.find((a) => a.id === audioPedidoId);
  if (!pedido || pedido.planes?.length !== 1 || pedido.planes[0] !== 'S1') return null;
  const zonaPedido = pedido.zona ?? 'todas';
  return audios.find((a) => /^del smg02 al s1\b/i.test(a.titulo ?? '') && [zonaPedido, 'todas'].includes(a.zona ?? 'todas')) ?? null;
}
