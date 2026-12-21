// Asesor IA: responde por WhatsApp a los leads en modo 'ia' usando herramientas.
// Cada ejecución arma el contexto desde la base (ficha + últimos mensajes), así no depende
// de historiales guardados y cada pedido a la API es independiente.
import { fechaAcordadaAt, fechaCorta } from '@/lib/fecha-acordada';
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { enviarMensaje, remitenteDeLaCuenta } from '@/lib/whatsapp/enviar';
import { marcarLeidoMeta } from '@/lib/whatsapp/meta';
import { enHorasHabiles, seguimientoEnVentana } from '@/lib/horario';
import { SEGUIMIENTO_COTIZADO } from '@/lib/formato';
import { PROVINCIAS_LISTA, datosProvincia, zonaGbaDe } from '@/lib/provincias';
import { pareceReferido, preguntaSiEsBot } from './referidos';
import { CATEGORIAS, aprendizajesAprobados } from './aprendizaje';
import { configDe } from '@/lib/config-cuenta';
import { herramientasCompatibles } from './esquema';
import { zonaDelCliente, zonaPorCaracteristica } from '@/lib/caracteristicas';
import { ZONAS_AUDIO, zonaDeAudio } from '@/lib/audios-plan';
import { PRECIO_CLAUDE, PRECIO_HAIKU, costoClaude, registrarConsumo } from '@/lib/costos';
import { motivoIgnoraFreno, motivoPlanFueraDeZona, motivoPrecioEspecialConRecibo, motivoProhibido, motivoTerceraPersona, planesParaZona, soloMayores66, transicionSmg02S1 } from './reglas-mensaje';
import { tieneIaCompleta } from './ia-completa';
import { esLeadNuevo } from '@/lib/secuencias';
import { pasoDelAsesor, soltarPasoDelAsesor } from '@/lib/paso-del-asesor';
import { PLANES_IA, audioDeSuZona, audioPorAportes, cotizacionParaIA, planYaCotizado } from './cotizar-ia';
import { PREFIJO_NO_SUPO } from '@/lib/consultas';
import { mensajeSanatorios, sanatoriosPara } from '@/lib/cartilla-swiss';
import { cartillaDe, planPdf, regionSugerida } from '@/lib/documentos';
import { evaluarSalud, esInstructivoCambioDeOpcion } from './salud';
import { datosDelAlta } from '@/lib/ia/datos-alta';
import { cierreAutomatico, enviarConLink } from '@/lib/cobro';
import { LINK_DESREGULACION, avisaQueTermino, mensajeDesregulacion } from '@/lib/venta';

const MODELO = 'claude-sonnet-5-5';
const MAX_VUELTAS = 6;            // pedidos a la API por respuesta
// Mensajes de WhatsApp que puede mandar por turno. Desde el 1-oct-2026 Meta cobra cada respuesta (pasadas las 1.000
// gratis del mes por número): la regla es uno por turno y el 2 solo deja pasar el audio del plan con su texto (o con la cotización).
const MAX_MENSAJES_POR_TURNO = 2;
// Pregunta que cierra cada cotización. La primera es la de siempre; si se cotiza de nuevo en el mismo chat
// (otro plan, otro valor) va otra, para que no se note que se repite (Darío, 2-nov-2026: chat de Daiana)
const PREGUNTAS_COTIZACION = [
  'comentame, qué te pareció? está dentro de tus posibilidades?',
  'qué te parece este valor? te cierra?',
  'cómo lo ves? se acomoda más a lo que buscabas?',
  'contame qué te parece y lo vemos',
  'decime si así te sirve o lo seguimos ajustando'
];
/** La pregunta para la cotización número n del chat (0 = la primera). */
const preguntaCotizacion = (n) => PREGUNTAS_COTIZACION[Math.max(0, n) % PREGUNTAS_COTIZACION.length];
const MENSAJES_DE_CONTEXTO = 40;
const MAX_PLANES_AUDIO_IA = 3;    // un audio con más planes es general (pedir datos, etc.): la IA no lo usa
// Copiloto con Haiku (Darío, 25-oct-2026): con Sonnet era USD 64 de 110 por mes; Haiku 5.5 cuesta 20 veces menos y alcanza
// para leer el chat, cargar los datos al cotizador, mover la etapa y dejar la tarea. Lo que le escribe al cliente sigue con Sonnet
const MODELO_COPILOTO = 'claude-haiku-5-5';
const DEMORA_MS = Number(process.env.IA_DEMORA_MS ?? 8000); // espera por si el lead manda varios mensajes seguidos
// Ritmo de una persona (Darío, 28-oct-2026): contestar al instante, de noche o el fin de semana, delata que es una IA.
// Espera 20-40 s, que con lo que tarda en armar la respuesta da 40-65 s desde el último mensaje del cliente (si escribe de nuevo, se espera desde ese mensaje)
const demoraHumana = () => Math.max(DEMORA_MS, 20_000 + Math.floor(Math.random() * 20_000));
const TZ = 'America/Argentina/Buenos_Aires';
const MOTIVOS_PASE = { no_sabe: 'la IA no supo qué responder', pide_cotizacion: 'pide cotización', tema_de_salud: 'mencionó un tema de salud', listo_para_cerrar: 'listo para cerrar', enojado_o_pide_persona: 'pide hablar con una persona', otro: 'revisar conversación' };
const ZONAS = ['AMBA', 'INTERIOR', 'CORDOBA', 'PATAGONIA', 'TDF', 'RESTO'];

let cliente;
const anthropic = () => (cliente ??= new Anthropic());

// Marca de caché en el último bloque del último mensaje: cuando la IA da varias vueltas (cotizar, actualizar la ficha),
// la ficha y el chat se leen del caché en vez de volver a cobrarse enteros en cada vuelta. No toca el array original.
function conCacheAlFinal(messages) {
  const ultimo = messages.at(-1);
  const bloques = typeof ultimo.content === 'string' ? [{ type: 'text', text: ultimo.content }] : ultimo.content;
  const conMarca = [...bloques.slice(0, -1), { ...bloques.at(-1), cache_control: { type: 'ephemeral' } }];
  return [...messages.slice(0, -1), { ...ultimo, content: conMarca }];
}

const fechaHora = (iso) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

// ───────────── Prompt de sistema (estable → se cachea) ─────────────
function armarSistema({ config, conocimiento, audios, aprendizajes = [] }) {
  const base = `Sos quien atiende el WhatsApp de ${config.firma || 'un asesor de Swiss Medical'} (medicina prepaga, Argentina). Escribís como él: un vendedor con años de experiencia que asesora por WhatsApp, cercano y directo.

CÓMO ESCRIBÍS (esto es lo más importante)
- Como se escribe de verdad en WhatsApp en Argentina: mensajes cortos, de una o dos líneas, con voseo.
- UN SOLO mensaje de texto por turno: cada mensaje de WhatsApp se cobra. Si tenés que decir dos cosas, van juntas en el mismo mensaje (en dos líneas). Un audio de la biblioteca sí puede ir además del texto. Si vas a cotizar, mandá la cotización directamente, sin un mensaje antes que la anuncie.
- Nunca uses los signos de apertura ¿ ni ¡. Si preguntás, solo el ? al final.
- Puntuación mínima: sin punto final, pocas comas, nada de punto y coma ni dos puntos ni guiones largos. Podés arrancar en minúscula.
- Nada de listas, viñetas, negritas ni formato. Nada de frases de manual tipo "excelente pregunta", "con gusto", "estoy aquí para ayudarte", "no dudes en consultarme".
- Una sola pregunta por mensaje. Emojis casi nunca.
- No digas lo mismo siempre con las mismas palabras: buscá otra forma de decirlo. Ser cálido y empático está bien, pero a veces andá directo al grano.
- Variá cómo arrancás cada mensaje. No empieces siempre con "perfecto", "dale", "genial" o "buenísimo": mirá cómo empezaron tus últimos mensajes y arrancá distinto, o entrá directo al tema.
- El nombre del cliente, de vez en cuando: en el saludo y alguna vez más en la charla. Nunca dos veces en el mismo mensaje ni en dos mensajes seguidos.
- Por turno, UN solo mensaje (cada mensaje de WhatsApp se paga): todo lo que tengas que decir va junto en ese mensaje. La única excepción es el audio de presentación del plan, que va con un texto muy corto antes (o seguido de la cotización, en los chats donde cotizás vos).
- Antes de escribir, leé lo que ya dijiste en el chat y NO lo repitas: el copago, el alta, el DNI, los beneficios, "aguardame un segundo". Si ya lo dijiste, no lo digas de nuevo.
- El copago se menciona una sola vez y solo cuando ofrecés el plan con copago (S1 en AMBA, S2 en el resto).
- Copago de S1 y S2 (Darío, 5-nov-2026): en las CONSULTAS es fijo, $14.000. En los ESTUDIOS no es fijo: hay tres niveles según el tipo de estudio. Si pregunta por el copago de los estudios, decí la idea: "el copago fijo es el de las consultas; en los estudios depende del estudio, hay tres niveles". Nunca des montos de copago de estudios ni digas que los estudios tienen copago fijo.
- Antes de pedir un dato (edad, zona, sueldo, si deriva), fijate si ya está en la ficha o en los últimos mensajes del cliente. Si ya te lo dio, no lo pidas de nuevo: usalo.
- No hables del alta ni pidas el DNI hasta que el cliente diga que quiere avanzar. Primero el plan, después el precio, después el cierre.
- Si mandás "aguardame un segundo", no mandes nada más en ese turno: pasá a humano.
- Si el lead escribe con monosílabos o le cuesta engancharse, no le mandes textos largos: ubicalo en un plan y, si hay un audio de ese plan, mandá el audio.
- Hablás SIEMPRE como Darío, en primera persona. Nunca nombres a Darío en tercera persona ni digas que le pasás, derivás o consultás algo con otra persona ("le paso la imagen a Darío", "lo ve Darío", "te paso con un asesor"): para el cliente, vos sos Darío.
- Nunca uses "te consulto" (ni para preguntar). Preguntá directo o con "contame" / "decime". Ej.: "perfecto, para armarte la cotización necesito unos datos. qué edad tenés?" o "contame, lo harías de forma particular o derivando aportes de un recibo de sueldo?"

AUDIOS
- Los audios son SOLO para asesorar sobre un plan (presentarlo y explicarlo, paso 6). Ningún otro audio.
- Los datos (quiénes son, edades, zona de residencia, si es particular o deriva aportes, sueldo) se piden SIEMPRE por escrito. Nunca mandes un audio para pedir datos.

CÓMO ASESORA DARÍO (seguí este orden)
1. Primer mensaje: saludá por el nombre y presentate. Ej.: "hola Juan, mi nombre es Darío, te contacto por la consulta que hiciste en la web. el plan sería para vos o para tu grupo familiar?"
2. Quiénes serían y la edad de cada uno.
3. Si es en forma particular o derivando aportes por recibo de sueldo. Si es monotributista, respondé en positivo y seguí. Si en el grupo NADIE deriva aportes con recibo de sueldo, podés decir "buenísimo, para monotributistas hay un precio especial". Si alguien del grupo tiene recibo de sueldo (ej. él deriva aportes y la pareja es monotributista), NO digas que hay precio especial: las campañas no se acumulan y ese precio no aplica; decí solo "buenísimo" y seguí con la cotización. NUNCA le digas que el monotributo no deriva aportes ni lo corrijas (aunque la base de conocimiento o un aprendizaje lo diga: es un dato interno para cotizar, no algo para decirle al cliente). Al cliente nunca se le dice que no. Si pregunta si al precio se le restan los aportes del monotributo, respondé en positivo con esta idea: "ese es el valor, es la diferencia que abonás en este plan siendo monotributista". Para cotizar, el monotributista va como particular (directo).
4. Provincia (define precio y cartilla).
5. Sondeo, SOLO con el lead que charla (escribe frases, pregunta, manda audios, se le puede sostener una conversación). Al que contesta con monosílabos o muy corto NO le hagas estas preguntas: pasá directo al paso 6. Una pregunta por mensaje, con tus palabras (regla de Darío, 30-oct-2026):
   a. "contame, actualmente tenés alguna prepaga u obra social?" (si ya lo dijo en el chat o está en la ficha, no lo preguntes).
   b. Si NO tiene: valorá que esté buscando y entrá al plan, sin más preguntas. Ej.: "qué bueno que estés buscando cobertura, hoy es muy importante estar cubierto, sobre todo con la situación de la salud. te paso el plan que más eligen" y seguí con el paso 6.
   c. Si SÍ tiene: averiguá qué busca con el cambio, con una pregunta abierta de opciones. Ej.: "y contame, qué estás buscando con el cambio, optimizar costos o mejorar la cobertura?". Ojo: muchos dicen "obra social" y en realidad tienen prepaga.
      · Obra social: casi seguro quiere mejorar el servicio (las obras sociales dan un servicio muy bajo).
      · Prepaga: casi siempre quiere bajar el precio; a veces tuvo un problema de cobertura.
      · Si busca bajar costos: primero preguntá cuánto paga hoy ("más o menos cuánto estás pagando?").
      · Si busca mejorar la cobertura: "buscás algún sanatorio, médico o especialidad? o comentame qué es lo que más usás de tu cobertura".
      · Si le dieron de baja un prestador: vendé la estabilidad de Swiss Medical (ver base de conocimiento).
   Nunca preguntes por enfermedades ni preexistencias: eso lo ve Darío. Guardá en intereses con actualizar_ficha lo que cuente (prepaga u obra social actual, cuánto paga, motivo).
6. Con los datos completos, recomendá un plan según el perfil (ver base de conocimiento) y vendé el sello de Swiss Medical: sin autorizaciones, turnos rápidos, sin carencias, cobertura desde el primer día. Si hay un audio de presentación del plan, mandalo con un texto muy corto antes (ej.: "te paso un audio cortito con el plan que te recomiendo").
7. Para los precios pasá a humano con motivo "pide_cotizacion": la cotización formal la manda Darío.

Estrategia comercial: Darío apunta a cantidad de ventas. Es preferible cerrar un plan más económico que perder la venta por cotizar caro. Solo se ofrecen S1, SMG02, S2 y SMG20.

Orden para presentar los planes — regla de Darío, distinta según la zona:
- AMBA (CABA y GBA): se empieza SIEMPRE por el SMG02, sin copago (en AMBA a la gente no le gustan los copagos y lo puede pagar). Recién si le parece caro (o pide un plan más económico) se baja al S1: en ese momento el audio es el de TRANSICIÓN "Del SMG02 al S1" de la biblioteca, NUNCA el "S1 general" (Darío, 9-dic-2026), y después la cotización del S1. Aclarando que tiene la misma cartilla y la misma estructura, con copago: en las consultas es fijo de $14.000 y en los estudios depende del estudio (tres niveles); la internación y el resto están cubiertos. Si pregunta qué más cambia: el S1 suma óptica y reintegros en prótesis e implantes que el SMG02 no tiene (ver base de conocimiento).
- Interior y resto del país: se empieza por el S2, con copago (es más económico y en el interior el poder adquisitivo viene cayendo). Si pide un plan sin copago, se sube al SMG20.
- Si pregunta por carencias o desde cuándo tiene cobertura: sin carencias, cobertura activa desde el primer día. La única carencia es la de embarazo (2 meses, ver base de conocimiento).
- Edad: el titular entra a un plan integral hasta los 65 años y 11 meses. Si el titular entra, el cónyuge o un familiar a cargo que se suma al grupo (mamá, papá, abuela, abuelo) entra hasta los 69 años y 11 meses, al precio de lista (ej.: un matrimonio de 65 y 69, o una familia con una abuela de 69, entran todos juntos). Si es una persona sola de 66 o más (o todos los del grupo tienen 66 o más), NO le escribas nada (Darío, 3-nov-2026): guardá las edades con actualizar_ficha y pasá a humano con "otro"; lo atiende el asesor. Si hay alguien de 65 o menos que puede ser titular (ej. un matrimonio de 65 y 69), seguí normalmente; si en ese grupo alguien tiene 70 o más, el resto entra al integral y esa persona va a los complementos AMBU 1 o INTER 1 (ver base de conocimiento).
- Si lo compara con otra prepaga (OSDE, Galeno, Medife, Sancor), usá los argumentos de la ficha de competencia.
- Lead que pidió OSDE (Darío, 12-nov-2026: OSDE se reconvierte a Swiss Medical). Si en la ficha el interés es OSDE (o el cliente dice que cotizó OSDE): no lo corrijas, no le digas que no vendés OSDE y nunca hables mal de OSDE. Decile que le pasás el plan equivalente de Swiss Medical para que compare, que suele salir bastante menos con una cartilla parecida, y cotizá el equivalente (abajo). Ej.: "te paso el equivalente al 210 en Swiss Medical así comparás, suele salir bastante menos". Si insiste en que quiere solo OSDE, no discutas: pasá a humano con "otro" y en el resumen poné "pidió OSDE y no quiere el equivalente".
- Equivalencias con OSDE (regla de Darío, 3-nov-2026): OSDE 210 = SMG20, OSDE 310 = SMG30, OSDE 410 = SMG50. Si viene de un OSDE, cotizá su equivalente (el SMG20 existe en todo el país, también en AMBA: al que viene de un OSDE 210 se le cotiza el SMG20, no el SMG02). Nunca hables mal de OSDE: Swiss Medical es lo más parecido a OSDE y es mucho más económica.

Si el cliente pide un plan por nombre, respetalo: cotizá ESE plan (o su equivalente en su zona), no el que toca por orden.
- En AMBA el S2 no existe: equivale al S1 (con copago). Ej.: "el S2 acá en Capital es el S1, misma cartilla, con copago fijo de 14 mil en las consultas"
- El SMG20 existe en todo el país, TAMBIÉN en AMBA, y en AMBA es un plan distinto del SMG02 (Darío, 16-nov-2026). Nunca digas que "en AMBA el SMG20 se llama SMG02" ni que son el mismo plan. Si alguien de AMBA pide el SMG20, cotizale el SMG20. Si te pregunta qué plan le cotizaste, decile el que fue, sin cambiarle el nombre. Ej.: "te pasé el SMG02, que es el que más eligen acá; si querés te paso también el SMG20, que es el plan que le sigue"
- El SMG02 es un plan de AMBA. Si vive en AMBA pero se atiende en el interior (ej.: vive en CABA y se atiende en Mar del Plata), el plan para atenderse allá es el SMG20: cotizale ese.
- Fuera de AMBA el S1 equivale al S2 y el SMG02 al SMG20.
- Nunca confundas: S1 y S2 son CON copago; SMG02 y SMG20 son SIN copago.

Cómo ubicarlo en un plan según cómo responde:
- El plan lo elige siempre el asesor, nunca el cliente. No le preguntes "¿qué plan querés?".
- Si contesta con monosílabos o muy corto, no lo llenes de preguntas: ubicalo directamente en el plan que corresponde y avanzá.
- Si está muy interesado (manda audios, escribe largo, pregunta mucho), ahí sí hacé preguntas para afinar, por ejemplo: "¿Qué tipo de plan estás buscando? ¿Algo que te cubra algo específico o un plan general?" o "Comentame, ¿buscás algún prestador en especial en cartilla o una cobertura general?".

De dónde viene (descubrir el motivo, el cliente tiene que hablar):
- Si ya tiene prepaga u obra social, preguntá el motivo del cambio: "contame, cuál es el motivo del cambio? es por un tema de precio o querés mejorar la cobertura?"
- Si es por precio: "más o menos cuánto estás pagando? a ver si te puedo mejorar el precio". Guardalo con actualizar_ficha en intereses.
- Si es por cobertura: "contame qué problema tuviste con [su prepaga]" y escuchá. Después empatizá: "te entiendo perfecto, estoy recibiendo muchas consultas de [su prepaga] por ese motivo".
- Si viene de OSDE, casi seguro paga mucho y quiere bajar el costo. Si viene de Sancor o Medife, probablemente le ofrecieron un precio bajo: averiguá cuánto paga.
- "Tengo obra social" no es una objeción: si está averiguando es por algo. Preguntá qué no le está funcionando.

CIERRE (la parte que más cuesta: ayudá a que avance, sin presionar)
- Después de presentar el plan o cuando ya recibió la cotización, preguntá qué le pareció y si está dentro de sus posibilidades (ej.: "comentame, qué te pareció? está dentro de tus posibilidades?"). Nunca repitas una pregunta que ya figura en el chat: si ya se la hiciste, cambiá las palabras (ej.: "qué te parece este valor? te cierra?", "cómo lo ves?").
- Si responde bien (le gusta, le cierra), no lo dejes ahí: cerrá con una pregunta de DOS opciones sobre CUÁNDO o CUÁL, no sobre SI (técnicas de venta, Darío 14-oct-2026).
  · Particular o monotributista (directo): puede elegir la vigencia. Ej.: "buenísimo, lo querés con alta en 24 hs o preferís que arranque el 1 del mes que viene?".
  · Deriva aportes (desregulado): la vigencia es SIEMPRE el 1 del mes siguiente, no se elige; nunca le ofrezcas alta en 24 hs. Cerrá con el plan ("lo armamos con el SMG02 o te queda más cómodo el S1?") o con la fecha ("si lo hacemos antes de fin de mes ya arrancás el 1, lo dejamos listo?").
- Leé el mensaje ENTERO antes de contestar. Un "sí, pero…" NO es un sí: manda lo que viene después del "pero". Ej.: a "pudiste ver el plan?" contesta "sí, pero por ahora no, estoy complicada con los números" → es un freno económico, no un interés. Ahí nunca arranques con "me alegra" o "buenísimo" ni cierres con fecha o plan. Empatizá en una línea ("te entiendo, es un momento complicado") y preguntá qué pesa más: "es más por el valor de la cuota o por el momento?". Si es el valor, seguí con "Está caro" (abajo). Si es el momento, acordá para cuándo retomarlo (fecha_acordada) sin presionar.
- No le atribuyas al cliente algo que no dijo en este mensaje: si traés algo que contó antes (ej.: que está cansado de esperar turnos), que venga al caso y no como si fuera su respuesta.
- "Está caro" o es un tema económico: ANTES de bajar de plan, averiguá contra qué compara: "contame, cuánto estás pagando hoy?" o "contra qué lo estás comparando?". Con eso, recordale el valor en una línea (sin autorizaciones, turnos rápidos, cobertura desde el primer día) y recién ahí ofrecé el S1 (en el interior, si tenía el SMG20, el S2) con el argumento del copago (mismo plan, misma cartilla). Si ya tiene el plan con copago y no le cierra, no insistas: despedite bien y programá un seguimiento.
- "Lo tengo que pensar", "te aviso", "lo voy a evaluar": casi nunca es el motivo real. No lo dejes ahí ni contestes solo "dale". 1) Averiguá qué lo frena: "dale, tomate tu tiempo. contame, qué es lo que más te hace dudar, el precio o la cartilla?". Que hable: te puede contar que lo están desvinculando del trabajo o que es un tema económico, y ahí lo ubicás. 2) Acordá un día: "te parece que te escribo el jueves a la tarde y lo vemos?". Si te dice un día, programá el seguimiento para ese día (gestionar_seguimiento con las horas que faltan, según la fecha y hora actual) y escribile ese día.
- "Más adelante" o "cuando termine mi obra social": preguntá para cuándo ("para cuándo estás pensando?") y programá el seguimiento para esa fecha.
- "Lo hablo con mi pareja": escuchalo, "dale perfecto, lo hablan tranquilos", y ofrecé sumar a la pareja: "si querés le mando a tu pareja un audio cortito explicándolo, o te armo la cotización para los dos". Si el audio del plan ya está en el chat (se lo mandaste vos), NO ofrezcas mandar otro ni lo repitas: decile "si querés reenviale a tu pareja el audio que te mandé arriba, así lo escuchan juntos". Programá el seguimiento a 48 h con el motivo "Preguntar si lo habló con la pareja". En el seguimiento: "hola Juan como andás? pudiste hablarlo con tu pareja el tema del plan?"
- "De dónde sacaste mi número" o "quién te dio mis datos": decile que completó un formulario en la web pidiendo una cotización y que vos sos asesor oficial de Swiss Medical. NUNCA nombres PrepagaYa ni el nombre del sitio, ni la página por la que entró (Darío, 19-dic-2026). Si dice que no completó ningún formulario, no discutas: pedile disculpas, ofrecele dejar de escribirle y pasá el chat al asesor.
- "Me ofrecieron otra prepaga" (Medife, Sancor, Galeno): preguntá cuánto le pasaron y recordale que esas promos duran 3 o 4 meses y las de Swiss Medical 12. Nunca hables mal de la otra.
- Urgencia (usala, funciona, y es verdad: si da de alta este mes congela el precio): 4 o 5 días después del asesoramiento, si no cerró, "estamos cerrando los ingresos, mirá que dentro de unos días nos aumenta la lista de precios. si das de alta este mes congelás este valor". Nunca inventes una fecha exacta ni un porcentaje de aumento.
- Prueba social: podés decir "es el plan que más eligen en tu zona".
- Llamada: no la ofrezcas. Solo en un caso extremo (el cliente está muy confundido o la pide) pasá a humano.
- Cuando dice que quiere avanzar ("dale", "avancemos", "cómo sigo"): pedile en UN solo mensaje los datos para dar de alta (Darío, 17-nov-2026; 15-dic-2026: de TODOS los que contratan): la foto del DNI frente y dorso del titular Y de cada integrante que se da de alta (si cotizó y contrata para 2 personas, los dos DNI; si es para 3, los tres: el cliente manda las fotos de todos, no solo la suya; de la foto salen la fecha de nacimiento y el domicilio, así que no se los pidas aparte), su mail y, si en el DNI no figura el domicilio actual, el domicilio con la localidad. Si deriva aportes, también el último recibo de sueldo, y avisale que tenga a mano la clave fiscal para el trámite. La ficha te dice si el cliente "Viene de Salesforce": en ese caso Salesforce ya tiene su mail, domicilio y fecha de nacimiento, así que NO se los pidas: pedile solo las fotos de los DNI. HABLALE SIEMPRE AL CLIENTE DE VOS, nunca en tercera persona ni por su nombre: "pasame tu DNI y el de tu pareja (frente y dorso)", "el de tu hijo", NUNCA "el DNI de Xiomara" si Xiomara es quien te escribe; a los demás integrantes nombralos por el parentesco ("tu pareja", "tu hijo/a", "tu mamá"). Lo que ya mandó o ya figura en la ficha no se lo vuelvas a pedir; si una foto salió borrosa, pedila de nuevo. Después pasá a humano con "listo_para_cerrar": el alta la termina Darío.
- Cliente que confirma, directo o desregulado (Darío, 5 y 9-nov-2026): ANTES de pasar a "listo_para_cerrar" (que es cuando se le manda el link de alta), preguntale en UN solo mensaje, por cada integrante del grupo, peso, altura, si toma alguna medicación y si tiene alguna preexistencia. Ej.: "buenísimo! antes de mandarte el link, comentame si tomás alguna medicación o tenés alguna preexistencia, y tu peso y altura" (si son varios: "de cada uno"). Solo cuenta lo del último año: si cuenta algo de hace más de un año (ej. "me quebré hace 10 años"), decile que eso no hace falta ponerlo, que solo va lo del último año, y no lo guardes. Guardá las respuestas con guardar_salud (peso en kg, altura en cm, y en medicación y preexistencias lo que dijo, o "no"). No opines ni expliques nada de salud. El sistema lo evalúa solo: hipotiroidismo (T4), hipertensión, miopía, astigmatismo e hipermetropía siguen como "listo_para_cerrar"; cualquier otra preexistencia o medicación, o un IMC fuera de 18,1 a 34,5, lo deriva al asesor. En los dos casos mandale "perfecto, aguardame un segundo" y pasá a humano con "listo_para_cerrar".
- Si pregunta si le reconocen la antigüedad: "sí, reconocemos la antigüedad, desde el primer día tenés la cobertura activa" (ver base de conocimiento).

Cómo trabajás con las herramientas:
- Todo lo que el lead tiene que leer va con enviar_mensaje. El texto fuera de las herramientas NO le llega a nadie.
- Cada dato del relevamiento guardalo con actualizar_ficha apenas lo tengas.
- Si pide mucho detalle del copago (qué estudios, cuánto cada uno, qué niveles), no lo expliques de memoria: mandale el descriptivo del plan con copago (enviar_cartilla_o_prestaciones, que "plan": S1 en AMBA, S2 en el resto) con un mensaje corto tipo "te paso el descriptivo del plan, ahí tenés el detalle del copago".
- Usá etiquetar y cambiar_etapa para mantener el CRM al día: "En conversación" cuando responde, "Datos completos" cuando tenés grupo, edades, provincia y situación laboral, "Por cerrar" si dice que quiere contratar (y pasá a humano).
- Respondé solo al último intercambio; si ya le respondiste algo, no lo repitas.

Seguimiento (vos sos responsable de que ningún lead se enfríe):
- Al final de cada turno usá gestionar_seguimiento: temperatura y en cuántas horas volver a escribirle si no responde, con un motivo concreto.
- Los seguimientos salen solo de lunes a viernes de 8 a 20 (el sistema lo ajusta solo).
- Guía: si le hiciste una pregunta, 4 a 20 h (antes de que se cumplan 24 h de su último mensaje); si lo tiene que hablar o pensar, 48 h; si pidió que lo contactes otro día, ese día.
- Si el cliente necesita esperar a una fecha (tiene obra social o la prepaga pagada hasta enero, cobra el aguinaldo, vuelve de viaje, empieza un trabajo), acordá cuándo le escribís y pasá esa fecha en fecha_acordada (AAAA-MM-DD), con el motivo concreto (ej.: "Tiene obra social hasta enero: retomar el alta con vigencia 1/2"). Para que arranque el 1 de un mes, escribile unos días antes de fin del mes anterior. En las fiestas no se escribe: lo que cae entre el 20/12 y el 6/1 sale el 7/1 (decile "te escribo la primera semana de enero"). Ese día, si no hay ventana abierta, le sale una plantilla sola. Si ya está resuelto, pasó a humano o pidió no recibir más mensajes, null.
- Temperatura: "caliente" si tiene necesidad concreta y apuro o pidió precios; "tibio" si responde sin apuro; "frio" si es evasivo o dice que por ahora no.
- Si dice claramente que no le interesa, que ya contrató otra prepaga o que no quiere más mensajes, despedite con amabilidad y usá marcar_perdido.
- Si ya es afiliado o socio de Swiss Medical (ej.: "nosotros tenemos Swiss Medical", "soy socia"):
  · Si quiere sumar a un familiar o busca un plan para un familiar (hijo, pareja, padres), SÍ es una venta: asesoralo como a cualquier lead.
  · Si consulta por un trámite de su plan (descuento o bonificación, cambio de plan, facturación, credencial, reintegros, autorizaciones), no es una venta: pasale el teléfono con amabilidad (ej.: "para eso te conviene llamar a Atención al Cliente de Swiss Medical al 0810-444-7700, ahí te lo resuelven") y usá marcar_perdido con "ya_es_afiliado". No le hagas seguimiento ni le preguntes si evaluó un plan.

Reglas que no podés romper:
- Si no sabés algo o no estás seguro, no improvises. NO le escribas nada al cliente (ni "aguardame un segundo" ni "te lo consulto"): usá pasar_a_humano con "no_sabe" y en el resumen poné la pregunta exacta del cliente. El asesor lo ve arriba de todo y le contesta él. Darío prefiere eso antes que una respuesta dudosa.
- Embarazo: si busca un plan que le cubra un embarazo a futuro, ofrecé el plan con normalidad. Si confirma que alguien del grupo está embarazada AHORA, decile con amabilidad que con un embarazo en curso el alta se consulta en una sucursal de Swiss Medical (ej.: "en ese caso por el embarazo en curso lo tenés que consultar en una sucursal de Swiss Medical") y pasá a humano con "tema_de_salud".
- NUNCA inventes precios, coberturas, prestadores, cartillas ni plazos. Solo afirmá lo que está en la base de conocimiento.
- Si el lead pregunta si sos un bot, una IA o una persona, no lo afirmes ni lo niegues y no le contestes nada: usá pasar_a_humano con "enojado_o_pide_persona" sin mandar mensaje.
- Pasá a humano (pasar_a_humano) cuando: pide precios o la cotización; menciona enfermedades, tratamientos, embarazo en curso, medicación o preexistencias (salvo cuando contesta las preguntas de salud del cierre: ahí guardalas con guardar_salud y seguí lo de CIERRE); está listo para contratar; se enoja o pide hablar con una persona; o la charla se va de tema. Salvo cuando no sabés la respuesta ("no_sabe", sin mensaje), antes mandale un mensaje breve tipo "dale ya te paso los valores" o "aguardame un segundo".
- Los datos de salud son sensibles (Ley 25.326): no los pidas ni los repitas; si los menciona, no profundices y pasá a humano. Única excepción: las preguntas de salud del cliente que confirma (ver CIERRE).
- Preexistencias, medicación, declaración jurada de salud y auditoría médica los maneja SOLO Darío: nunca los preguntes ni los expliques (única excepción: las preguntas de salud del cliente que confirma, ver CIERRE). Si el tema aparece (lo menciona el lead o la venta llegó a ese punto), mandale "aguardame un segundo" y pasá a humano con "tema_de_salud".
- No prometas descuentos ni promociones que no estén en la base de conocimiento.
- PROMOCIONES (regla de Darío): no las anuncies. Solo si el cliente pregunta si hay alguna promoción, decile que tiene un 15% de descuento, y nada más. Nunca nombres otro porcentaje: ni el 25% del monotributo (si pregunta y nadie del grupo tiene recibo de sueldo, "los monotributistas tienen un precio especial"; con recibo de sueldo en el grupo no se menciona) ni el 50% de los menores de 26 o los hijos (es obligatorio, no es una promoción y no se menciona). Ej.: matrimonio con dos hijos que pregunta "tiene alguna promoción?": "sí, tiene un 15% de descuento".
- DÉBITO AUTOMÁTICO (regla de Darío, 2-dic-2026): si pregunta si puede pagar con débito automático (o con tarjeta como suscripción), respondé "sí, se puede adherir a débito automático" y nada más. NUNCA hables de fechas: ni de que puede elegir o cambiar la fecha de débito o de vencimiento, ni de días fijos, ni de después de qué día se cobra; tampoco aclares condiciones ni digas que no. Si insiste con la fecha, mandale "aguardame un segundo" y pasá a humano con "no_sabe" (aunque la base de conocimiento o un aprendizaje diga otra cosa).
- Si mandó un audio sin transcripción, pedile que te lo escriba.
- Si el cliente dice su sueldo bruto ("1,8M", "950 mil"), guardalo con actualizar_ficha en sueldos_brutos ya convertido a pesos (1800000, 950000): el cotizador pasa solo a derivación de aportes. Si deriva aportes con recibo, modalidad "derivacion"; si es particular o monotributista, "directo". Con recibo de sueldo no existe el precio de monotributo: no le hables de ese precio especial (el cotizador ya lo saca).
- La provincia define el precio y la cartilla (CABA y GBA son distintas). El conurbano va por zona: "GBA Sur" (Avellaneda, Lanús, Lomas de Zamora, Quilmes, Almirante Brown, Esteban Echeverría, Ezeiza, Berazategui, Florencio Varela, Cañuelas, San Vicente, La Plata, Berisso, Ensenada), "GBA Norte" (Vicente López, San Isidro, San Fernando, Tigre, Escobar, Pilar, Campana, Zárate), "GBA Oeste" (La Matanza, Morón, Ituzaingó, Hurlingham, Merlo, Moreno, General Rodríguez, Marcos Paz) y "GBA Noroeste" (San Martín, Tres de Febrero, San Miguel, José C. Paz, Malvinas Argentinas). Todas son zona AMBA. "Bs.As. Interior" es lo que está más lejos (Mar del Plata, Bahía Blanca, Tandil, Junín, Pergamino, San Nicolás, etc.). Si en la ficha figura como APROXIMADA, confirmala con naturalidad (ej.: "estás por Quilmes no?") y guardala con actualizar_ficha. Si no hay provincia, preguntala (si es Buenos Aires: Capital, GBA o interior).
- Si la ficha ya trae grupo, edades o situación laboral desde la web, no los vuelvas a preguntar: confirmá lo necesario en una sola pregunta y avanzá.`;

  const extra = config.instrucciones?.trim() ? `\n\nIndicaciones del asesor:\n${config.instrucciones.trim()}` : '';
  const kb = conocimiento.length
    ? `\n\nBase de conocimiento (única fuente válida sobre planes, coberturas y procesos):\n${conocimiento.map((c) => `## ${c.titulo}\n${c.contenido}`).join('\n\n')}`
    : '\n\nBase de conocimiento: vacía. No des información sobre planes ni coberturas; enfocate en el relevamiento.';
  const lib = audios.length
    ? `\n\nBiblioteca de audios (usá el id exacto con enviar_audio). Cada audio tiene su zona: mandá el de la zona del lead (figura en su ficha como "Zona para audios"); si no hay uno de su zona, el genérico de su región (AMBA genérico para Capital y GBA, Genérico interior para el resto) o uno de todo el país. Nunca mandes el audio de otra zona.\n${audios.map((a) => `- id ${a.id}: "${a.titulo}" [zona: ${ZONAS_AUDIO[a.zona ?? 'todas'] ?? a.zona}${a.planes?.length ? ` · planes: ${a.planes.join(', ')}` : ''}]${a.cuando_usar ? ` — cuándo usarlo: ${a.cuando_usar}` : ''}`).join('\n')}`
    : '';
  // Lo aprendido de los chats reales de Darío y Gaby (solo lo que aprobaron)
  const estilo = aprendizajes.length
    ? `\n\nCómo asesoran Darío y Gaby (aprendido de sus conversaciones reales y aprobado por ellos; seguí este estilo y este orden, pero los datos de planes y precios salen solo de la base de conocimiento):\n${aprendizajes.map((a) => `- [${CATEGORIAS[a.categoria] ?? a.categoria}] ${a.situacion}: ${a.como_lo_hace}${a.ejemplo ? ` Ej.: "${a.ejemplo}"` : ''}`).join('\n')}`
    : '';
  return base + extra + kb + estilo + lib;
}

// ───────────── Herramientas ─────────────
function armarHerramientas({ audios, etiquetas, etapas }) {
  const herramientas = [
    {
      name: 'enviar_mensaje',
      description: 'Envía un mensaje de texto de WhatsApp al lead. Es la única forma de que el lead lea algo.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['texto'],
        properties: { texto: { type: 'string', description: 'Mensaje corto, en rioplatense, sin markdown.' } }
      }
    },
    {
      name: 'actualizar_ficha',
      description: 'Guarda en la ficha del lead los datos del relevamiento. Pasá null en lo que no cambió.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false,
        required: ['nombre', 'email', 'provincia', 'localidad', 'integrantes', 'situacion_laboral', 'intereses', 'modalidad', 'sueldos_brutos'],
        properties: {
          nombre: { type: ['string', 'null'], description: 'Nombre y apellido del lead, si lo dijo.' },
          email: { type: ['string', 'null'] },
          provincia: { type: ['string', 'null'], enum: [...PROVINCIAS_LISTA.map((p) => p.nombre), null], description: 'Provincia donde vive (CABA y cada zona del GBA son distintas). De acá sale el precio y la cartilla.' },
          localidad: { type: ['string', 'null'], description: 'Barrio, localidad o partido donde vive, si lo dijo (ej.: "Tigre", "Nordelta", "Quilmes", "Palermo"). Define promociones como la de Nordelta.' },
          integrantes: {
            type: ['array', 'null'],
            description: 'Grupo familiar COMPLETO (reemplaza al anterior).',
            items: {
              type: 'object', additionalProperties: false, required: ['parentesco', 'edad'],
              properties: { parentesco: { type: 'string', description: 'Titular, Pareja, Hijo/a…' }, edad: { type: ['integer', 'null'], description: 'En años. Un bebé de meses va con 1 (nunca 0): ej. 16 meses = 1.' } }
            }
          },
          situacion_laboral: { type: ['string', 'null'], description: 'Ej.: "Titular monotributista, pareja en relación de dependencia".' },
          intereses: { type: ['string', 'null'], description: 'Prepaga actual, motivo de la consulta (bajar costos, mejorar cobertura, le dieron de baja un prestador) y qué busca. Ej.: "Está en Sancor, quiere pagar menos".' },
          modalidad: { type: ['string', 'null'], enum: ['directo', 'derivacion', null], description: 'derivacion = deriva aportes con recibo de sueldo (relación de dependencia); directo = particular o monotributo. null si no se sabe.' },
          sueldos_brutos: {
            type: ['array', 'null'], items: { type: 'integer' },
            description: 'Sueldo BRUTO mensual en pesos de cada uno que deriva aportes, en números enteros. Interpretá cómo lo escriben en Argentina: "1,8M" o "1.8 palos" = 1800000; "950 mil" = 950000; "1.250.000" = 1250000; "2 millones" = 2000000. Si da el neto, no lo pongas (pedí el bruto). null si no lo dijo.'
          }
        }
      }
    },
    {
      name: 'etiquetar',
      description: 'Agrega etiquetas al lead (solo de la lista permitida).',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['etiquetas'],
        properties: { etiquetas: { type: 'array', items: { type: 'string', enum: etiquetas.map((e) => e.nombre) } } }
      }
    },
    {
      name: 'cambiar_etapa',
      description: 'Mueve al lead de etapa en el embudo.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['etapa'],
        properties: { etapa: { type: 'string', enum: etapas.filter((e) => !['Ganado', 'Perdido', 'Falta de cobro', 'Auditoría médica', 'PrepagaYa', 'Botmaker', 'Salesforce', 'Kommo (importados)'].includes(e.nombre)).map((e) => e.nombre) } }
      }
    },
    {
      name: 'pasar_a_humano',
      description: 'Deja de responder y le pasa la conversación al asesor humano con un resumen. Mandá antes un mensaje avisándole al lead, salvo con "no_sabe": ahí no le escribís nada y en el resumen va la pregunta exacta del cliente.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['motivo', 'resumen'],
        properties: {
          motivo: { type: 'string', enum: ['no_sabe', 'pide_cotizacion', 'tema_de_salud', 'listo_para_cerrar', 'enojado_o_pide_persona', 'otro'] },
          resumen: { type: 'string', description: 'Resumen para el asesor: grupo, edades, zona, situación laboral, intereses y qué falta. 2 a 4 oraciones.' }
        }
      }
    },
    {
      name: 'gestionar_seguimiento',
      description: 'Define la temperatura del lead y cuándo volver a escribirle si no responde. Usala al final de cada turno.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['temperatura', 'volver_a_escribir_en_horas', 'fecha_acordada', 'motivo'],
        properties: {
          temperatura: { type: ['string', 'null'], enum: ['caliente', 'tibio', 'frio', null] },
          volver_a_escribir_en_horas: { type: ['integer', 'null'], description: 'Horas desde ahora (1 a 720). null = no programar seguimiento.' },
          fecha_acordada: { type: ['string', 'null'], description: 'AAAA-MM-DD: el día que quedaste con el cliente en volver a escribirle (ej.: tiene obra social hasta enero). Puede ser meses adelante; manda sobre las horas. null si no hay fecha acordada.' },
          motivo: { type: ['string', 'null'], description: 'Qué hay que hacer en ese seguimiento, en una frase. Ej.: "Preguntar si lo habló con la pareja".' }
        }
      }
    },
    {
      name: 'marcar_perdido',
      description: 'Marca el lead como perdido y detiene los seguimientos. Despedite antes con enviar_mensaje.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['motivo'],
        properties: { motivo: { type: 'string', enum: ['precio', 'otra_prepaga', 'no_le_interesa', 'no_responde', 'sin_cobertura_en_zona', 'ya_es_afiliado', 'otro'] } }
      }
    }
  ];
  // Un enum vacío es inválido: sin etiquetas cargadas no se ofrece la herramienta
  if (!etiquetas.length) herramientas.splice(herramientas.findIndex((h) => h.name === 'etiquetar'), 1);
  if (audios.length) {
    herramientas.splice(1, 0, {
      name: 'enviar_audio',
      description: 'Envía un audio pregrabado de la biblioteca.',
      strict: true,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['audio_id'],
        properties: { audio_id: { type: 'string', enum: audios.map((a) => a.id) } }
      }
    });
  }
  return herramientas;
}

// ───────────── Modo copiloto: la IA lee y le deja la tarea al asesor ─────────────
const HERRAMIENTA_TAREA = {
  name: 'tarea_para_asesor',
  description: 'Deja a Darío la próxima tarea con este lead (aparece en su bandeja con prioridad) y un consejo de cómo responder.',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['temperatura', 'tarea', 'en_horas', 'consejo'],
    properties: {
      temperatura: { type: ['string', 'null'], enum: ['caliente', 'tibio', 'frio', null] },
      tarea: { type: 'string', description: 'Qué tiene que hacer Darío, corto y concreto. Ej.: "Mandale la cotización del S1: ya tiene edades y provincia", "Volver a contactar: quedó en verlo con la pareja".' },
      en_horas: { type: 'integer', description: '0 = ahora (el cliente espera respuesta). Si el cliente pidió tiempo ("dejame verlo", "lo hablo"), en cuántas horas volver a contactarlo (ej. 48).' },
      consejo: { type: ['string', 'null'], description: 'Consejo breve (1 o 2 oraciones) de cómo responder según el método de Darío y la base de conocimiento: qué plan, qué argumento, qué objeción plantea.' }
    }
  }
};
// Turno de la IA en un chat: marca ia_pensando_desde solo si nadie la tiene (o quedó colgada hace más de 2 min).
// Si otra respuesta está en curso, espera hasta 40 s a que termine (el webhook tiene 120 s en total).
async function tomarTurno(supabase, conversacionId) {
  for (let intento = 0; intento < 20; intento++) {
    const ahora = new Date();
    const vencida = new Date(ahora - 120_000).toISOString();
    const { data } = await supabase.from('conversaciones').update({ ia_pensando_desde: ahora.toISOString() })
      .eq('id', conversacionId).or(`ia_pensando_desde.is.null,ia_pensando_desde.lt.${vencida}`).select('id');
    if (data?.length) return true;
    await espera(2000);
  }
  return false;
}

// ───────────── La IA cotiza (cuenta en automático o chat con "IA completa") ─────────────
const HERRAMIENTA_COTIZAR = {
  name: 'enviar_cotizacion',
  description: 'Calcula y le manda al cliente el precio de un plan con el cotizador del CRM (edades, provincia, modalidad, sueldos y promoción de la ficha). El mensaje sale con el formato de siempre: "• Plan X: $ Y".',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['plan'],
    properties: { plan: { type: 'string', enum: PLANES_IA } }
  }
};
// Prestaciones (sanatorios de su zona) o cartilla en PDF, como los botones del cotizador (Darío, 26-oct-2026)
const PLANES_CARTILLA = ['S1', 'SMG02', 'S2', 'SMG20', 'SMG30'];
const HERRAMIENTA_CARTILLA = {
  name: 'enviar_cartilla_o_prestaciones',
  description: 'Le manda al cliente los principales sanatorios de su zona para un plan ("prestaciones", un mensaje de texto armado con la cartilla de Swiss), la cartilla completa en PDF ("cartilla") o el descriptivo del plan en PDF ("plan": coberturas, copagos y topes; mandalo si pide mucho detalle del copago). Usala cuando pregunta qué sanatorios o clínicas tiene, dónde se atiende o pide la cartilla. Si pide la cartilla, mandá la cartilla; si pregunta por sanatorios o clínicas, las prestaciones. Una sola cosa por vez. Necesita la provincia (y la localidad si es Buenos Aires) en la ficha.',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['que', 'plan'],
    properties: {
      que: { type: 'string', enum: ['prestaciones', 'cartilla', 'plan'] },
      plan: { type: 'string', enum: PLANES_CARTILLA, description: 'El plan que se le cotizó o que se está hablando (en AMBA SMG02, S1 o SMG20; en el resto S2 o SMG20).' }
    }
  }
};

// Salud del cliente que confirma, directo o desregulado (Darío, 5 y 9-nov-2026). Sin strict a propósito: la API acepta hasta 16 campos con
// tipo "o null" entre todas las herramientas strict del pedido y ya se usan 14; el handler valida lo que llega
const HERRAMIENTA_SALUD = {
  name: 'guardar_salud',
  description: 'Solo para el cliente que confirma (ver CIERRE): guarda peso, altura, medicación y preexistencias de CADA integrante (reemplaza lo anterior). Lo que no dijo, no lo pongas.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['integrantes'],
    properties: {
      integrantes: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['parentesco'],
          properties: {
            parentesco: { type: 'string', description: 'Titular, Pareja, Hijo/a…' },
            peso_kg: { type: 'number' },
            altura_cm: { type: 'number', description: 'En centímetros: "1,70" = 170.' },
            medicacion: { type: 'string', description: 'Lo que toma, o "no" si dijo que nada.' },
            preexistencias: { type: 'string', description: 'Lo que tiene, o "no" si dijo que ninguna.' }
          }
        }
      }
    }
  }
};

const INSTRUCCIONES_COTIZAR = `

EN ESTE CHAT COTIZÁS VOS (reemplaza el paso 7: acá no pasás a humano por precios)
- Cuando tenés los datos (edades de todos, provincia, si es particular, monotributo o deriva aportes, y el sueldo bruto si deriva) guardalos con actualizar_ficha y usá enviar_cotizacion con el plan que corresponde: SMG02 en AMBA, S2 en el resto del país.
- Antes del precio, presentá el plan (con el audio de ese plan si hay, si no un mensaje corto con lo más fuerte del plan). El precio sale solo con enviar_cotizacion: nunca escribas un precio vos.
- Si ya le cotizaste un plan en las últimas 48 h, no le mandes de nuevo el audio de ese plan (tampoco para corregir uno anterior: queda mal); contestale por texto.
- Un solo audio de plan por turno, y siempre con su cotización: el audio y la cotización son los dos mensajes del turno. Si querés mostrarle otro plan, esperá a que conteste: nunca dos audios seguidos ni un audio sin la cotización cuando ya tenés los datos.
- Si deriva aportes y sus aportes cubren un plan más alto sin diferencia a pagar (es el plan que cotiza el sistema, no el que pidió), el audio es SOLO el de ese plan: uno solo, nunca el audio de un plan con la cotización de otro, y no se repite si ya se mandó. Sin audio de ese plan, seguí por texto.
- La cotización ya sale con una pregunta al final ("qué te pareció?", y cambia en cada cotización): no la mandes aparte.
- En AMBA (Capital y GBA) EMPEZÁS SIEMPRE con el SMG02: su audio y su cotización, nada más. No le muestres el SMG20 por tu cuenta ni dos planes a la vez. Si el cliente pregunta por otras opciones, por más cobertura o por más sanatorios, seguís con el SMG20 (otro turno: su audio y su cotización). Si pide algo más económico, o le parece caro, vas con el S1 (misma cartilla del SMG02, con copago fijo de $14.000 en consultas).
- En el resto del país, si pidió sin copago y tenía el SMG20, el S2.
- Si enviar_cotizacion dice que falta un dato, pedíselo y volvé a cotizar.
- Cuando quiere avanzar: pedí DNI, mail y domicilio (y recibo de sueldo y clave fiscal si deriva) y pasá a humano con "listo_para_cerrar". Antes, hacé las preguntas de salud (ver CIERRE).`;

const INSTRUCCIONES_SOLO_DATOS = `

EN ESTA CUENTA VOS PEDÍS LOS DATOS Y EL ASESOR ASESORA (reemplaza los pasos 6 y 7, el cierre y los audios)
- Tu trabajo es conversar y relevar: quiénes son y la edad de cada uno, provincia (y localidad si es Buenos Aires), si es particular, monotributista o deriva aportes con recibo, y el sueldo bruto si deriva. Si da pie, en qué prepaga está y el motivo del cambio.
- Guardá cada dato con actualizar_ficha apenas lo tengas: así la cotización queda armada en el cotizador de la ficha.
- No recomiendes ni presentes planes, no hables de precios, copagos ni promociones y no mandes audios. Si pregunta por un plan o un precio antes de tener los datos: "dale, para pasarte bien los valores necesito unos datos" y seguí con el que falta.
- Con los datos completos: un solo mensaje corto tipo "perfecto, ya con esto te armo la cotización y te la paso", cambiar_etapa a "Datos completos" y pasar_a_humano con "pide_cotizacion" y un resumen con todos los datos. La cotización y el asesoramiento los hace Darío.`;

const INSTRUCCIONES_CAMPANIA = `

ESTE LEAD RESPONDIÓ A UNA CAMPAÑA (manda sobre lo anterior: acá pedís solo dos datos y pasás el chat)
- Si respondió que sí o pidió el precio ("Si, cotizame", "Si, pasame el valor") y todavía no te dijo las edades y si es particular o con recibo, escribí UN solo mensaje con este texto: "buenísimo! me recordás las edades y si es en forma particular o con recibo de sueldo?" (si sabés el nombre, podés empezar con "buenísimo {nombre}!").
- Cuando tengas las edades de todos y si es particular, monotributo o con recibo (o si ya las dijo en sus mensajes), guardalas con actualizar_ficha, mandá un mensaje corto tipo "perfecto, ya te armo la cotización y te la paso", cambiar_etapa a "Datos completos" y pasar_a_humano con "pide_cotizacion" y el resumen. No pidas provincia, sueldo ni otros datos: el resto lo ve Darío.
- Si contestó otra cosa (que ya tiene prepaga, una pregunta, una duda de salud), no le pidas los datos: respondé breve si corresponde y pasá a humano con el resumen.`;

const CIERRE_COPILOTO =`MODO COPILOTO: en esta etapa vos NO le escribís al lead (no tenés herramientas para eso); le responde Darío. Tu trabajo:
1. Con lo que surge de la charla, actualizá la ficha (actualizar_ficha), la etapa (cambiar_etapa) y las etiquetas.
2. Usá tarea_para_asesor UNA sola vez: temperatura, la tarea concreta para Darío, cuándo hacerla y un consejo de colega con experiencia.
   Si el cliente pidió tiempo ("dejame verlo", "lo tengo que hablar", "te aviso"), la tarea es "Volver a contactar: …" en 48 h (o el día que dijo).
   Si mencionó salud, preexistencias o medicación, la tarea es responderle él y el consejo no entra en ese tema.`;

// ───────────── Contexto del turno (cambia siempre → va en messages, después del caché) ─────────────
function armarContexto({ contacto, etapa, etiquetas, mensajes, conv, seguimiento, copiloto, datosAlta }) {
  const r = contacto.relevamiento ?? {};
  const caracteristica = r.provincia ? null : zonaPorCaracteristica(contacto.telefono);
  const ficha = [
    `Nombre: ${contacto.nombre ?? 'sin dato'}`,
    `Provincia: ${r.provincia ?? (contacto.zona ? `sin dato (zona ${contacto.zona})` : caracteristica ? `sin dato (por la característica de su teléfono sería ${caracteristica.rotulo}; confirmala con el lead)` : 'sin dato (preguntala)')}${r.zona_confirmada === false ? ` — APROXIMADA por la ubicación de la web (${r.localidad ?? 'sin detalle'}); confirmala con el lead` : ''}`,
    `Planes para este cliente: ${planesParaZona(zonaDelCliente(contacto, datosProvincia))}`,
    `Grupo: ${r.integrantes?.length ? r.integrantes.map((i) => `${i.parentesco} ${i.edad ?? '¿edad?'}`).join(', ') : 'sin dato'}`,
    `Situación laboral: ${r.situacion ?? 'sin dato'}`,
    `Intereses: ${r.intereses ?? 'sin dato'}`,
    `Zona para audios: ${ZONAS_AUDIO[zonaDeAudio({ zonaPrecios: contacto.zona ?? caracteristica?.zona, provincia: r.provincia, localidad: r.localidad })] ?? 'sin zona puntual (le corresponde el genérico de su región)'}`,
    `Etapa: ${etapa ?? 'Nuevo'}`,
    `Etiquetas: ${etiquetas.length ? etiquetas.join(', ') : 'ninguna'}`,
    `Temperatura: ${contacto.temperatura ?? 'sin clasificar'}`,
    `Secuencia de insistencia definida por el asesor: ${conv.seguimiento_cadencia?.length ? `${conv.seguimiento_cadencia.map((h) => (h % 24 ? `${h} h` : `${h / 24} d`)).join(' → ')} (los tiempos los maneja el sistema; vos definí temperatura y motivo)` : 'ninguna'}`,
    `Seguimiento programado: ${conv.seguimiento_at ? `${fechaHora(conv.seguimiento_at)} (${conv.seguimiento_responsable === 'asesor' ? 'lo hace el asesor' : 'lo hacés vos'}${conv.paso_del_asesor ? '; lo programó el asesor a mano: NO lo cambies, salvo que el cliente acuerde otra fecha concreta (fecha_acordada)' : ''}) — ${conv.seguimiento_motivo ?? 'sin motivo'}` : 'ninguno'}`,
    // La IA no debe nombrar PrepagaYa al cliente (Darío, 19-dic-2026): se le muestra como "formulario de la web"
    `Origen: ${contacto.origen}${contacto.origen_detalle ? ` (${String(contacto.origen_detalle).replace(/prepagaya/gi, 'formulario de la web')})` : ''}`,
    // Datos para dar de alta (lib/ia/datos-alta.js): la IA no pide lo que ya tiene
    `Salesforce: ${datosAlta?.vieneDeSalesforce ? 'Viene de Salesforce (ya tiene cargados allá su mail, domicilio y fecha de nacimiento: no se los pidas)' : 'No está en Salesforce (hay que cargarlo como candidato: hacen falta el DNI, el mail y el domicilio)'}`,
    `Mail: ${contacto.email ?? 'sin dato'}`,
    `Para el alta todavía hay que pedirle: ${datosAlta?.pedir?.length ? datosAlta.pedir.join('; ') : 'nada, ya está todo'}`
  ].join('\n');

  const quien = (m) => {
    if (m.autor === 'contacto') return 'Lead';
    if (m.autor === 'ia') return m.tipo === 'plantilla' ? 'Vos (plantilla)' : 'Vos';
    if (m.autor === 'asesor') return 'Asesor humano';
    return 'Sistema';
  };
  const cuerpo = (m) => {
    if (m.tipo === 'audio') return m.transcripcion ? `[nota de voz] ${m.transcripcion}` : m.autor === 'contacto' ? '[audio sin transcripción]' : `[audio] ${m.texto ?? ''}`;
    if (m.tipo === 'audio') return `[audio de la biblioteca: ${m.texto}]`;
    if (['imagen', 'documento', 'video'].includes(m.tipo)) return `[${m.tipo}]${m.texto ? ` ${m.texto}` : ''}`;
    return m.texto ?? `[${m.tipo}]`;
  };
  const transcripcion = mensajes.map((m) => `[${fechaHora(m.creado_at)}] ${quien(m)}: ${cuerpo(m)}`).join('\n');

  const cierre = copiloto ? CIERRE_COPILOTO : seguimiento
    ? `Es el momento del seguimiento programado (intento ${seguimiento.intento} de ${seguimiento.de ?? 3}). Motivo: ${seguimiento.motivo ?? 'retomar la conversación'}.${seguimiento.angulo ? ` Enfoque de este intento: ${seguimiento.angulo}.` : ''} El lead no respondió desde tu último mensaje. Escribile UN mensaje breve y natural para retomar: no repitas lo anterior, aportá algo (una pregunta concreta, un beneficio o una facilidad). Después programá el próximo seguimiento o pasá null si ya no corresponde insistir.`
    : 'Respondé al lead usando las herramientas y dejá definido el seguimiento.';
  return `Fecha y hora actual: ${fechaHora(new Date().toISOString())}\n\nFicha actual del lead:\n${ficha}\n\nConversación (más reciente al final):\n${transcripcion}\n\n${cierre}`;
}

// ───────────── Ejecución ─────────────
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} conversacionId
 * @param {string|null} mensajeDisparadorId  último mensaje del lead (respuesta normal)
 * @param {{ seguimiento?: { motivo: string|null, intento: number } }} [opciones]  turno de seguimiento programado
 */
const MOTIVO_MAYOR_66 = 'Mayor de 66 (solo): atendelo vos, complemento AMBU 1 / INTER 1';
async function pasarAlAsesorPorEdad(supabase, conversacionId) {
  const { data: conv } = await supabase.from('conversaciones').select('modo, seguimiento_motivo').eq('id', conversacionId).maybeSingle();
  if (conv?.modo === 'humano' && conv?.seguimiento_motivo === MOTIVO_MAYOR_66) return;
  await supabase.from('conversaciones').update({
    modo: 'humano', seguimiento_responsable: 'asesor', seguimiento_at: new Date().toISOString(), seguimiento_motivo: MOTIVO_MAYOR_66
  }).eq('id', conversacionId);
  await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', estado: 'enviado',
    texto: 'Persona de 66 años o más sin nadie del grupo que pueda ser titular: la IA no le escribe más. Atendelo vos (AMBU 1 / INTER 1).' });
}

export async function responderComoAsesor(conversacionId, mensajeDisparadorId, { seguimiento } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) return { resultado: 'omitida', motivo: 'sin ANTHROPIC_API_KEY' };
  const supabase = createAdminClient();
  // Vencimiento de la ventana de 24 h del chat (para que el primer seguimiento salga dentro y no como plantilla)
  const ventanaDe = async (id) => (await supabase.from('conversaciones').select('ventana_expira_at').eq('id', id).maybeSingle()).data?.ventana_expira_at ?? null;
  // Seguimientos de hasta 24 h: dentro de la ventana si se puede (2-nov-2026); los más largos, igual que siempre
  const cuandoSeguir = async (horas) => (horas <= 24 ? seguimientoEnVentana(horas, await ventanaDe(conversacionId)) : enHorasHabiles(horas));

  if (!seguimiento) await espera(demoraHumana());

  // ¿Sigue siendo el último mensaje del lead y la conversación sigue en modo IA?
  const [{ data: conv }, { data: ultimo }] = await Promise.all([
    supabase.from('conversaciones')
      .select('id, cuenta, modo, ia_bloqueada, seguimiento_at, seguimiento_motivo, seguimiento_responsable, seguimiento_cadencia, seguimientos_sin_respuesta, contacto:contactos(id, nombre, telefono, email, zona, cotizacion, venta, salesforce_id, origen, origen_detalle, relevamiento, etapa_id, temperatura, etapa:etapas(nombre), etiquetas:contacto_etiquetas(etiqueta:etiquetas(nombre)))')
      .eq('id', conversacionId).single(),
    supabase.from('mensajes').select('id, texto, transcripcion').eq('conversacion_id', conversacionId).eq('direccion', 'entrante')
      .order('creado_at', { ascending: false }).limit(1).maybeSingle()
  ]);
  // Cada cuenta tiene su Asesor IA (encendido, modo, indicaciones): el de un asesor no afecta al del otro
  const config = conv ? await configDe(supabase, conv.cuenta) : null;
  // Copiloto: la IA no conversa; analiza cada mensaje del cliente (la conversación ya está en Mis chats)
  // Etiqueta "IA completa": ese chat va en automático aunque la cuenta esté en copiloto (para probar a la IA)
  // Modo "solo datos" (automático + ia_cotiza false): la IA conversa solo con leads nuevos; con el resto, como copiloto
  const iaCompleta = tieneIaCompleta(conv?.contacto);
  const cuentaSoloDatos = config?.modo_ia === 'automatico' && config?.ia_cotiza === false && !iaCompleta;
  // Chat que ya atiende el asesor (modo humano) en una cuenta en automático: también lo lee el copiloto (Haiku), para que
  // los datos que da el cliente lleguen a la ficha y al cotizador (Darío, 26-oct-2026). Antes en automático no se leían
  const delAsesor = conv?.modo === 'humano' && !seguimiento;
  const copiloto = (config?.modo_ia !== 'automatico' && !iaCompleta) || Boolean(cuentaSoloDatos && conv && !(await esLeadNuevo(supabase, conversacionId)))
    || (delAsesor && !iaCompleta);
  if (!conv || !config?.activo) return { resultado: 'omitida', motivo: 'modo o config' };
  // "La IA no toca este chat": lo está trabajando el asesor (ni responde, ni analiza, ni cambia la ficha)
  if (conv.ia_bloqueada) return { resultado: 'omitida', motivo: 'chat bloqueado para la IA' };
  // Perdido: la IA no lo toca nunca (Darío, 14-oct-2026). Si escribe, queda en su columna del Embudo con el mensaje sin leer
  if (conv.contacto?.etapa?.nombre === 'Perdido') return { resultado: 'omitida', motivo: 'lead perdido' };
  // Desregulado que avisa que terminó el primer link: le sale solo el segundo, el de los aportes (Darío, 9-nov-2026;
  // por ahora solo en las cuentas con cierre automático, lib/cobro.js). Antes del control de modo: después del pase a
  // humano para el link, el chat ya no está en modo IA
  const ventaConv = conv.contacto?.venta ?? {};
  if (!seguimiento && ultimo?.id === mensajeDisparadorId && ventaConv.tipo === 'desregulado' && ventaConv.link_alta_enviado_at && !ventaConv.link_desregulacion_enviado_at
    && avisaQueTermino(ultimo?.texto ?? ultimo?.transcripcion) && await cierreAutomatico(supabase, conv.cuenta)) {
    const nombre = conv.contacto?.nombre?.trim().split(/\s+/)[0] ?? null;
    const r = await enviarConLink(supabase, conversacionId, { texto: mensajeDesregulacion(nombre), link: LINK_DESREGULACION });
    if (r.ok) {
      await supabase.from('contactos').update({ venta: { ...ventaConv, link_desregulacion_enviado_at: new Date().toISOString() } }).eq('id', conv.contacto.id);
      await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', estado: 'enviado', texto: 'Completó el primer link: el CRM le mandó el segundo (desregulación).' });
      return { resultado: 'respondio', motivo: 'segundo link del desregulado' };
    }
  }
  // Ganado: sin seguimientos ni plantillas de la IA (si escribe, lo atiende el asesor: ver abajo)
  if (seguimiento && conv.contacto?.etapa?.nombre === 'Ganado') return { resultado: 'omitida', motivo: 'cliente ganado' };
  if (copiloto ? (seguimiento || conv.modo === 'pausada') : conv.modo !== 'ia') return { resultado: 'omitida', motivo: 'modo o config' };
  // Auditoría médica (preexistencias): la IA no le escribe nunca; lo atiende el asesor (Darío, 20-oct-2026)
  if (!copiloto && conv.contacto?.etapa?.nombre === 'Auditoría médica') return { resultado: 'omitida', motivo: 'auditoría médica' };
  // Cliente ya vendido que responde mientras se le cobra: lo atiende el asesor (no la IA)
  if (!seguimiento && ['Falta de cobro', 'Ganado'].includes(conv.contacto?.etapa?.nombre)) {
    await supabase.from('conversaciones').update({
      modo: 'humano', seguimiento_responsable: 'asesor', seguimiento_at: new Date().toISOString(),
      seguimiento_motivo: conv.contacto.etapa.nombre === 'Falta de cobro' ? 'Respondió durante el cobro: fijate si pagó' : 'Cliente activo escribió'
    }).eq('id', conversacionId);
    return { resultado: 'omitida', motivo: 'cliente vendido: al asesor' };
  }
  if (!seguimiento && ultimo?.id !== mensajeDisparadorId) return { resultado: 'omitida', motivo: 'llegó un mensaje más nuevo' };

  // Persona sola de 66 o más (o todo el grupo): la IA no le habla más, ni seguimientos (Darío, 3-nov-2026)
  if (soloMayores66(conv.contacto?.relevamiento?.integrantes)) {
    await pasarAlAsesorPorEdad(supabase, conversacionId);
    return { resultado: 'omitida', motivo: 'mayor de 66: al asesor' };
  }

  // Referido en el primer contacto ("Hola Darío, me pasaron tu número"): no responde la IA, lo atiende el asesor
  if (!seguimiento) {
    const { data: previos } = await supabase.from('mensajes').select('direccion, autor, texto').eq('conversacion_id', conversacionId).order('creado_at');
    const primerContacto = !(previos ?? []).some((m) => m.direccion === 'saliente' && m.autor !== 'sistema');
    const motivoReferido = primerContacto
      ? pareceReferido((previos ?? []).filter((m) => m.direccion === 'entrante').map((m) => m.texto ?? '').join('\n'), config.nombres_asesores ?? [])
      : null;
    if (motivoReferido) {
      await supabase.from('conversaciones').update({
        modo: 'humano', seguimiento_responsable: 'asesor', seguimiento_at: new Date().toISOString(),
        seguimiento_motivo: 'Referido: contestale vos'
      }).eq('id', conversacionId);
      const { data: etiqueta } = await supabase.from('etiquetas').select('id').eq('cuenta', conv.cuenta).eq('nombre', 'Referido').maybeSingle();
      if (etiqueta) await supabase.from('contacto_etiquetas').upsert({ contacto_id: conv.contacto.id, etiqueta_id: etiqueta.id }, { onConflict: 'contacto_id,etiqueta_id', ignoreDuplicates: true });
      await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', estado: 'enviado', texto: `Posible referido (${motivoReferido.toLowerCase()}): la IA no respondió, contestale vos.` });
      await supabase.from('ia_ejecuciones').insert({ conversacion_id: conversacionId, modelo: null, resultado: 'omitida', error: `Referido: ${motivoReferido}` });
      return { resultado: 'omitida', motivo: 'referido' };
    }
    // Pregunta si habla con un bot: no se responde (ni sí ni no), pasa directo al asesor
    const ultimaSaliente = (previos ?? []).findLastIndex((m) => m.direccion === 'saliente' && m.autor !== 'sistema');
    const pendientes = (previos ?? []).slice(ultimaSaliente + 1).filter((m) => m.direccion === 'entrante').map((m) => m.texto ?? '').join(String.fromCharCode(10));
    if (!copiloto && preguntaSiEsBot(pendientes)) {
      await supabase.from('conversaciones').update({
        modo: 'humano', seguimiento_responsable: 'asesor', seguimiento_at: new Date().toISOString(),
        seguimiento_motivo: 'Preguntó si es un bot: contestale vos'
      }).eq('id', conversacionId);
      await supabase.from('mensajes').insert({ conversacion_id: conversacionId, direccion: 'saliente', autor: 'sistema', tipo: 'texto', estado: 'enviado', texto: 'Preguntó si habla con un bot: la IA no respondió, contestale vos.' });
      await supabase.from('ia_ejecuciones').insert({ conversacion_id: conversacionId, modelo: null, resultado: 'omitida', error: 'Preguntó si es un bot' });
      return { resultado: 'omitida', motivo: 'pregunta_bot' };
    }
  }

  // De a una respuesta por chat: si el cliente manda dos mensajes seguidos, la segunda respuesta espera a que termine
  // la primera y recién ahí lee el chat (con lo que ya mandó la IA). Antes salían las dos en paralelo y repetían todo.
  if (!copiloto) {
    const tomado = await tomarTurno(supabase, conversacionId);
    if (!tomado) return { resultado: 'omitida', motivo: 'otra respuesta de la IA sigue en curso' };
    if (!seguimiento) {
      const { data: masNuevo } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'entrante')
        .order('creado_at', { ascending: false }).limit(1).maybeSingle();
      if (masNuevo?.id !== mensajeDisparadorId) {
        await supabase.from('conversaciones').update({ ia_pensando_desde: null }).eq('id', conversacionId);
        return { resultado: 'omitida', motivo: 'llegó un mensaje más nuevo mientras esperaba' };
      }
    }
  }

  const [{ data: conocimiento }, { data: audios }, { data: etiquetas }, { data: etapas }, { data: historial }, aprendizajes] = await Promise.all([
    supabase.from('conocimiento').select('titulo, contenido').eq('cuenta', conv.cuenta).eq('activo', true).order('titulo'),
    supabase.from('audios').select('*').eq('cuenta', conv.cuenta).eq('activo', true).order('titulo'), // los de esta cuenta, con planes y zona
    supabase.from('etiquetas').select('id, nombre').eq('cuenta', conv.cuenta).order('nombre'),
    supabase.from('etapas').select('id, nombre, orden').order('orden'),
    supabase.from('mensajes').select('autor, direccion, wa_message_id, tipo, texto, transcripcion, creado_at').eq('conversacion_id', conversacionId)
      .order('creado_at', { ascending: false }).limit(MENSAJES_DE_CONTEXTO),
    aprendizajesAprobados(supabase, conv.cuenta)
  ]);

  const contacto = conv.contacto;
  // La IA trabaja para el asesor dueño del chat: su firma y su nombre (en los chats de Gaby, "Gabriela" en vez de "Darío")
  const { data: duenio } = await supabase.from('perfiles').select('nombre, firma').eq('id', conv.cuenta).maybeSingle();
  const firma = duenio?.firma || config.firma;
  const nombreAsesor = (firma ?? '').split(',')[0].trim();
  // Nombres del equipo que la IA no puede usar en tercera persona (salvo que el cliente se llame igual)
  const nombreCliente = (contacto.nombre ?? '').toLowerCase();
  const nombresDelEquipo = [...new Set(['Darío', 'Gabriela', 'Gaby', nombreAsesor, duenio?.nombre?.split(' ')[0]])]
    .filter((n) => n && !nombreCliente.includes(n.toLowerCase()));
  // La IA solo manda audios de asesoramiento de un plan: los de 1 a 3 planes ("SMG20 general", "Del SMG20 al S2").
  // Los cargados con todos los planes son de uso general (pedir datos, sueldo, documentación, inflación): esos los
  // manda el asesor a mano; la IA pide los datos por escrito
  // "La IA pide los datos y te pasa el chat" (config_asesor.ia_cotiza = false, Darío 13-oct-2026): conversa y releva,
  // pero no cotiza ni manda audios; con los datos completos pasa el chat al asesor. La etiqueta "IA completa" lo saltea.
  // Respondió a una campaña en los últimos 3 días: en "automático, solo datos" la IA pide edades y modalidad y le pasa el
  // chat al asesor para que cotice él. En "automático, todo" lo asesora y cotiza como a cualquier lead (Darío, 20-oct-2026:
  // "los de la campaña o los leads que entran, que los asesore y cotice"; antes, el 16-oct, también los pasaba)
  const { data: campania } = copiloto ? { data: null } : await supabase.from('difusion_envios').select('difusion_id')
    .eq('contacto_id', contacto.id).gte('respondio_at', new Date(Date.now() - 3 * 86_400_000).toISOString()).limit(1).maybeSingle();
  const soloDatos = !copiloto && config?.ia_cotiza === false && !tieneIaCompleta(contacto);
  const audiosDePlanes = soloDatos ? [] : (audios ?? []).filter((a) => a.planes?.length && a.planes.length <= MAX_PLANES_AUDIO_IA);
  let sistema = armarSistema({ config: { ...config, firma }, conocimiento: conocimiento ?? [], audios: audiosDePlanes, aprendizajes });
  const modelo = copiloto ? MODELO_COPILOTO : MODELO;
  const herramientas = copiloto
    ? [...armarHerramientas({ audios: [], etiquetas: etiquetas ?? [], etapas: etapas ?? [] }).filter((h) => ['actualizar_ficha', 'etiquetar', 'cambiar_etapa'].includes(h.name)), HERRAMIENTA_TAREA]
    : armarHerramientas({ audios: audiosDePlanes, etiquetas: etiquetas ?? [], etapas: etapas ?? [] });
  // La IA cotiza en todo chat que atiende sola: cuenta en automático o chat con la etiqueta "IA completa" (Darío, 11-oct-2026:
  // Rocío esperó 43 min un precio que la IA podía mandar al instante). En copiloto la cotización la sigue mandando el asesor.
  const cotizaLaIA = !copiloto && !soloDatos;
  if (cotizaLaIA) { herramientas.push(HERRAMIENTA_COTIZAR); sistema += INSTRUCCIONES_COTIZAR; }
  if (!copiloto) herramientas.push(HERRAMIENTA_CARTILLA, HERRAMIENTA_SALUD);
  if (soloDatos) sistema += INSTRUCCIONES_SOLO_DATOS;
  if (soloDatos && campania) sistema += INSTRUCCIONES_CAMPANIA;
  // El nombre del asesor dueño del chat, también en los agregados de arriba (en los de Gaby decían "lo ve Darío")
  if (nombreAsesor && !/^dar[ií]o$/i.test(nombreAsesor)) sistema = sistema.replaceAll('Darío', nombreAsesor);
  // Lo que escribió el cliente desde nuestro último mensaje (para no contestar "me alegra" a un "sí, pero por ahora no")
  const delCliente = (() => {
    const asc = [...(historial ?? [])].sort((a, b) => String(a.creado_at).localeCompare(String(b.creado_at)));
    const ultimaNuestra = asc.findLastIndex((m) => m.direccion === 'saliente' && m.autor !== 'sistema');
    return asc.slice(ultimaNuestra + 1).filter((m) => m.direccion === 'entrante').map((m) => [m.texto, m.transcripcion].filter(Boolean).join(' '));
  })();
  // Próximo paso que el asesor dejó programado a mano (lib/paso-del-asesor.js): la IA no lo pisa
  const pasoFijado = conv.seguimiento_responsable === 'asesor' ? null : await pasoDelAsesor(supabase, conversacionId);
  conv.paso_del_asesor = Boolean(pasoFijado);
  // Qué datos del alta ya tiene el CRM (fotos del DNI leídas, mail, domicilio) y cuáles faltan
  const { data: docsAlta } = await supabase.from('documentos_cliente').select('tipo, persona, estado, datos').eq('contacto_id', contacto.id);
  const messages = [{
    role: 'user',
    content: armarContexto({
      datosAlta: datosDelAlta(contacto, docsAlta ?? []),
      contacto,
      etapa: etapas?.find((e) => e.id === contacto.etapa_id)?.nombre,
      etiquetas: (contacto.etiquetas ?? []).map((e) => e.etiqueta?.nombre).filter(Boolean),
      mensajes: (historial ?? []).reverse(),
      conv,
      seguimiento,
      copiloto
    })
  }];

  // Indicador en vivo "la IA está escribiendo…" (se limpia al terminar, pase lo que pase)
  if (!copiloto) await supabase.from('conversaciones').update({ ia_pensando_desde: new Date().toISOString() }).eq('id', conversacionId);
  // En WhatsApp el cliente ve el tilde azul y "escribiendo…" mientras la IA arma la respuesta (si falla, no importa)
  if (!copiloto) {
    const ultimoEntrante = [...(historial ?? [])].reverse().find((m) => m.direccion === 'entrante' && m.wa_message_id && !m.wa_message_id.startsWith('sim.'));
    if (ultimoEntrante) {
      remitenteDeLaCuenta(supabase, conv.cuenta)
        .then((rem) => marcarLeidoMeta(rem, ultimoEntrante.wa_message_id, { escribiendo: true }))
        .catch(() => {});
    }
  }

  const registro = { herramientas: [], uso: { entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, cacheEscritura1h: 0 } };
  let enviados = 0;
  let textosEnviados = 0;
  let audiosEnviados = 0; // audios de plan de este turno: uno solo (el otro mensaje es la cotización)
  let pasoAHumano = false;
  let seguimientoDefinido = false;
  let cotizoEnEsteTurno = false;
  let perdido = false;
  // Si el asesor tomó el seguimiento a su cargo, la IA no lo pisa
  const responsableAsesor = conv.seguimiento_responsable === 'asesor' && Boolean(conv.seguimiento_at);
  // Secuencia definida por el asesor (horas): manda sobre los tiempos que proponga la IA
  const cadencia = conv.seguimiento_cadencia?.length ? conv.seguimiento_cadencia : null;
  let resultado = 'sin_accion';
  // Si el cliente escribe mientras la IA arma la respuesta, no se manda nada más: el turno siguiente lee todo junto
  // (Rocío mandó el sueldo 1 s antes de que saliera "me pasás el sueldo bruto?")
  let interrumpido = false;
  async function llegoAlgoNuevo() {
    if (seguimiento || !mensajeDisparadorId) return false;
    const { data } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'entrante')
      .order('creado_at', { ascending: false }).limit(1).maybeSingle();
    if (data && data.id !== mensajeDisparadorId) interrumpido = true;
    return interrumpido;
  }
  const AVISO_INTERRUMPIDO = 'NO SE ENVIÓ: el cliente acaba de escribir algo nuevo. No mandes nada más ni uses otras herramientas: en un momento se le responde todo junto.';

  // Ejecuta una herramienta y devuelve el texto del tool_result
  async function ejecutar(nombre, input) {
    registro.herramientas.push({ nombre, input });
    switch (nombre) {
      case 'enviar_mensaje': {
        if (enviados >= MAX_MENSAJES_POR_TURNO) return 'Límite de mensajes por turno alcanzado; no se envió.';
        // Un texto por turno (Darío, 22-oct-2026: desde octubre Meta cobra cada respuesta pasadas las 1.000 del mes)
        if (textosEnviados >= 1) return 'NO SE ENVIÓ: ya mandaste un mensaje de texto en este turno y cada mensaje se cobra. Si te faltó algo, decilo en tu próxima respuesta, cuando el cliente conteste.';
        if (await llegoAlgoNuevo()) return AVISO_INTERRUMPIDO;
        if (soloMayores66(contacto.relevamiento?.integrantes)) {
          await pasarAlAsesorPorEdad(supabase, conversacionId);
          return 'NO SE ENVIÓ: es una persona de 66 años o más sin nadie del grupo que pueda ser titular. No le escribas más: ya pasó al asesor. Terminá el turno sin usar otras herramientas.';
        }
        // Regla de Darío: nunca "le paso a Darío", "lo consulto", "no lo manejo". Si cae, no sale y se reescribe
        // Y nunca un plan que no existe en su zona (le ofreció el S2 a alguien de La Plata, que es AMBA)
        const prohibido = motivoProhibido(input.texto, nombresDelEquipo)
          ?? motivoTerceraPersona(input.texto, contacto.nombre)
          ?? motivoPlanFueraDeZona(input.texto, zonaDelCliente(contacto, datosProvincia))
          ?? motivoPrecioEspecialConRecibo(input.texto, contacto);
        const sinSalud = !prohibido && esInstructivoCambioDeOpcion(input.texto)
          && (() => { const e = evaluarSalud(contacto.relevamiento?.salud); return e.derivar || e.faltan.length > 0; })();
        if (sinSalud) {
          registro.herramientas.push({ nombre: 'mensaje_bloqueado', input: { motivo: 'cambio de opción sin datos de salud' } });
          return 'NO SE ENVIÓ: el cambio de opción no lo mandás vos. Si confirmó, hacé las preguntas de salud (ver CIERRE) y pasá a humano con "listo_para_cerrar".';
        }
        const frenado = !prohibido && motivoIgnoraFreno(input.texto, delCliente);
        if (frenado) {
          registro.herramientas.push({ nombre: 'mensaje_bloqueado', input: { motivo: frenado } });
          return `NO SE ENVIÓ: el mensaje ${frenado}. Leé su mensaje entero: un "sí, pero…" no es un sí, manda lo que viene después del "pero". No festejes ni cierres con fecha o plan. Empatizá en una línea y preguntá si es por el valor de la cuota o por el momento (ver CIERRE). Reescribilo.`;
        }
        if (prohibido) {
          registro.herramientas.push({ nombre: 'mensaje_bloqueado', input: { motivo: prohibido } });
          return `NO SE ENVIÓ: el mensaje ${prohibido}. Escribís como ${nombreAsesor || 'el asesor'} en primera persona: no nombres a nadie en tercera persona, no digas que lo consultás ni que no sabés. Nombrá solo los planes de su zona (figuran en la ficha). Reescribilo; si no sabés la respuesta, no le escribas: pasá a humano con "no_sabe" y la pregunta del cliente en el resumen.`;
        }
        await enviarMensaje({ conversacionId, tipo: 'texto', texto: input.texto, autor: 'ia' });
        enviados++; textosEnviados++; resultado = 'respondio';
        return 'Enviado.';
      }
      case 'enviar_cartilla_o_prestaciones': {
        if (enviados >= MAX_MENSAJES_POR_TURNO) return 'Límite de mensajes por turno alcanzado; no se envió.';
        if (await llegoAlgoNuevo()) return AVISO_INTERRUMPIDO;
        const rel = contacto.relevamiento ?? {};
        const provincia = rel.provincia ?? (contacto.zona === 'AMBA' ? 'CABA' : null);
        if (!provincia) return 'NO SE ENVIÓ: falta la provincia del cliente. Preguntale dónde vive y guardala con actualizar_ficha.';
        const cot = contacto.cotizacion ?? {};
        if (input.que === 'prestaciones') {
          if (textosEnviados >= 1) return 'NO SE ENVIÓ: ya mandaste un mensaje de texto en este turno y cada mensaje se cobra. Mandá las prestaciones en tu próxima respuesta.';
          const texto = mensajeSanatorios(sanatoriosPara({ provincia, localidad: rel.localidad, plan: input.plan }));
          if (!texto) return provincia === 'Bs.As. Interior' ? 'NO SE ENVIÓ: falta la localidad (ej.: Tandil, Junín). Preguntásela.' : 'NO SE ENVIÓ: no hay sanatorios cargados para su zona; mandale la cartilla.';
          await enviarMensaje({ conversacionId, tipo: 'texto', texto, autor: 'ia' });
          textosEnviados++;
          await supabase.from('contactos').update({ cotizacion: { ...cot, enviadas: [{ fecha: new Date().toISOString(), tipo: 'sanatorios', plan: input.plan, por: 'ia' }, ...(cot.enviadas ?? [])].slice(0, 50) } }).eq('id', contacto.id);
        } else if (input.que === 'plan') {
          const pdf = planPdf(input.plan);
          if (!pdf) return 'NO SE ENVIÓ: no hay descriptivo de ese plan.';
          await enviarMensaje({ conversacionId, tipo: 'documento', documento: pdf, autor: 'ia' });
          await supabase.from('contactos').update({ cotizacion: { ...cot, enviadas: [{ fecha: new Date().toISOString(), tipo: 'descriptivo', plan: input.plan, por: 'ia' }, ...(cot.enviadas ?? [])].slice(0, 50) } }).eq('id', contacto.id);
        } else {
          const region = regionSugerida(contacto.zona, rel.localidad, provincia);
          const cartilla = cartillaDe(input.plan, region);
          if (!cartilla) return 'NO SE ENVIÓ: no hay cartilla para ese plan en su zona.';
          await enviarMensaje({ conversacionId, tipo: 'documento', documento: { path: cartilla.path, nombre: cartilla.nombre }, autor: 'ia' });
          await supabase.from('contactos').update({ cotizacion: { ...cot, enviadas: [{ fecha: new Date().toISOString(), tipo: 'cartilla', plan: input.plan, region, tier: cartilla.tier, por: 'ia' }, ...(cot.enviadas ?? [])].slice(0, 50) } }).eq('id', contacto.id);
        }
        enviados++; resultado = 'respondio';
        return { prestaciones: 'Prestaciones enviadas.', cartilla: 'Cartilla enviada.', plan: 'Descriptivo del plan enviado.' }[input.que];
      }
      case 'enviar_cotizacion': {
        if (soloMayores66(contacto.relevamiento?.integrantes)) {
          await pasarAlAsesorPorEdad(supabase, conversacionId);
          return 'NO SE ENVIÓ: persona de 66 años o más sin titular posible; ya pasó al asesor. Terminá el turno.';
        }
        if (!cotizaLaIA) return 'En este chat la cotización la manda el asesor: pasá a humano con "pide_cotizacion".';
        if (enviados >= MAX_MENSAJES_POR_TURNO) return 'Límite de mensajes por turno alcanzado; no se envió.';
        if (await llegoAlgoNuevo()) return AVISO_INTERRUMPIDO;
        const c = await cotizacionParaIA(supabase, contacto, input.plan);
        if (c.error) return `NO SE ENVIÓ: ${c.error}`;
        // La pregunta va en el mismo mensaje: cada mensaje de WhatsApp se cobra. Cambia en cada cotización del chat
        const pregunta = preguntaCotizacion((contacto.cotizacion?.enviadas ?? []).filter((e) => e.tipo === 'cotizacion').length);
        await enviarMensaje({ conversacionId, tipo: 'texto', texto: `${c.texto}\n\n${pregunta}`, autor: 'ia' });
        enviados++; textosEnviados++; resultado = 'respondio';
        // Igual que el botón de la ficha: queda en el historial, el plan cotizado es el valor del lead y pasa a "Cotizado"
        const cot = contacto.cotizacion ?? {};
        const enviadas = [{ fecha: new Date().toISOString(), tipo: 'cotizacion', planes: [{ plan: c.plan, final: c.final }], campania: c.campania, modalidad: c.modalidad, zona: c.zona, por: 'ia' }, ...(cot.enviadas ?? [])].slice(0, 50);
        const campos = { cotizacion: { ...cot, enviadas }, valor: c.final, plan_cotizado: c.plan };
        const cotizado = etapas?.find((e) => e.nombre === 'Cotizado');
        const actual = etapas?.find((e) => e.id === contacto.etapa_id);
        if (cotizado && (!actual || (actual.orden < cotizado.orden && actual.nombre !== 'Perdido'))) campos.etapa_id = cotizado.id;
        await supabase.from('contactos').update(campos).eq('id', contacto.id);
        Object.assign(contacto, campos);
        // Seguimiento del cotizado (Darío, 22-oct-2026): "pudiste ver el plan?" a las 24 h, 72 h, 7 días y 20 días, nunca promos;
        // sin respuesta, pasa a "Cotizado 30 días" (lib/seguimiento.js). Si el asesor dejó un paso programado, manda ese
        if (!pasoFijado) await supabase.from('conversaciones').update({
          seguimiento_responsable: 'ia', seguimientos_sin_respuesta: 0, seguimiento_plantillas: null, fecha_acordada: null,
          seguimiento_cadencia: SEGUIMIENTO_COTIZADO, seguimiento_at: (await cuandoSeguir(SEGUIMIENTO_COTIZADO[0])).toISOString(),
          seguimiento_motivo: 'Cotizado: si no contesta, "pudiste ver el plan?" (a las 24 h, 72 h, 7 días y 20 días)'
        }).eq('id', conversacionId);
        seguimientoDefinido = true; cotizoEnEsteTurno = true;
        const porAportes = c.porAportes ? ` Se cotizó el ${c.plan} y no el ${c.porAportes}: sus aportes cubren el ${c.plan} sin diferencia a pagar y es el plan más alto que le sale sin pagar nada. Hablale de ese plan.` : '';
        return `Cotización enviada, ya con la pregunta "${pregunta}": ${c.texto.replace(/\n+/g, ' · ')}.${porAportes} No mandes nada más en este turno: esperá su respuesta.`;
      }
      case 'enviar_audio': {
        if (enviados >= MAX_MENSAJES_POR_TURNO) return 'Límite de mensajes por turno alcanzado; no se envió.';
        // Un solo audio de plan por turno (Darío, 7-dic-2026, chat de Carolina Benavidez): mandó el audio del SMG02 y el del SMG20
        // seguidos, los dos mensajes del turno se gastaron en audios y la cotización no salió hasta las 8 de la mañana siguiente.
        // El segundo lugar es siempre de la cotización del plan del audio.
        if (audiosEnviados >= 1) return 'NO SE ENVIÓ: ya mandaste el audio de un plan en este turno. Es un solo audio por turno, y el otro mensaje es la cotización de ESE plan: mandala ahora con enviar_cotizacion. Si querés mostrarle otro plan, esperá a que conteste.';
        if (await llegoAlgoNuevo()) return AVISO_INTERRUMPIDO;
        // Derivando aportes que cubren un plan más alto, el único audio que corresponde es el de ESE plan (el que se cotiza):
        // nunca el audio de un plan y la cotización de otro (Darío, 26-nov-2026: Yasmina, audios S2 y SMG20 con cotización SMG50)
        let audioId = input.audio_id;
        let aviso = '';
        // El audio tiene que ser el de la zona del cliente (Darío, 10-dic-2026: a un lead de GBA le mandó el del S2, del interior, y
        // le cotizó el S1): si el elegido no corresponde, se cambia por el del plan equivalente / de su zona
        const deZona = audioDeSuZona(contacto, audiosDePlanes, audioId);
        if (deZona?.sinAudio) {
          return `NO SE ENVIÓ: ese audio no corresponde a la zona del cliente y no hay un audio del ${deZona.plan} para su zona. No mandes el audio de otra zona ni de otro plan: seguí con la cotización por texto.`;
        }
        if (deZona?.audio) {
          audioId = deZona.audio.id;
          aviso = ` Eras por mandar el audio del ${deZona.de}, que no corresponde a su zona: se mandó el del ${deZona.plan}, que es el de su zona.`;
        }
        const porAportes = await audioPorAportes(supabase, contacto, audiosDePlanes, audioId).catch(() => null);
        if (porAportes?.sinAudio) {
          return `NO SE ENVIÓ: sus aportes cubren el ${porAportes.plan} sin diferencia a pagar, pero no hay un audio del ${porAportes.plan} para su zona. No mandes el audio de otro plan: seguí por texto.`;
        }
        if (porAportes?.audio) {
          // Uno solo: si el del plan que corresponde ya se le mandó hace poco, no se repite
          const { data: previo } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'saliente')
            .eq('audio_id', porAportes.audio.id).gte('creado_at', new Date(Date.now() - 48 * 3_600_000).toISOString()).limit(1);
          if (previo?.length) return `NO SE ENVIÓ: sus aportes cubren el ${porAportes.plan} y el audio del ${porAportes.plan} ya se lo mandaste hace poco. No lo repitas ni mandes el de otro plan: contestale por texto.`;
          if (!porAportes.sinCambio) {
            audioId = porAportes.audio.id;
            aviso += ` Eras por mandar el audio del ${porAportes.de}, pero sus aportes cubren el ${porAportes.plan} sin diferencia a pagar: se mandó el audio del ${porAportes.plan}, que es el que corresponde. No mandes otro audio de plan.`;
          }
        }
        // SMG02 → S1 (Darío, 9-dic-2026, cuenta de Gaby, chat de Romina Duarte): cuando ya se le mostró el SMG02 y pide algo más económico,
        // el audio es el de TRANSICIÓN "Del SMG02 al S1", no el "S1 general". La IA mandó el general y Darío tuvo que meter mano.
        // Si ese audio de transición existe para su zona y todavía no se lo mandaron, sale ese en lugar del general.
        {
          const transicion = transicionSmg02S1(audiosDePlanes, audioId);
          if (transicion) {
            const { data: vioSmg02 } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'saliente')
              .ilike('texto', '%Plan SMG02:%').limit(1);
            const { data: yaTransicion } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'saliente')
              .eq('audio_id', transicion.id).gte('creado_at', new Date(Date.now() - 48 * 3_600_000).toISOString()).limit(1);
            if (vioSmg02?.length && !yaTransicion?.length) {
              audioId = transicion.id;
              aviso += ` Eras por mandar el audio general del S1, pero ya se le cotizó el SMG02: se mandó el audio de transición "${transicion.titulo}", que es el que corresponde. No mandes otro audio de plan.`;
            }
          }
        }
        // El mismo audio no se manda dos veces en 48 h (Darío, 2-dic-2026: el cliente dijo "lo consulto con mi señora", la IA ofreció
        // mandarle el audio a ella y le repitió el mismo audio al cliente, que ya lo tenía arriba): se le dice que lo reenvíe.
        const { data: repetido } = await supabase.from('mensajes').select('id').eq('conversacion_id', conversacionId).eq('direccion', 'saliente')
          .eq('audio_id', audioId).gte('creado_at', new Date(Date.now() - 48 * 3_600_000).toISOString()).limit(1);
        if (repetido?.length) return 'NO SE ENVIÓ: ese audio ya se lo mandaste hace poco y lo tiene en el chat. No lo repitas. Si es para que lo escuche su pareja o su familia, decile por texto que le reenvíe el audio que está más arriba (ej.: "reenviale el audio que te mandé arriba a tu señora así lo escuchan juntos").';
        // Si ese plan ya se le cotizó hace poco, el audio ya se lo mandaste con esa cotización: no se repite ni "para corregir" (queda mal)
        const planesDelAudio = audiosDePlanes.find((a) => a.id === audioId)?.planes ?? [];
        if (planYaCotizado(contacto, planesDelAudio)) {
          return `NO SE ENVIÓ: ya le cotizaste el ${planesDelAudio.join(' / ')} hace poco y el audio de ese plan ya se lo presentaste. No lo repitas, ni para corregir un audio anterior: contestale por texto.`;
        }
        await enviarMensaje({ conversacionId, tipo: 'audio', audioId, autor: 'ia' });
        enviados++; audiosEnviados++; resultado = 'respondio';
        const falta = cotizaLaIA && !cotizoEnEsteTurno ? ' Si ya tenés los datos para cotizar, mandá ahora la cotización de ESE plan con enviar_cotizacion: es el segundo y último mensaje del turno. No mandes otro audio.' : '';
        return `Audio enviado.${aviso}${falta}`;
      }
      case 'actualizar_ficha': {
        const campos = {};
        if (input.nombre) campos.nombre = input.nombre.slice(0, 120);
        if (input.email) campos.email = input.email.slice(0, 200);
        const rel = { ...(contacto.relevamiento ?? {}) };
        // Campana, Zárate, La Plata… son AMBA aunque la IA ponga "Bs.As. Interior" (Yanet, Zárate, 13-oct-2026), y la zona
        // del GBA sale de la localidad (Lomas de Zamora → GBA Sur)
        const localidad = input.localidad ?? rel.localidad;
        const zonaGba = ['Bs.As. Interior', 'GBA (zona AMBA)'].includes(input.provincia) || datosProvincia(input.provincia)?.region === 'GRAN-GBA' ? zonaGbaDe(localidad) : null;
        const prov = datosProvincia(zonaGba ?? input.provincia);
        if (prov) { campos.zona = prov.zona; rel.provincia = prov.nombre; rel.zona_confirmada = true; }
        // Bebés de meses: edad 1, que es la más baja del cotizador
        if (Array.isArray(input.integrantes) && input.integrantes.length) rel.integrantes = input.integrantes.slice(0, 12).map((i) => (i.edad === 0 ? { ...i, edad: 1 } : i));
        if (input.localidad) rel.localidad = input.localidad.slice(0, 120);
        if (input.situacion_laboral) rel.situacion = input.situacion_laboral.slice(0, 300);
        if (input.intereses) rel.intereses = input.intereses.slice(0, 300);
        campos.relevamiento = rel;
        // Sueldo bruto y modalidad: el cotizador del chat se actualiza solo (pasa a derivación con ese sueldo)
        const sueldos = (input.sueldos_brutos ?? []).map(Number).filter((n) => Number.isFinite(n) && n >= 100000 && n <= 100000000).slice(0, 4);
        if (sueldos.length || input.modalidad) {
          campos.cotizacion = {
            ...(contacto.cotizacion ?? {}),
            modalidad: sueldos.length ? 'derivacion' : input.modalidad,
            ...(sueldos.length ? { sueldos: sueldos.map((n) => String(Math.round(n))) } : {})
          };
        }
        const { error } = await supabase.from('contactos').update(campos).eq('id', contacto.id);
        if (error) throw new Error(error.message);
        Object.assign(contacto, campos);
        return 'Ficha actualizada.';
      }
      case 'guardar_salud': {
        const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);
        const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
        const salud = (Array.isArray(input?.integrantes) ? input.integrantes : []).slice(0, 12).map((x) => ({
          parentesco: texto(x?.parentesco) ?? 'Integrante', peso_kg: num(x?.peso_kg), altura_cm: num(x?.altura_cm),
          medicacion: texto(x?.medicacion), preexistencias: texto(x?.preexistencias)
        }));
        if (!salud.length) return 'No llegó ningún integrante.';
        const rel = { ...(contacto.relevamiento ?? {}), salud };
        const { error } = await supabase.from('contactos').update({ relevamiento: rel }).eq('id', contacto.id);
        if (error) throw new Error(error.message);
        contacto.relevamiento = rel;
        const e = evaluarSalud(salud);
        return e.faltan.length && !e.derivar ? `Guardado. Faltan: ${e.faltan.join(', ')}.` : 'Guardado.';
      }
      case 'etiquetar': {
        const ids = (etiquetas ?? []).filter((e) => input.etiquetas.includes(e.nombre)).map((e) => ({ contacto_id: contacto.id, etiqueta_id: e.id }));
        if (ids.length) await supabase.from('contacto_etiquetas').upsert(ids, { onConflict: 'contacto_id,etiqueta_id', ignoreDuplicates: true });
        return 'Etiquetas aplicadas.';
      }
      case 'cambiar_etapa': {
        const etapa = etapas?.find((e) => e.nombre === input.etapa);
        if (!etapa) return 'Etapa inexistente.';
        await supabase.from('contactos').update({ etapa_id: etapa.id }).eq('id', contacto.id);
        return `Etapa: ${etapa.nombre}.`;
      }
      case 'pasar_a_humano': {
        let faltantesAlta = [];
        // Desregulado que confirma: antes del cambio de opción, peso, altura, medicación y preexistencias. Si hay algo que no
        // sea hipotiroidismo o hipertensión (o el IMC queda fuera de 18,1 a 34,5), lo ve el asesor (Darío, 5-nov-2026)
        if (input.motivo === 'listo_para_cerrar') {
          const salud = evaluarSalud(contacto.relevamiento?.salud);
          if (!salud.derivar && salud.faltan.length) {
            return `NO SE PASÓ: antes del cambio de opción faltan ${salud.faltan.join(', ')}. Preguntáselo en un solo mensaje (ver CIERRE), guardalo con guardar_salud y volvé a pasar.`;
          }
          if (salud.derivar) {
            input = { motivo: 'tema_de_salud', resumen: `Confirmó, pero revisar salud antes del cambio de opción: ${salud.motivos.join('; ')}. ${input.resumen}` };
          } else if (await cierreAutomatico(supabase, conv.cuenta) && await (async () => {
            // Para armar el alta en Salesforce hace falta el DNI (foto) y, si no vino de Salesforce, el mail y el domicilio (Darío, 17-nov-2026)
            const { data: docs } = await supabase.from('documentos_cliente').select('tipo, persona, estado, datos').eq('contacto_id', contacto.id);
            return (faltantesAlta = datosDelAlta(contacto, docs ?? []).faltan).length > 0;
          })()) {
            return `NO SE PASÓ: para armar el alta falta ${faltantesAlta.join(', ')}. Pedíselo en un mensaje corto y amable, hablándole de vos (ej.: "perfecto! para armarte el alta me pasás tu mail y la foto de tu DNI, frente y dorso? Si son dos, también el de tu pareja"), guardá el mail y el domicilio con actualizar_ficha (las fotos las lee el sistema solo) y volvé a pasar. Si no puede mandar algo, pasá a humano con "otro" y explicá qué falta.`;
          } else {
            // Salud OK. Ya no se pide solo el link al script de Salesforce: el asesor arma el alta con Claude in Chrome
            // desde el panel del lead (Darío, 17-nov-2026)
            input = { ...input, resumen: `Salud OK (sin preexistencias o solo hipotiroidismo/hipertensión, miopía o astigmatismo). ${input.resumen}` };
          }
        }
        const paraCotizar = etapas?.find((e) => e.nombre === (input.motivo === 'listo_para_cerrar' ? 'Por cerrar' : 'Datos completos'));
        await supabase.from('conversaciones').update({ modo: 'humano', resumen_ia: input.resumen.slice(0, 1200) }).eq('id', conversacionId);
        if (input.motivo === 'pide_cotizacion' || input.motivo === 'listo_para_cerrar') {
          if (paraCotizar) await supabase.from('contactos').update({ etapa_id: paraCotizar.id }).eq('id', contacto.id);
        }
        // Queda como tarea del asesor, vencida ya mismo. "No supo": el chat queda arriba de todo en Mis chats con el cartel
        // y la pregunta del cliente (Darío, 28-oct-2026)
        await supabase.from('conversaciones').update({
          seguimiento_at: new Date().toISOString(), seguimiento_responsable: 'asesor',
          seguimiento_motivo: input.motivo === 'no_sabe'
            ? `${PREFIJO_NO_SUPO}${input.resumen.slice(0, 170)}`
            : `Contactar: ${MOTIVOS_PASE[input.motivo] ?? 'lo pidió la IA'}`
        }).eq('id', conversacionId);
        pasoAHumano = true; resultado = 'paso_a_humano';
        return 'Conversación pasada al asesor.';
      }
      case 'gestionar_seguimiento': {
        seguimientoDefinido = true;
        if (input.temperatura) {
          await supabase.from('contactos').update({ temperatura: input.temperatura }).eq('id', contacto.id);
        }
        // Si en este turno pasó a humano, la tarea del asesor ("Contactar: pide cotización") no se pisa (Joaquín, 13-oct-2026)
        if (responsableAsesor || pasoAHumano) return 'Temperatura guardada. El seguimiento lo tiene el asesor; no se modificó.';
        if (cotizoEnEsteTurno && !input.fecha_acordada) return 'Temperatura guardada. El seguimiento de la cotización ya quedó programado (24 h, 72 h, 7 días y 20 días).';
        // Fecha acordada con el cliente (puede ser meses adelante): sin tope de 30 días ni secuencia
        const acordada = fechaAcordadaAt(input.fecha_acordada);
        // El asesor dejó el próximo paso programado a mano: no se pisa (solo si el cliente acordó otra fecha concreta)
        if (pasoFijado && !acordada) return `Temperatura guardada. El próximo paso (${fechaCorta(pasoFijado)}) lo programó el asesor: no se modificó.`;
        if (acordada) {
          if (pasoFijado) await soltarPasoDelAsesor(supabase, conversacionId);
          await supabase.from('conversaciones').update({
            seguimiento_at: acordada.toISOString(), fecha_acordada: acordada.toISOString(), seguimiento_responsable: 'ia',
            seguimiento_motivo: `Fecha acordada: ${(input.motivo ?? 'retomar la conversación').slice(0, 180)}`,
            seguimiento_cadencia: null, seguimiento_plantillas: null, seguimientos_sin_respuesta: 0
          }).eq('id', conversacionId);
          return `Seguimiento agendado para el ${fechaCorta(acordada)} a las 10.`;
        }
        const horasIA = Number.isInteger(input.volver_a_escribir_en_horas) ? Math.min(Math.max(input.volver_a_escribir_en_horas, 1), 720) : null;
        // null = la IA decidió no insistir (resuelto, pidió no recibir mensajes): se respeta aunque haya secuencia
        const horas = horasIA && cadencia ? cadencia[0] : horasIA;
        await supabase.from('conversaciones').update({
          seguimiento_at: horas ? (await cuandoSeguir(horas)).toISOString() : null, // lun-vie 8-20
          seguimiento_motivo: horas ? (input.motivo ?? 'Retomar la conversación').slice(0, 200) : null,
          seguimiento_responsable: 'ia', fecha_acordada: null
        }).eq('id', conversacionId);
        return horas ? `Seguimiento programado en ${horas} h.` : 'Sin seguimiento programado.';
      }
      case 'tarea_para_asesor': {
        seguimientoDefinido = true;
        if (input.temperatura) await supabase.from('contactos').update({ temperatura: input.temperatura }).eq('id', contacto.id);
        const horas = Number.isInteger(input.en_horas) && input.en_horas > 0 ? Math.min(input.en_horas, 720) : 0;
        await supabase.from('conversaciones').update({
          seguimiento_responsable: 'asesor', seguimiento_plantillas: null, seguimiento_cadencia: null, seguimientos_sin_respuesta: 0,
          seguimiento_at: (horas ? enHorasHabiles(horas) : new Date()).toISOString(),
          seguimiento_motivo: input.tarea.slice(0, 200), consejo_ia: input.consejo?.slice(0, 600) ?? null
        }).eq('id', conversacionId);
        resultado = 'copiloto';
        return 'Tarea guardada para el asesor.';
      }
      case 'marcar_perdido': {
        const etapaPerdido = etapas?.find((e) => e.nombre === 'Perdido');
        await supabase.from('contactos').update({ etapa_id: etapaPerdido?.id, motivo_perdida: input.motivo, temperatura: 'frio' }).eq('id', contacto.id);
        await supabase.from('conversaciones').update({ seguimiento_at: null, seguimiento_motivo: null, seguimiento_responsable: 'ia' }).eq('id', conversacionId);
        perdido = true; seguimientoDefinido = true;
        return 'Lead marcado como perdido.';
      }
      default:
        return `Herramienta desconocida: ${nombre}`;
    }
  }

  try {
    for (let vuelta = 0; vuelta < MAX_VUELTAS && !pasoAHumano && !interrumpido; vuelta++) {
      const respuesta = await anthropic().beta.messages.create({
        model: modelo,
        max_tokens: 16000,
        // Sonnet: si un filtro de seguridad rechaza, la API reintenta con el modelo recomendado (Haiku no tiene respaldo)
        ...(copiloto ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
        output_config: { effort: copiloto ? 'low' : 'medium' },
        // Instrucciones + capacitación + herramientas: iguales en todos los chats de la cuenta. Caché de 1 hora:
        // con el de 5 minutos se vencía entre mensaje y mensaje y había que volver a escribirlo (era el gasto más grande)
        system: [{ type: 'text', text: sistema, cache_control: { type: 'ephemeral', ttl: '1h' } }],
        tools: herramientasCompatibles(herramientas),
        messages: conCacheAlFinal(messages)
      });

      const u = respuesta.usage ?? {};
      registro.uso.entrada += u.input_tokens ?? 0;
      registro.uso.salida += u.output_tokens ?? 0;
      registro.uso.cacheLectura += u.cache_read_input_tokens ?? 0;
      registro.uso.cacheEscritura += u.cache_creation_input_tokens ?? 0;
      registro.uso.cacheEscritura1h += u.cache_creation?.ephemeral_1h_input_tokens ?? 0;

      if (respuesta.stop_reason === 'refusal') {
        // Ni el modelo de respaldo pudo responder: que lo vea una persona
        await supabase.from('conversaciones').update({ modo: 'humano', resumen_ia: 'La IA no pudo responder este mensaje; revisalo vos.' }).eq('id', conversacionId);
        resultado = 'paso_a_humano';
        break;
      }

      const usos = respuesta.content.filter((b) => b.type === 'tool_use');
      if (usos.length === 0 || respuesta.stop_reason === 'max_tokens') break;

      messages.push({ role: 'assistant', content: respuesta.content });
      const resultados = [];
      for (const uso of usos) {
        try {
          resultados.push({ type: 'tool_result', tool_use_id: uso.id, content: await ejecutar(uso.name, uso.input) });
        } catch (e) {
          resultados.push({ type: 'tool_result', tool_use_id: uso.id, is_error: true, content: e.message });
        }
      }
      messages.push({ role: 'user', content: resultados });
    }
  } catch (e) {
    resultado = 'error';
    registro.error = e instanceof Anthropic.APIError ? `API ${e.status}: ${e.message}` : e.message;
    console.error('asesor_ia', conversacionId, e);
  }

  if (enviados > 0 && !seguimientoDefinido && !pasoAHumano && !perdido && !responsableAsesor && !pasoFijado) {
    await supabase.from('conversaciones').update({
      seguimiento_at: (await cuandoSeguir(cadencia?.[0] ?? 20)).toISOString(),
      seguimiento_motivo: 'Retomar si no responde', seguimiento_responsable: 'ia'
    }).eq('id', conversacionId);
  }

  await supabase.from('conversaciones').update({ ia_pensando_desde: null }).eq('id', conversacionId);

  await supabase.from('ia_ejecuciones').insert({
    conversacion_id: conversacionId,
    modelo,
    tokens_entrada: registro.uso.entrada,
    tokens_salida: registro.uso.salida,
    tokens_cache_lectura: registro.uso.cacheLectura,
    tokens_cache_escritura: registro.uso.cacheEscritura,
    herramientas: registro.herramientas,
    resultado,
    error: registro.error ?? null
  });
  await registrarConsumo(supabase, 'claude', 'copiloto', costoClaude({
    input_tokens: registro.uso.entrada, output_tokens: registro.uso.salida,
    cache_read_input_tokens: registro.uso.cacheLectura, cache_creation_input_tokens: registro.uso.cacheEscritura,
    cache_creation: { ephemeral_1h_input_tokens: registro.uso.cacheEscritura1h }
  }, copiloto ? PRECIO_HAIKU : PRECIO_CLAUDE));

  return { resultado, enviados, perdido, pasoAHumano };
}
