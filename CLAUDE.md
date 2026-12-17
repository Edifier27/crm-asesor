# CRM Asesor – contexto del proyecto

Herramienta propia de conversación + CRM con IA para un asesor de Swiss Medical (Argentina).
Reemplaza a Kommo. Los leads llegan de dos orígenes: asignados por Swiss Medical y de webs propias
(formularios). La IA asesora al lead por WhatsApp, elige audios pregrabados y le pasa el lead
al asesor cuando está listo para cotizar.

Nombre comercial: AsesorCRM. Dominio propio: asesorcrm.com.ar.
Idioma de la interfaz y del código de negocio: español rioplatense (voseo).

## Stack
- Next.js (App Router, JavaScript) desplegado en Vercel.
  - Proyecto Vercel: `crm-asesor`, equipo `forza-projects`, región de funciones `gru1` (San Pablo).
  - Dominio propio: `asesorcrm.com.ar` (desde 2026-10-07). `crm-asesor.vercel.app` sigue funcionando en paralelo.
  - `gaby.asesorcrm.com.ar` (desde 2026-10-08): la MISMA app en otra dirección, para tener la cuenta de Gaby y la de
    Darío abiertas a la vez en un mismo navegador (cada dirección guarda su propia sesión). No hay código que dependa
    de la dirección; para otra cuenta más alcanza con agregar otro subdominio al proyecto en Vercel (los DNS están ahí).
- Supabase (plan gratuito por ahora; Pro más adelante). El cotizador existente ya usa Supabase.
- WhatsApp Cloud API oficial de Meta (primero con el número de prueba de Meta; la línea real hoy
  está conectada a Kommo y se migra recién cuando el CRM funcione).
- Claude API (pago por uso, separado de la suscripción de Claude). Usar Haiku para lo simple y
  Sonnet para el asesoramiento.
- Transcripción de audios entrantes (a definir proveedor).

## Variables de entorno
Ver `.env.example`. `WHATSAPP_VERIFY_TOKEN` ya está cargada en Vercel (production y preview).
Nunca commitear secretos.

## Estado actual
- Repo: github.com/Edifier27/crm-asesor (privado). Push a `main` = deploy a producción en Vercel.
- Supabase: proyecto `crm-asesor` (sifjydpsjtujhkmmllgf, São Paulo), org Edifier27's Org (Free).
- `app/api/whatsapp/route.js`: webhook. GET verificación; POST valida `X-Hub-Signature-256`, guarda el
  evento crudo en `webhook_eventos` (si falla → 500 y Meta reintenta), responde 200 y procesa en `after()`
  con `lib/whatsapp/procesar.js` → RPC `registrar_mensaje_entrante` / `actualizar_estado_mensaje`
  (migración 0002; idempotentes por `wa_message_id`, el estado nunca retrocede).
- `lib/supabase/admin.js`: cliente service role (solo servidor). En local la Secret key va a mano en `.env.local`.
- `supabase/migrations/0001_esquema_inicial.sql`: esquema + RLS (solo perfiles activos ven datos).
  Se aplica a mano en el SQL Editor; las migraciones siguientes van numeradas en la misma carpeta.
- Auth: email + contraseña (Supabase Auth). `proxy.js` (Next 16 = ex middleware) refresca la sesión y
  manda a `/login`; excluye `/api/*`.
- Bandeja (`app/bandeja`): layout con riel + `ListaChats` (realtime, filtros, búsqueda); `[id]/` con
  `Conversacion` (realtime de mensajes, modo IA/humano, ventana 24 h) y `Ficha` (edición del contacto y etiquetas).
  Selects compartidos en `lib/consultas.js` (no exportar constantes desde archivos `use client`).
- Demo: `npm run demo -- cargar | limpiar | simular <tel> "texto"` (teléfonos 54900000000xx). Borrar antes de producción.
- Rutas del panel en `app/(panel)/` (riel compartido en el layout; en celular es barra inferior).
  `bandeja` = SOLO chats en modo humano/pausada ("Mis chats"); `embudo` = kanban de todos los leads por etapa
  (drag & drop, realtime, panel en vivo `EnVivo` con indicador `conversaciones.ia_pensando_desde`).
  `bandeja` (chats), `audios` (biblioteca, bucket privado `audios`), `asesor` (config IA, conocimiento, costos).
- Envío (`lib/whatsapp/enviar.js` + `meta.js`): texto, audio de biblioteca (link firmado) y plantillas (tabla
  `plantillas`, nombre/idioma = los aprobados en Meta). Sin WHATSAPP_TOKEN/PHONE_NUMBER_ID = MODO PRUEBA (no sale nada).
  Si escribe el asesor, la conversación pasa a modo humano.
- Leads (`lib/leads.js`): `POST /api/leads` (x-api-key = LEADS_API_KEY, u Origin en LEADS_ORIGENES; JSON o <form>,
  campo trampa `website`, `redirigir` para forms). Botón "+" en la bandeja para carga manual (Swiss Medical).
  Deduplica por teléfono normalizado (549…); bienvenida (plantilla `bienvenida`) solo a contactos nuevos.
- Asesor IA (`lib/ia/asesor.js`): se dispara desde el webhook por cada mensaje entrante en modo `ia`, espera
  IA_DEMORA_MS (8 s) y responde solo si sigue siendo el último mensaje. claude-sonnet-5-5, effort medium,
  `fallbacks: "default"`, system cacheado; herramientas enviar_mensaje/enviar_audio/actualizar_ficha/etiquetar/
  cambiar_etapa/pasar_a_humano. Registra tokens y costo en `ia_ejecuciones`. Sin ANTHROPIC_API_KEY no responde.
- Cotizador: `lib/cotizador.js` replica EXACTA la fórmula del index.html (verificado 44/44). Listas en `listas_precios`
  (una activa; página Precios importa el index.html sin ejecutarlo). Cotización en la ficha guarda `contactos.cotizacion`.
- Seguimiento (`lib/seguimiento.js` + cron `/api/cron/seguimientos` cada 10 min, CRON_SECRET): próximo paso por
  conversación (seguimiento_at/motivo/responsable ia|asesor). La IA lo fija con `gestionar_seguimiento` (y temperatura);
  si no, default 20 h. Vencido + ventana abierta → la IA escribe; cerrada → plantilla `reactivacion`; 3 intentos → al asesor.
  Responsable "asesor" ⇒ modo humano (Mis chats). HORARIO HÁBIL (`lib/horario.js`): lun-vie 8-20 AR; todo lo programado
  se corre al próximo horario hábil (sáb/dom → lunes misma hora). Las respuestas a mensajes entrantes NO se limitan.
- Leads web/PrepagaYa: `/api/leads` acepta provincia (confiable), zona_detectada (IP, aproximada → la IA la confirma),
  edades/personas en texto (`integrantesDesdeTexto`), situacion_laboral, prepaga_interes. Con grupo+zona entra "Relevado"
  y la cotización aparece armada en la ficha ("Cotización lista" en el embudo). El envío lo hace el asesor.
- Documentos: PDF de planes y cartillas en el bucket privado `documentos` (`lib/documentos.js` = reglas del index.html:
  tier por plan, región por provincia). `npm run documentos -- "<carpeta del cotizador>"` los sube/actualiza. En la ficha:
  "Ver detalle" en cada plan del carrusel (desglose por integrante con fila Total sin descuentos, `detalleCotizacion`) y "Plan y cartilla" (ver/enviar PDF por WhatsApp).
  Todo lo enviado queda en `contactos.cotizacion.enviadas` (historial en la ficha y "Enviado" en cada plan).
- CADA CUENTA ES UN CRM APARTE (migración 0042, 2026-10-08): además de contactos/chats/mensajes/etiquetas, son de cada
  asesor (columna `cuenta`, RLS `cuenta = auth.uid()`) los audios y `audios_pedidos`, la configuración del Asesor IA
  (`config_asesor`, una fila por cuenta: encendido, modo, indicaciones, `plantillas_uso`; se lee con `configDe(supabase,
  cuenta)` de `lib/config-cuenta.js`), `conocimiento`, `aprendizajes` (cada uno aprende de sus chats), `respuestas_rapidas`
  y `formularios`. Las plantillas van por cuenta de WhatsApp (`conexion`), también para el administrador. Archivos: cada
  uno lee los suyos (los que subió o los que usa algo propio). SIGUEN COMUNES por decisión de Darío: `listas_precios`,
  `campanias`, PDFs de planes (bucket `documentos`) y `etapas`. Con el cliente de servicio SIEMPRE filtrar por la cuenta
  del chat o del lead. La tabla vieja `asesor_config` (una sola fila) quedó sin uso.
- BANDEJA COMO WHATSAPP (migración 0044, 2026-10-08): orden por mensaje más nuevo. `conversaciones.espera_desde` (la
  mantiene el trigger `marcar_espera` sobre `mensajes`) marca a quién se le debe respuesta: fila azul, roja pasada 1 h
  (`tiempoDeEspera`); `ultimo_es_propio` pone "✓ Vos:". Flechita de cada chat: marcar como leído / no leído. En copiloto,
  al responder el chat QUEDA en la bandeja ("respondido") con seguimiento de la IA a las 24 h; nunca contestó → fuera de
  la bandeja, 48 h/72 h/5 d; globitos de la ficha (24 h, 48 h, 72 h, 5 días) → sale de la bandeja. En todos, la plantilla
  la elige la IA entre las aprobadas de la cuenta (`plantillaElegida` en `lib/seguimiento.js`, Haiku en
  `lib/ia/plantillas.js`); `seguimiento_cadencia` son horas ENTRE envíos (`marcasDe` las muestra acumuladas). Si falta una
  plantilla, la IA la deja como propuesta (`plantillas.propuesta_ia_at`) en Asesor IA → Plantillas para aprobar. Las
  secuencias con lista fija (`seguimiento_plantillas`) solo quedan para las que ya estaban en curso.
- CAMPAÑAS A CONTACTOS EN PAUSA (Kommo, 2026-10-16): un "Si…" a la plantilla (`alResponderCampania` en `lib/bases.js`)
  pasa el chat a la IA si la cuenta está en automático. En "Automático, todo" la IA lo asesora y cotiza como a cualquier
  lead (20-oct-2026); en "Automático, solo datos", con respuesta a una difusión en los últimos 3 días, suma
  `INSTRUCCIONES_CAMPANIA`: pide edades y particular/recibo y pasa a humano para que cotice el asesor. En los dos modos,
  los chats que ya atiende el asesor (modo humano) no los toca la IA.
- CAMPAÑA KOMMO DE GABY — LANZADA EL 15-DIC-2026 (Darío: "quiero empezar hoy mismo pero fraccionado… gradual para evitar baneos"):
  difusión "Kommo · contestaron alguna vez" de la cuenta de Gaby (plantilla `recontacto_kommo_contesto_gaby_img`, aprobada), 123
  contactos de su Kommo (los que siguen en la base: "Kommo (importados)" y las columnas de 60 días ya cumplidas; sin ganados,
  perdidos, auditoría ni los que están en el embudo), `por_tanda` 3, 20 el primer día y 30 por día. Creada a mano en la base con el
  mismo criterio que `scripts/campania-kommo.mjs`, pero cargando solo los que no se iban a omitir (si no, las tandas se gastaban en
  omitidos). Falta el grupo "nunca contestaron" (~199): decidir mirando la calidad del número y las respuestas del primero
  (en octubre respondió 28% el de "contestaron" y 5% el de "nunca").
- HORARIO DE CAMPAÑAS (15-dic-2026): lunes a viernes de 9 a 18 (`CAMPANIAS` en `lib/bases.js`; antes 10 a 17 desde el 19-oct).
- CAMPAÑAS "BASE COTIZADOS" — ARMADAS Y EN ESPERA, NO LANZAR HASTA QUE DARÍO DIGA "lanzalas" (17-dic-2026): para cada cuenta (Darío
  y Gaby) 4 difusiones llamadas "Base cotizados · …" con los que contestaron alguna vez y recibieron cotización (los que cumplen
  las reglas del motor, sin campaña en 30 días ni pendiente en otra difusión): "SMG02 a S1" (oferta del S1), "SMG20 a S2" (SMG20
  del interior, oferta del S2), "Promo 15%" (resto con plan cotizado, plantilla de la promo con imagen) y "Sin dato de plan"
  (plantilla genérica de vigencia a principio de mes). Plantillas ya aprobadas, una por cuenta de Meta (las de Gaby son las suyas).
  Todas con `desde` = 2027-12-31 (placeholder: el motor no manda nada). Para lanzar: cambiar `desde` de las 4 de la cuenta a la
  fecha elegida (por_tanda 3; topes por día ya cargados: 30 por día en total, 20 el primer día). En Gaby, ojo con la difusión
  "Kommo · contestaron alguna vez" que corre en paralelo (suma el tope diario). Antes de lanzar, volver a revisar quién sigue
  elegible (ventas nuevas, bajas, ia_bloqueada) y evitar feriados (24-25 dic, 31 dic-1 ene). El resultado del segmento "contestó y
  cotizado" en octubre fue 28% de respuesta; los que nunca contestaron, 5% (no vale la pena gastar plantilla en masa en ellos).
- CHATS COMO WHATSAPP (20-oct-2026, migración 0060): borrador por chat en el navegador (`lib/borradores.js`); formato
  *negrita* _cursiva_ ~tachado~ `código`, citas y links en las burbujas (`componentes/TextoWhatsApp.js`); vista previa de
  links (`/api/vista-link`); atajos de teclado (`bandeja/Atajos.js`, Ctrl+/); reacciones nuevas animadas; Cámara en
  adjuntar (celular); stickers, contactos y ubicación con mapa; info del mensaje (`mensajes.entregado_at/leido_at`);
  mensajes fijados (`mensajes.fijado_at`, hasta 4); selección múltiple (`BarraSeleccion.js`); buscar por fecha; mensaje de
  ausencia fuera de horario (`lib/ausencia.js`, `config_asesor.ausencia_*`); chats que abren desde la memoria del navegador
  (`lib/chat-memoria.js`, se borra al cerrar sesión); modo oscuro (`lib/modo.js`, `oscuro.css`, elegido en Mi perfil y
  guardado por dispositivo). Lo que usa columnas nuevas no rompe nada si falta la 0060: solo no aparece.
- SEGUIMIENTOS Y COLUMNAS DE 60 DÍAS (20-oct-2026, migración 0061): nunca contestó → 3 plantillas en el mes (24 h,
  5 d, 15 d: `SEGUIMIENTO_NUNCA`); cotizado → "pudiste ver el plan?" a las 24 h, 72 h y 5 d, nunca promos
  (`SEGUIMIENTO_COTIZADO`, también cuando cotiza la IA o el asesor en automático); conversó y dejó de contestar → 4
  (24/48/72 h/5 d). Plantillas armadas por paso `seg_nunca_N` / `seg_cotizado_N` (+`_gaby`); si no están aprobadas, elige
  la IA. Sin respuesta al final → columna "Cotizado 60 días" (`fueCotizado`) o "No contesta 60 días" (`aColumna60` en
  `lib/seguimiento.js`): chat cerrado, sin mensajes, no pasa a la base del mes; `contactos.campania_desde` = +60 días,
  antes de eso las difusiones lo omiten. Si escribe, vuelve al embudo (Cotizado / En conversación). Por cerrar no entra.
  PERDIDO fuera de todas las bandejas aunque escriba (queda en su columna del Embudo con el mensaje sin leer).
- ETIQUETA "Cotizados" (migración 0062, trigger `etiquetar_cotizado` sobre `contactos`): la pone la base a todo contacto
  con una cotización enviada (`cotizacion.enviadas` tipo cotizacion) o en Cotizado o una etapa posterior. No se saca sola.
- "CONTACTAR EN 60 DÍAS" (migración 0063): globito de la ficha para el "por ahora no" (`contactarEn60` en
  `bandeja/[id]/acciones.js`): pasa a esa columna (está en `COLUMNAS_60`), chat cerrado, `fecha_acordada` a 60 días a las
  10 → ese día se lo retoma solo. Si escribe antes vuelve al embudo (a Cotizado si se le cotizó).
- PASO DEL ASESOR (migración 0064, `lib/paso-del-asesor.js`): lo que el asesor programa a mano en Próximo paso (editor o
  globitos) queda marcado (`conversaciones.seguimiento_por_asesor`) y, hasta esa fecha, ni la IA (`gestionar_seguimiento`,
  default de fin de turno, cotización) ni `programarSecuencia` lo pisan; solo una fecha acordada con el cliente. Al
  llegar el paso, `procesarUno` saca la marca. Sin la columna no hace nada (las lecturas ignoran el error).
- TOPE DE APORTES (Darío, 4-nov-2026): con recibo de sueldo, `planTopeAportes` (lib/cotizador.js) = el plan más alto
  (sin Sport) que los aportes cubren sin diferencia. La IA cotiza ese en vez del que pidió si es más alto
  (`cotizacionParaIA`, `porAportes`); en la ficha el carrusel lo marca "Sin diferencia · el más alto".
- AUDITORÍA MÉDICA NO SE TOCA (Darío, 20-oct-2026: preexistencias, tema delicado): nunca sale nada automático. Sin
  seguimientos ni fecha acordada (`procesarUno` lo chequea antes), sin campañas ni base del mes (`lib/bases.js`), sin
  columnas de 60 días, sin mensaje de ausencia, la IA no le escribe (`responderComoAsesor`) y "Que siga la IA" lo rechaza.
- ENVÍO DE AUDIOS CONFIABLE (migración 0065, 21-oct-2026, `lib/whatsapp/envio-audio.js`): todo audio saliente se guarda
  'pendiente' y lo manda el SERVIDOR (`despacharAudio`: 3 intentos, si no 'fallido' con "Reintentar" en la burbuja →
  `despacharAudioPendiente`). Grabación de la bandeja: guardar (enviarDesdeBandeja tipo grabacion sin path → `subirA`) →
  el navegador sube → `despacharAudioPendiente`. Cerrar el chat o la pestaña no lo corta; el cron retoma los pendientes
  colgados (`rescatarAudiosPendientes`). Biblioteca: se sube a Meta una vez por número y se reusa `audios.meta_media_id`
  (se renueva a los 25 días o si Meta lo rechaza). Las grabaciones se codifican a 24 kbps. Sin la 0065 sale por link como antes.
- AHORRO DE TRANSFERENCIA (21-oct-2026): notas de voz y videos con preload="none" (se bajan al tocar play; la duración
  se lee de los últimos 6 KB del OGG y queda en el navegador); PDF sin vista previa embebida (se bajan al abrirlos).
  Links firmados de 7 días reusados (`lib/url-firmada.js` en el navegador, firmados en lote; `/api/archivo` en el
  servidor con la redirección en caché 5 días). Todo lo que se sube lleva `cacheControl: CACHE_ARCHIVO` (1 año,
  `lib/cache-archivos.js`); los archivos viejos conservan su caché de 1 h (no se re-suben).
- COLUMNAS DE 30 DÍAS (migración 0066, 21-oct-2026): el que termina las plantillas sin contestar va a "Cotizado 30 días"
  o "No contesta 30 días" (`aColumna60` en `lib/seguimiento.js`; campaña a los 30 días). Las de 60 quedan con los que ya
  estaban. Todas están en `COLUMNAS_60` (lib/formato.js). Sin la 0066, van a las de 60 como antes.
- "TODOS" CON GANADOS Y PERDIDOS (21-oct-2026): `traerLista` (lib/consultas.js) suma los chats cerrados en Ganado/Perdido;
  en Mis chats se ven solo en "Todos" y al buscar, con su etapa como etiqueta. Los demás filtros y contadores, sin ellos.
- Fotos y videos del cliente muestran abajo el texto que escribió (texto_original si la IA renombró el archivo).
- CELULAR MÁS RÁPIDO (21-oct-2026): `public/sw.js` se activa siempre (`componentes/GuardarApp.js`) y guarda en el
  dispositivo SOLO piezas fijas (`/_next/static`, íconos, fondos, `/opus`); pantallas, datos y archivos van siempre a
  internet. La lista abre al instante con los últimos 25 chats guardados (`guardarListaEnMemoria` → `ListaCargando`) y se
  dibuja de a 60 (`TANDA_LISTA`). El saldo de IA del layout va en paralelo y trae solo los consumos necesarios.
- AHORRO EN META (migraciones 0068 y 0070, 22-oct-2026): `plantillas.version_utilidad` = su versión de utilidad (0070: COPIA EXACTA del texto, nombre + "_u", solo las que no hablan de promos; las reescrituras `_util` de la 0068 quedaron sin uso); al mandar, si
  está aprobada (activa + categoria utility) sale esa (`enviarMensaje` en lib/whatsapp/enviar.js); si Meta la reclasifica,
  vuelve la original. Las versiones no se eligen sueltas en los seguimientos de la IA. Con la ventana de 24 h abierta,
  toda plantilla sin imagen sale como TEXTO (gratis; sin botones); si Meta responde 131047, sale como plantilla.
  Campañas/promos siguen siendo marketing.
- MENOS PLANTILLAS (22-oct-2026): al que nunca contestó, la bienvenida y UNA plantilla a los 5 días (finde → lunes;
  `SEGUIMIENTO_NUNCA`, `MAX_PLANTILLAS_NUNCA` corta también las secuencias en curso y las listas fijas) y enseguida a
  "No contesta 30 días". Cotizado: 24 h, 72 h, 7 días y 20 días del último mensaje (`SEGUIMIENTO_COTIZADO`, también
  para los que estaban en curso con una cadencia vieja: `SEGUIMIENTOS_VIEJOS`) y enseguida a "Cotizado 30 días".
  PrepagaYa ya no manda a Kommo: solo CRM o mail (los destinos viejos de Kommo se leen como el CRM de esa cuenta).
  La IA manda UN texto por turno
  (`textosEnviados` en lib/ia/asesor.js; la cotización puede ir igual). Campaña Kommo solo a los que contestaron
  (`scripts/campania-kommo.mjs`, `--con-nunca` para sumar el otro grupo; SQL 0069 frena los pendientes de Darío).
  Plantillas con nombre fijo en el saludo (`tieneNombreFijo`) no salen en seguimientos ni se mandan a Meta.
- SALESFORCE ↔ CRM (migración 0074, 9-nov-2026, `lib/salesforce.js`): Salesforce de SMG no tiene API para el asesor; lo
  opera un script de Tampermonkey en su compu. Ficha → "Pedir link a Salesforce" (`PedidoSalesforce.js`, pide DNI) deja un
  pedido en `acciones_salesforce` ('transicionar' si vino de Salesforce, 'cargar_nuevo' si no; `datos` = lo de la ficha). El
  script (`herramientas/salesforce-pedidos.user.js`) lo trae con GET `/api/salesforce/acciones` y avisa con PATCH
  `/api/salesforce/acciones/[id]` (en_curso / listo con `link` / error); auth = clave personal (`x-api-key`, Mi perfil →
  Script de Salesforce; tabla `claves_script`, solo el hash). El link que vuelve es el "Link de autogestión" de la
  Oportunidad (manual B2C: Candidato → Listo para convertir → Convertir → Oportunidad "A cotizar" → Cotizador → Cotizar →
  "Generar Link Autogestión"), dominio asociarme.swissmedical|clubswiss (`linkAsociarme` en lib/venta.js); "Enviar al
  cliente" = `enviarLinkPago` con `linkAlta` (texto `mensajeAltaOnline`). Sin link, DNI + N° de precarga arman el de
  bienvenida. Los scripts de leads (v3.6) mandan `salesforce_id` (00Q… de la URL) → `contactos.salesforce_id`. Script de
  pedidos v0.2: semiautomático (abre el lead, toma el link de la pantalla); los pasos de Salesforce se automatizan después.
- PLANILLA DE VENTAS (migración 0075, 9-nov-2026, `/ventas/planilla`): tabla `ventas` (una fila por venta, RLS por cuenta),
  pestañas por mes (el de la fecha de venta). Las del CRM entran solas (trigger `venta_a_planilla` sobre `contactos.venta`
  y `etapa_id`; estado: Ganado = impactada, Falta de cobro = falta_de_cobro, Perdido = baja; desregulado → vigencia 1 del mes
  siguiente). Se cargan y corrigen a mano (`editada_a_mano`: el trigger ya no pisa nombre/plan/cuota, sí el estado). La
  carga BU se calcula una vez con la cotización del lead (`cargaBU`, lista activa) al abrir la planilla. CSV para Excel.
  Links de Salesforce: link de desregulación (paso 2) = https://asociarme.swissmedical.com.ar/planes/reingreso; link de
  afiliación = asociarme.swissmedical.com.ar/asesor/<usuario>/<legajo>/<número> (Darío confirma qué es el número).
- PLANILLA: MES DE PRODUCCIÓN, ORIGEN Y OV LARGA (migración 0076, 9-nov-2026): `ventas.mes` (1° del mes; lo completa el
  trigger `ventas_mes_de_produccion` con el mes de la venta; desplegable en la 1ª columna, las pestañas filtran por él),
  `ventas.origen` (globito de color; SGC no se ofrece) y `ventas.onboarding` = "OV larga" (botón ONBOARDING, "+ Venta por OV
  larga", casilla en Registrar venta; fila lila). Tarjetas de arriba filtran (estado y Vendido PrepagaYa/Salesforce con
  carga BU). En falta de cobro: chip de vigencia + "Recordar pago" (`recordarPago` en ventas/planilla/acciones.js: texto
  con la ventana abierta, plantilla del link de pago si está cerrada). En el celular cada venta es una tarjeta. Sin la
  0076 la planilla anda como antes (por fecha de venta).
- ORIGEN E INCLUSIONES (migración 0077, 9-nov-2026): en la planilla el origen se elige entre SGC, Salesforce, PrepagaYa,
  Referido, Afinidad e Inclusión (las viejas con otro origen lo conservan). Inclusión abre titular, persona a incluir y
  valor (`ventas.titular/incluido/valor_inclusion`); sin la 0077 no se ofrece Inclusión.
- CONVERSACIÓN FLUIDA COMO WHATSAPP (12-nov-2026, "en el celular se cuelga la barra de conversación"). Tres causas:
  (1) cada movimiento del dedo guardaba un estado-objeto y redibujaba TODOS los mensajes (medido: 539 ms por cuadro →
  17 ms). Ahora `Burbuja` es `memo` y `Conversacion` le pasa objetos fijos (`fijas`, avatares con useMemo); lo que se mide
  al desplazar va en referencias y la fecha flotante se escribe directo en pantalla (`medirDesplazamiento`); los
  `Intl.DateTimeFormat` de lib/formato.js se crean una sola vez. (2) Los envíos iban como acciones de Next, que salen DE A
  UNA: un pedido colgado (señal del celular, aviso de lectura) trababa todos los de atrás hasta salir del chat. Ahora
  enviar, mandar un audio subido y avisar lectura/escribiendo van por `/api/chat` (lib/chat-pedidos.js: tope de tiempo y
  reintento; si la ruta falla, sale por la acción de siempre), en orden (`enOrden`) y con `idCliente`: el navegador le pone
  el id al mensaje y un pedido repetido NO sale dos veces (`enviarDesdeBandeja` → `enviarMensaje({ idMensaje })`). Lo que
  no salió por falta de conexión se reintenta solo al volver la red. (3) El panel de grabación podía quedar clavado si el
  grabador no entregaba el audio: `Grabador` vuelve solo a los 6 s (`grabacion_trabada` en diagnóstico) y no arranca dos
  veces ni por un doble toque después de enviar. Además: el chat queda anclado abajo (teclado, fotos que cargan:
  ResizeObserver; `pegado`), lo que llega mientras se lee más arriba no mueve la pantalla y suma un número al botón de
  bajar, el teclado no se cierra al enviar (`sinRobarFoco`), la flecha de volver VUELVE a la lista si se vino de ahí
  (`VolverAChats` + lib/ruta-anterior.js), tocar foto o nombre abre la ficha, `AlVolver` le pide un latido a la conexión
  en vivo al volver a la app, y `AltoVisible` se vuelve a medir al volver, girar o cambiar de cuadro de texto.
  Probar sin servidor: `/vista-previa?chat&largo=400` (solo el chat, como en el celular; `window.__llegaMensaje('hola')`).
- CELULAR: TELÉFONO COPIABLE Y ALTO DE PANTALLA QUE SE CORRIGE SOLO (13-nov-2026): en la cabecera del chat el número va
  corto (`telefonoCorto`) y el botón C (`componentes/CopiarTelefono.js`) queda a la vista; también "Copiar teléfono" en el ⋮ y
  una fila Teléfono con "Copiar" en la ficha. `lib/copiar.js` copia con respaldo (textarea escondido) para los WebView sin
  navigator.clipboard. `AltoVisible` ahora fija `--alto-visible` SIEMPRE desde visualViewport en el celular (≤760 px), lo
  vuelve a medir en cada cambio de pantalla y una vez por segundo, y compara con lo que hay en la página (antes, un alto viejo
  dejaba la barra de escribir afuera hasta cerrar y abrir el CRM). Si la barra igual queda afuera avisa `barra_oculta` a
  diagnóstico (con medidas). El cartel de aviso (Avisos.js) anota el chat que se abre (`recordarChat`).
- FICHA DIFERIDA EN EL CELULAR (26-nov-2026, auditoría de velocidad): al abrir un chat en el celular la ficha entera se
  armaba igual aunque estaba fuera de pantalla (6 conexiones en vivo, 2 consultas, cálculo de precios y su código). Ahora
  `ChatVista` la carga (`next/dynamic`) y la arma recién al tocar Ficha, y baja su código a los 3 s para que el primer toque
  sea inmediato; `page.js` decide por la cabecera `sec-ch-ua-mobile`/user-agent (`celular`). Pantalla ancha (>1180 px) o
  compu: se arma desde el servidor como siempre. Probar: `/vista-previa?chat&vista=celular|compu`. Medido (producción local,
  celular simulado con CPU 4 veces más lenta): el chat abre en ~1 s; la ficha sumaba ~10% de CPU y ~100 nodos.
- AUDIO DEL PLAN QUE SE COTIZA (Darío, 26-nov-2026, chat de Yasmina): derivando aportes que cubren un plan más alto, el
  cotizador cotiza ese (`planTopeAportes`) pero la IA elegía el audio por su cuenta: mandó el del S2 y el del SMG20 con la
  cotización del SMG50. Ahora `enviar_audio` (lib/ia/asesor.js) pasa por `audioPorAportes` (lib/ia/cotizar-ia.js): el único
  audio que sale es el del plan tope, el de la zona del audio elegido (o el de "todas"); si ya se lo mandó en las últimas
  48 h no se repite (contestá por texto) y si no hay audio de ese plan no sale ninguno (nunca el de otro plan). Lo
  común del cálculo quedó en `calcularLead`. Prueba: `node scripts/probar-audio-aportes.mjs`.
- MENSAJE ERRÓNEO, MI DÍA Y ENTRADA CORTA (26-nov-2026, migración 0082): globito rojo "Mensaje erróneo N" en Mis chats
  (`esErroneo` en lib/mi-dia.js) que junta los chats cuyo último mensaje nuestro NO salió (`conversaciones.envio_fallido_at`/
  `envio_fallido_motivo`, los pone el trigger `marcar_envio_fallido` sobre `mensajes` y los saca cuando sale un mensaje igual
  o posterior; las notas del sistema no cuentan) y los que no tienen teléfono válido (`contactos.telefono` vacío: el análisis
  automático no pudo arreglarlo). Cada fila lleva un cartel con el motivo en castellano (`motivoErroneo`, códigos de Meta) y
  el menú de la flechita tiene "Mensaje erróneo: ya lo resolví". Perdido no cuenta. `traerLista` sigue andando si falta la
  0082 (reintenta sin esas columnas). MI DÍA (`/mi-dia`, `armarMiDia` en lib/mi-dia.js, `MiDia.js` sin estado): mensajes
  erróneos, te esperan, para hoy (lo programado por el asesor, vencido o de hoy), falta de cobro (de `ventas`; "Reclamar" desde
  2 días) y el resumen del mes; cada chat sale una sola vez, en ese orden. La animación de entrada (Intro) dura 0,75 s (antes
  1,5 s) y no sale si el CRM se abre directo en un chat. Probar sin servidor: `/vista-previa?midia`.
- UN SOLO AUDIO DE PLAN POR TURNO (Darío, 7-dic-2026, chat de Carolina Benavidez): la IA mandó el audio del SMG02 y el del
  SMG20 seguidos; los dos mensajes del turno (`MAX_MENSAJES_POR_TURNO`) se gastaron en audios y la cotización no salió hasta las
  8 de la mañana siguiente. Ahora `enviar_audio` (lib/ia/asesor.js) rechaza el segundo audio del turno (`audiosEnviados`) y, tras
  el primero, le recuerda a la IA mandar la cotización de ESE plan: audio + cotización son los dos mensajes del turno.
- ORDEN DE PLANES EN AMBA (Darío, 7-dic-2026): la IA arranca siempre con el SMG02 (su audio y su cotización); si el cliente
  pregunta por otras opciones, más cobertura o más sanatorios, sigue con el SMG20; si pide algo más económico o le parece
  caro, va con el S1. Nunca dos planes a la vez (`INSTRUCCIONES_COTIZAR` en lib/ia/asesor.js). Resto del país: S2 primero.
- AUDIO DE LA ZONA DEL CLIENTE Y SIN REPETIR (Darío, 10-dic-2026, lead de GBA de PrepagaYa): la IA mandó el audio del S2
  ("Genérico interior") y cotizó el S1. `enviar_audio` pasa ahora por `audioDeSuZona` (lib/ia/cotizar-ia.js, con `audiosDelPlan`
  de lib/audios-plan.js): si el audio elegido es de un plan que no existe en su zona (S2 en AMBA; S1 y SMG02 fuera de AMBA) o de
  una zona que no le corresponde, se cambia ANTES de enviar por el del plan equivalente / de su zona (primero su zona puntual,
  después el genérico de su región, por último "todo el país"); sin audio para su zona no sale ninguno. Solo con la zona
  confirmada. Va antes del control de aportes. Además `planYaCotizado`: si ese plan ya se le cotizó en las últimas 48 h, el audio
  no se repite ni "para corregir" (queda mal). Pruebas: `node scripts/probar-audio-zona.mjs`.
- DNI DE TODOS LOS QUE CONTRATAN Y SIN TERCERA PERSONA (Darío, 15-dic-2026, chat de Xiomara, Campana): cotizó 2 personas y la IA
  pidió solo el DNI del titular, y lo escribió como "el DNI de Xiomara" siendo ella quien escribe. Ahora, al confirmar, pide
  frente y dorso del DNI de cada integrante del grupo (`datosDelAlta` en lib/ia/datos-alta.js cuenta las personas del
  relevamiento y exige el DNI completo de cada una: `faltan` frena el "listo_para_cerrar" hasta tenerlos; lo que ya mandó o se
  está leyendo no se vuelve a pedir). Revierte lo del 17-nov (solo el titular). Y `motivoTerceraPersona` (lib/ia/reglas-mensaje.js)
  bloquea "el DNI/mail/datos de <nombre del cliente>" en `enviar_mensaje`: al cliente se le habla de vos y a los demás por
  parentesco ("tu pareja"). Pruebas: `probar-datos-alta`, `probar-reglas-ia`.
- Pendiente: transcripción de audios entrantes (proveedor a definir), seguimientos dentro de las 24 h.
- Registro público desactivado: los usuarios se crean desde Supabase > Authentication.
- `robots` bloquea indexación.

## Para que la pantalla no se cuelgue (reglas de interfaz)
El 2026-10-08 el CRM quedó "colgado" (no se podía abrir un chat ni cambiar de sección) por un bucle de redibujado en
`Deslizable`: un `useEffect` sin dependencias ponía un estado-objeto después de cada dibujo. No era de sesiones.
- Todo `useEffect` lleva lista de dependencias. Si tiene que correr en cada dibujo, la línea de arriba lo explica con
  `// efecto-en-cada-dibujo: <por qué es seguro>`. Lo controla `scripts/revisar-pantallas.mjs`, que corre dentro de
  `npm run build` (sin eso no se publica) y a mano con `npm run revisar`.
- Estado que sale de MEDIR la pantalla (anchos, scroll, si algo desborda): guardar lo último medido en un `useRef` y
  no llamar al `set…` si no cambió; usar valores sueltos (verdadero/falso, números), no objetos nuevos.
- En el chat, nada de lo que pasa al desplazar puede redibujar la lista de mensajes: medir en un `requestAnimationFrame`,
  guardar en referencias y llamar al `set…` solo si cambió algo que se ve. A `Burbuja` (memo) pasarle siempre los mismos
  objetos (no armar `{…}` ni funciones nuevas en cada dibujo).
- Lo que el asesor espera que salga YA (enviar un mensaje) no va como acción de servidor: Next las manda de a una y una
  colgada frena a todas. Va por `/api/chat` con tope de tiempo (lib/chat-pedidos.js). Las acciones quedan para lo demás.
- `app/Vigia.js` (en el layout raíz) es la red de seguridad: si se toca un enlace interno y a los 8 s la pantalla sigue
  en el mismo lugar, carga la página de destino entera; y manda a los registros los cuelgues y los errores de JavaScript.
  No usar `<a>`/`<Link>` con `preventDefault` para otra cosa que navegar (para eso, `<button>`).
- Ante un "se cuelga": PRIMERO mirar los avisos del navegador, antes de pensar en sesiones o en el servidor:
  `vercel logs --project crm-asesor --scope forza-projects --environment production --since 1h -q diagnostico`
  (tipos: `navegacion_trabada`, `redibujado_continuo`, `error`, `error_pantalla`; entran por `/api/diagnostico`).
- Las rutas `/api/*` quedan fuera del proxy: ahí NO usar el cliente de Supabase para mirar la sesión (puede renovarla
  o borrar las cookies a destiempo). Para saber de quién es el navegador: `lib/cuenta-cookie.js` (solo lee).
- Un navegador guarda UNA sesión por dirección (la comparten todas sus pestañas). Dos cuentas a la vez en la misma
  compu = dos direcciones distintas (o ventana de incógnito).

## MVP (orden sugerido)
1. Login (Supabase Auth) y esquema de base: contactos/leads, conversaciones, mensajes, etiquetas,
   etapas del embudo, audios (biblioteca), campañas, origen del lead.
2. Webhook real: guardar cada mensaje en la base ANTES de procesarlo; idempotencia por id de
   mensaje de Meta; responder 200 rápido.
3. Bandeja web estilo WhatsApp (sin logo, nombre ni verde de WhatsApp): lista de chats con etiquetas y
   filtros, conversación, ficha del lead. Tiempo real con Supabase Realtime.
4. Envío de mensajes, audios y plantillas; indicador de ventana de 24 h.
5. Ingreso de leads por formulario (endpoint único para todas las webs) y de leads de Swiss Medical;
   deduplicar por teléfono; disparar plantilla de bienvenida.
6. Asesor IA: relevamiento (edades de todos, zona, grupo familiar, situación laboral/aportes),
   elección de audio de la biblioteca, manejo de objeciones, etiquetado automático,
   pase a humano con resumen, seguimientos dentro de la ventana de 24 h.
7. Cotización automática en la ficha (carrusel de planes + campañas).
8. Versión instalable en el celular (PWA). App nativa más adelante.

## Diseño de referencia
Maqueta (web + app): https://claude.ai/artifact/XCZYBywPyPhQ9KhBiPqKFu
Tipografía Figtree; acento verde azulado #0B6E5F; fondo de chat #EDE8E0; burbuja saliente #D7F0E8.
Layout web: riel de navegación | lista de chats | conversación | ficha del lead.

## Cotizador (fuente de precios)
El cotizador actual (cotizadorsmg.com.ar, en Hostinger) tiene toda la lógica en un `index.html`:
- `PRICES[zona].directo|derivacion[plan]` con claves de edad `h35, r36, r41, r46, r51, r56, r61`
  y de hijos `hj1` (primer hijo) y `hjA` (hijos adicionales). Hijos de 21+ pagan por edad.
- Zonas: AMBA, INTERIOR, CORDOBA, PATAGONIA, TDF, RESTO.
- Planes: S1, SMG02, S2, Sport-S, SMG20, SMG30, Sport, SMG40, Sport+, SMG50, SMG60, SMG70.
- Campañas (descuento por integrante):
  - individual50: 50% a menores de 26, resto 0%.
  - familiar: 50% a menores de 26, resto 15%.
  - monotributo: 25% a todos.
  - nordelta: hijos 50%, menores de 26 50%, resto 25%.
- Total = suma(base × (1 + aumento%) × (1 − descuento)). La derivación descuenta además el aporte
  según sueldo bruto.
- Plan: migrar las tablas a Supabase y cargar cada lista mensual desde un panel.
Pedirle al usuario el `index.html` del cotizador para importar las tablas.

## Reglas del asesor IA
- Nunca inventar precios ni coberturas: solo usar datos del cotizador y de la base de conocimiento.
- Pasar a humano si: pide cotización formal, menciona enfermedades/tratamientos, está listo para
  cerrar, o se enoja.
- Respetar la ventana de 24 h de WhatsApp; fuera de ella solo plantillas aprobadas.
- Datos de salud: tratarlos con cuidado (Ley 25.326).
