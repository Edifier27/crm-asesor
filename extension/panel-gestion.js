// Pestañas Hoy, Campaña y Contactos del panel. Todo sale de los datos guardados en el navegador (comun.js).
(function () {
  const GS = globalThis.GS;
  const $ = (s) => document.querySelector(s);
  const h = (tag, props, ...hijos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const c of hijos.flat(Infinity)) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
    return e;
  };
  const btn = (texto, onclick, clase = '', extra = {}) => h('button', { class: `b ${clase}`, type: 'button', onclick, ...extra }, texto);
  const aviso = (t, e) => window.avisar && window.avisar(t, e);
  const mandar = (trabajo) => chrome.runtime.sendMessage({ tipo: 'directo', trabajo });
  const COLORES_AV = ['#e07a5f', '#3d85c6', '#81b29a', '#9b6bb3', '#d4a373', '#4a9fb5', '#c0577a', '#6a994e'];
  const COLOR_ETAPA = { nuevo: '#9ca3af', en_conversacion: '#2563eb', cotizado: '#d97706', por_cerrar: '#7c3aed', ganado: '#16a34a', perdido: '#b91c1c' };
  const iniciales = (n) => String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  const avatar = (c) => h('div', { class: 'av', style: `background:${COLORES_AV[[...String(c.nombre || c.telefono || '?')].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORES_AV.length]}` }, iniciales(c.nombre));
  const nombre = (c) => c.nombre || (c.telefono ? `+${c.telefono}` : 'Sin nombre');
  const punto = (etapa) => h('span', { class: 'punto', style: `background:${COLOR_ETAPA[etapa] || '#9ca3af'}` });
  const hace = (ms) => { const m = Math.max(1, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
  const montar = (cont, ...hijos) => { cont.textContent = ''; cont.append(...hijos.flat(Infinity).filter(Boolean)); };
  const el = { hoy: () => $('#vista-hoy'), contactos: () => $('#vista-contactos'), campana: () => $('#vista-campana') };
  const activa = () => (document.querySelector('.pestana.activa') || {}).dataset?.vista;

  // Abre el chat del contacto con el texto escrito (nunca lo manda). Sin teléfono, lo busca por nombre.
  async function abrirChat(c, texto, origen) {
    const r = c.telefono ? await mandar({ telefono: c.telefono, texto, modo: 'preparar', origen: origen || null }) : await chrome.runtime.sendMessage({ tipo: 'abrir-por-nombre', nombre: c.nombre, texto });
    if (r && !r.ok) aviso(r.error, true);
    return Boolean(r && r.ok);
  }

  // Espera el resultado de un envío (lo deja fondo.js en storage cuando WhatsApp Web contesta)
  function esperarResultado(id, ms = 130000) {
    return new Promise((ok) => {
      const fin = (r) => { chrome.storage.onChanged.removeListener(escucha); clearTimeout(t); ok(r); };
      const escucha = (c) => { if (c.ultimoResultado && c.ultimoResultado.newValue && c.ultimoResultado.newValue.id === id) fin(c.ultimoResultado.newValue); };
      const t = setTimeout(() => fin({ ok: false, error: 'WhatsApp Web no respondió a tiempo.' }), ms);
      chrome.storage.onChanged.addListener(escucha);
      chrome.storage.local.get('ultimoResultado').then((o) => { if (o.ultimoResultado && o.ultimoResultado.id === id) fin(o.ultimoResultado); });
    });
  }

  // ================= HOY =================
  const sHoy = { modo: 'lista', anio: Number(GS.diaAR().slice(0, 4)), mes0: Number(GS.diaAR().slice(5, 7)) - 1, dia: GS.diaAR(), mas: null, mover: null };

  async function dibujarHoy() {
    const [agenda, contactos, envios, cfg, { auto }] = await Promise.all([GS.DB.agenda(), GS.DB.contactos(), GS.DB.envios(), GS.DB.config(), chrome.storage.local.get('auto')]);
    const por = Object.fromEntries(contactos.map((c) => [c.id, c]));
    const ahora = Date.now();
    const validas = agenda.filter((a) => por[a.contactoId]);
    if (sHoy.modo === 'calendario') return montar(el.hoy(), h('div', { class: 'pc' }, btn('‹ Volver a Hoy', () => { sHoy.modo = 'lista'; dibujarHoy(); }, 'g'), calendario(validas.filter((a) => a.estado !== 'cancelado'), por, contactos, ahora)));

    const { vencidos, paraHoy, despues } = GS.clasificarAgenda(validas, ahora);
    const ahoraLista = [...vencidos, ...paraHoy];
    const cupo = GS.cupoDelDia(envios, cfg.tope, ahora);
    const pendientesIds = new Set(validas.filter((a) => a.estado === 'pendiente').map((a) => a.contactoId));
    const nuevos = contactos.filter((c) => c.etapa === 'nuevo' && !c.ultimoContacto && !c.noEscribir && !pendientesIds.has(c.id)).slice(0, 5);

    const escribir = async (a) => {
      const c = por[a.contactoId];
      if (await abrirChat(c, a.mensaje ? GS.aplicarPlantilla(a.mensaje, c) : '', { tipo: 'agenda', id: a.id })) { await GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }); await GS.DB.guardarContacto({ id: c.id, ultimoContacto: Date.now() }); }
    };
    const fila = (a, { principal }) => {
      const c = por[a.contactoId]; const venc = a.cuando <= ahora; const abierto = sHoy.mas === a.id;
      const texto = a.mensaje ? `“${GS.aplicarPlantilla(a.mensaje, c)}”` : c.notas;
      return h('div', { class: 'fila' },
        h('div', { class: 'fila-1' }, avatar(c), h('div', { class: 't' }, h('b', {}, nombre(c)), h('small', { class: venc ? 'venc' : '' }, punto(c.etapa), `${GS.rotuloEtapa(c.etapa)} · ${venc ? `venció ${hace(a.cuando)}` : GS.cuandoLindo(a.cuando, ahora)}`), texto ? h('small', { class: 'pre' }, texto) : null),
          principal ? btn('Escribir', () => escribir(a), 'p') : null, btn('⋯', () => { sHoy.mas = abierto ? null : a.id; sHoy.mover = null; dibujarHoy(); }, 'mas')),
        abierto ? h('div', { class: 'fila-2' }, btn('Hecho', async () => { await GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }); sHoy.mas = null; }, 'g'), btn('Mover', () => { sHoy.mover = sHoy.mover === a.id ? null : a.id; dibujarHoy(); }, 'g'), btn('Quitar', async () => { await GS.DB.quitarAgenda(a.id); sHoy.mas = null; }, 'g peligro')) : null,
        abierto && sHoy.mover === a.id ? h('div', { class: 'fila-2' }, h('input', { class: 'in', type: 'date', id: `mv-d-${a.id}`, value: GS.diaAR(a.cuando) }), h('input', { class: 'in', type: 'time', id: `mv-h-${a.id}`, value: GS.horaAR(a.cuando) }),
          btn('Guardar', async () => { await GS.DB.cambiarAgenda(a.id, { cuando: GS.instanteAR($(`#mv-d-${a.id}`).value, $(`#mv-h-${a.id}`).value), avisado: false, estado: 'pendiente' }); sHoy.mas = null; sHoy.mover = null; }, 'p'), btn('Mañana', async () => { await GS.DB.cambiarAgenda(a.id, { cuando: GS.instanteAR(GS.sumarDias(GS.diaAR(), 1), GS.horaAR(a.cuando)), avisado: false }); sHoy.mas = null; sHoy.mover = null; }, 'g')) : null);
    };

    montar(el.hoy(), h('div', { class: 'pc' },
      auto && auto.activa ? h('div', { class: 'banda-auto', onclick: () => window.irA('campana') }, `▶ Campaña automática activa · ${auto.enviados || 0} enviados · ${auto.estado || ''}`) : null,
      h('div', { class: 'stats' }, h('div', { class: `stat ${vencidos.length ? 'alerta' : ''}` }, h('b', {}, ahoraLista.length), h('span', {}, 'para escribir hoy')), h('div', { class: 'stat' }, h('b', {}, cupo.hechos, h('small', {}, `/${cupo.tope}`)), h('span', {}, 'campaña de hoy'))),
      !ahoraLista.length && !despues.length && !nuevos.length ? h('p', { class: 'vacio' }, 'Todavía no hay nada para hoy. En un chat, tocá la pastilla de arriba y elegí cómo terminó: te deja el aviso programado.') : null,
      ahoraLista.length ? [h('div', { class: 'sec' }, 'AHORA'), ahoraLista.map((a) => fila(a, { principal: true }))] : (despues.length || nuevos.length ? h('p', { class: 'vacio' }, 'Nada urgente por ahora. 🎉') : null),
      despues.length ? [h('div', { class: 'sec' }, 'MÁS TARDE'), despues.slice(0, 6).map((a) => fila(a, { principal: false })), despues.length > 6 ? h('p', { class: 'ayuda' }, `y ${despues.length - 6} más (mirá el calendario)`) : null] : null,
      nuevos.length ? [h('div', { class: 'sec' }, 'SIN CONTACTAR'), nuevos.map((c) => h('div', { class: 'fila' }, h('div', { class: 'fila-1' }, avatar(c), h('div', { class: 't' }, h('b', {}, nombre(c)), h('small', {}, punto('nuevo'), 'Nuevo')), btn('Escribir', async () => { if (await abrirChat(c, '', null)) await GS.DB.guardarContacto({ id: c.id, ultimoContacto: Date.now() }); }, 'p'))))] : null,
      h('div', { class: 'pie-links' }, btn('📅 Calendario', () => { sHoy.modo = 'calendario'; dibujarHoy(); }, 'g'), btn('⏰ Programados que salen solos', () => window.irA('programados'), 'g'))));
  }

  function calendario(agenda, por, contactos, ahora) {
    const porDia = GS.agendaPorDia(agenda);
    const vecino = (n) => { const d = new Date(Date.UTC(sHoy.anio, sHoy.mes0 + n, 1)); sHoy.anio = d.getUTCFullYear(); sHoy.mes0 = d.getUTCMonth(); dibujarHoy(); };
    const hoyYmd = GS.diaAR(ahora);
    const del = porDia[sHoy.dia] || [];
    const celdas = GS.semanasDelMes(sHoy.anio, sHoy.mes0).flat().map((d) => {
      if (!d) return h('div', { class: 'cal-v' });
      const items = porDia[d] || []; const pend = items.filter((a) => a.estado === 'pendiente').length;
      return h('button', { type: 'button', class: `cal-c ${d === sHoy.dia ? 'sel' : ''} ${d === hoyYmd ? 'hoy' : ''}`, onclick: () => { sHoy.dia = d; dibujarHoy(); } }, h('span', {}, Number(d.slice(8))), items.length ? h('i', { class: pend ? 'pend' : 'ok' }, pend || items.length) : null);
    });
    const selContacto = h('select', { class: 'in' }, h('option', { value: '' }, 'Elegí un contacto…'), contactos.filter((c) => !c.noEscribir).map((c) => h('option', { value: c.id }, nombre(c))));
    const inHora = h('input', { class: 'in', type: 'time', value: '10:00' });
    const inMsg = h('textarea', { class: 'in', rows: 2, placeholder: 'Mensaje (opcional, con {nombre})' });
    return h('div', {},
      h('div', { class: 'mes' }, btn('‹', () => vecino(-1), 'g'), h('b', {}, `${GS.MESES[sHoy.mes0]} ${sHoy.anio}`), btn('›', () => vecino(1), 'g')),
      h('div', { class: 'cal' }, GS.DIAS_SEMANA.map((d) => h('div', { class: 'cal-d' }, d)), celdas),
      h('div', { class: 'sec' }, `${sHoy.dia.split('-').reverse().join('/')}${sHoy.dia === hoyYmd ? ' · HOY' : ''}`),
      !del.length ? h('p', { class: 'vacio' }, 'Nada programado este día.') : del.map((a) => {
        const c = por[a.contactoId];
        return h('div', { class: `fila ${a.estado === 'hecho' ? 'hecho' : ''}` }, h('div', { class: 'fila-1' }, avatar(c), h('div', { class: 't' }, h('b', {}, `${GS.horaAR(a.cuando)} · ${nombre(c)}`), h('small', {}, punto(c.etapa), `${GS.rotuloEtapa(c.etapa)}${a.estado === 'hecho' ? ' · hecho ✔' : ''}`), a.mensaje ? h('small', { class: 'pre' }, `“${GS.aplicarPlantilla(a.mensaje, c)}”`) : null),
          a.estado === 'pendiente' ? [btn('Hecho', () => GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }), 'g'), btn('Quitar', () => GS.DB.quitarAgenda(a.id), 'g peligro')] : null));
      }),
      h('div', { class: 'sec' }, 'PROGRAMAR PARA ESTE DÍA'),
      h('div', { class: 'caja' }, selContacto, inHora, inMsg, btn('Programar', async () => {
        if (!selContacto.value) return aviso('Elegí un contacto.', true);
        const cu = GS.instanteAR(sHoy.dia, inHora.value || '10:00');
        if (!(cu > Date.now())) return aviso('Elegí un día y hora que no hayan pasado.', true);
        await GS.DB.programar({ contactoId: selContacto.value, cuando: cu, mensaje: inMsg.value }); aviso('Programado.');
      }, 'p')));
  }

  // ================= CAMPAÑA =================
  const sCam = { grupo: 'contestaron_no_cerraron', saltados: [], preparado: null, espera: 0, ocupado: false, error: '', variantes: null, tope: null, pausa: null, timer: null, editar: false };
  const TEXTO_EJEMPLO = 'Hola {nombre}, ¿pudiste ver con tu familia el plan que te pasé? Si querés lo repasamos y te lo ajusto.';
  const ROTULO_GRUPO = { contestaron_no_cerraron: 'Contestaron', no_contestaron: 'Sin respuesta', mes_pasado: 'Mes pasado' };

  async function dibujarCampana() {
    const [contactos, cfg, envios, { auto }] = await Promise.all([GS.DB.contactos(), GS.DB.config(), GS.DB.envios(), chrome.storage.local.get('auto')]);
    const enAuto = Boolean(auto && auto.activa);
    if (!sCam.variantes) { sCam.variantes = cfg.variantes.length ? [...cfg.variantes] : [TEXTO_EJEMPLO]; sCam.tope = cfg.tope; sCam.pausa = cfg.pausa; if (!cfg.variantes.length) sCam.editar = true; }
    const ahora = Date.now();
    const cupo = GS.cupoDelDia(envios, cfg.tope, ahora);
    const conteo = GS.contarPorGrupo(contactos, ahora);
    const cola = GS.elegibles(contactos, sCam.grupo, ahora).filter((c) => !sCam.saltados.includes(c.id));
    const siguiente = sCam.preparado ? contactos.find((c) => c.id === sCam.preparado.contactoId) || null : cola[0] || null;
    const variante = GS.varianteQueToca(cfg.variantes, envios.length);
    const texto = siguiente && variante ? GS.aplicarPlantilla(variante.texto, siguiente) : '';
    const origen = siguiente ? { tipo: 'campania', contactoId: siguiente.id, grupo: sCam.grupo, variante: variante ? variante.indice : null } : null;

    const empezarPausa = () => {
      sCam.espera = cfg.pausa; clearInterval(sCam.timer);
      if (!sCam.espera) return;
      sCam.timer = setInterval(() => { sCam.espera -= 1; if (sCam.espera <= 0) { clearInterval(sCam.timer); sCam.espera = 0; } if (activa() === 'campana') dibujarCampana(); }, 1000);
    };
    const confirmarHorario = () => GS.enHorarioHabil() || confirm('Ahora estás fuera de lunes a viernes de 8 a 20. ¿Mandar igual?');
    const correr = async (modo) => {
      if (modo === 'enviar' && !confirmarHorario()) return;
      sCam.ocupado = true; sCam.error = ''; dibujarCampana();
      const r = await mandar({ telefono: siguiente.telefono, texto, modo, origen });
      if (!r.ok) { sCam.ocupado = false; sCam.error = r.error; return dibujarCampana(); }
      const res = await esperarResultado(r.id);
      sCam.ocupado = false;
      if (!res.ok) sCam.error = res.error || 'No salió el mensaje.';
      else { sCam.error = ''; if (modo === 'enviar') empezarPausa(); else sCam.preparado = origen; }
      dibujarCampana();
    };
    const confirmarEnviado = async () => { const r = await GS.DB.registrarEnvio(sCam.preparado); sCam.preparado = null; if (r.error) sCam.error = r.error; else empezarPausa(); dibujarCampana(); };

    const iniciarAuto = async () => {
      if (!cfg.variantes.length) return aviso('Primero guardá el mensaje (abajo, en “Editar mensajes”).', true);
      if (!cola.length) return aviso('No quedan contactos en este grupo.', true);
      const dias = Math.max(1, Math.ceil(cola.length / cfg.tope));
      const fuera = !GS.enHorarioHabil();
      const texto = `Se va a mandar el mensaje a ${cola.length} contacto${cola.length === 1 ? '' : 's'} (“${ROTULO_GRUPO[sCam.grupo]}”), de a uno, con una pausa de ${cfg.pausa} a ${cfg.pausa * 2} s y hasta ${cfg.tope} por día: unos ${dias} día${dias === 1 ? '' : 's'}.\n\nChrome tiene que quedar abierto con WhatsApp Web.${cfg.variantes.length < 2 ? '\n\nOjo: con una sola versión del texto el riesgo de que WhatsApp bloquee el número es mayor. Conviene escribir 2 o 3 versiones.' : ''}${fuera ? '\n\nAhora estás fuera de lunes a viernes de 8 a 20: empieza igual y respeta el tope.' : ''}\n\n¿Empezar?`;
      if (!confirm(texto)) return;
      const r = await chrome.runtime.sendMessage({ tipo: 'auto-iniciar', grupo: sCam.grupo, forzarHorario: fuera });
      if (r && !r.ok) aviso(r.error || 'No se pudo empezar.', true);
    };
    const pausarAuto = () => chrome.runtime.sendMessage({ tipo: 'auto-pausar' });

    const seg = h('div', { class: 'seg' }, GS.GRUPOS.map((g) => h('button', { type: 'button', class: sCam.grupo === g.id ? 'on' : '', onclick: () => { sCam.grupo = g.id; sCam.preparado = null; dibujarCampana(); } }, `${ROTULO_GRUPO[g.id]} ${conteo[g.id]}`)));
    const progreso = h('div', {}, h('div', { class: 'cupo' }, h('b', {}, `${cupo.hechos} de ${cupo.tope} hoy`), h('span', {}, cupo.quedan ? `quedan ${cupo.quedan}` : 'cupo completo')), h('div', { class: 'barra-cupo' }, h('div', { style: `width:${Math.min(100, (cupo.hechos / cupo.tope) * 100)}%` })));
    const tarjetaAuto = enAuto ? h('div', { class: 'card' }, h('b', { style: 'font-size:15px' }, '▶ Campaña automática activa'), h('p', { class: 'estado-auto' }, auto.estado || ''),
      h('p', { class: 'ayuda' }, `Esta tanda: ${auto.enviados || 0} enviados · hoy ${cupo.hechos} de ${cupo.tope} · quedan ${cola.length} en el grupo`), btn('Pausar', pausarAuto, 'grande gris', { id: 'auto-pausar' }), h('p', { class: 'ayuda centro' }, 'Dejá Chrome abierto con WhatsApp Web. Manda de a uno y respeta el tope y el horario.')) : null;
    const bloqueAuto = !enAuto && variante && cola.length ? h('div', { class: 'caja' }, h('b', {}, 'Enviar a todos de a poco'), h('p', { class: 'ayuda' }, `Manda el mensaje a los ${cola.length} de este grupo, de a uno, con pausa y hasta ${cfg.tope} por día (lunes a viernes de 8 a 20). Dejá Chrome abierto con WhatsApp Web; podés pausar cuando quieras.`), btn('▶ Empezar', iniciarAuto, 'p', { id: 'auto-iniciar' }), auto && auto.estado ? h('p', { class: 'ayuda' }, `Última vez: ${auto.estado}`) : null) : null;
    const tarjeta = !enAuto && siguiente && variante && cupo.quedan > 0 ? h('div', { class: 'card' },
      h('div', { class: 'fila-1' }, avatar(siguiente), h('div', { class: 't' }, h('b', {}, nombre(siguiente)), h('small', {}, punto(siguiente.etapa), `${GS.rotuloEtapa(siguiente.etapa)}${siguiente.ultimoContacto ? ` · último contacto ${hace(siguiente.ultimoContacto)}` : ''}`))),
      h('div', { class: 'burbuja' }, texto),
      !sCam.preparado ? [
        btn(sCam.ocupado ? 'Mandando…' : sCam.espera > 0 ? `Esperá ${sCam.espera} s…` : 'Enviar y siguiente ▶', () => correr('enviar'), 'grande', { disabled: sCam.ocupado || sCam.espera > 0, id: 'cam-enviar' }),
        h('div', { class: 'links' }, btn('Saltear', () => { sCam.saltados.push(siguiente.id); dibujarCampana(); }, 'g', { disabled: sCam.ocupado }), btn('Solo preparar', () => correr('preparar'), 'g', { disabled: sCam.ocupado || sCam.espera > 0 }), btn('No escribirle más', async () => { await GS.DB.guardarContacto({ id: siguiente.id, noEscribir: true }); }, 'g peligro', { disabled: sCam.ocupado }))
      ] : [h('p', { class: 'ayuda' }, 'Quedó escrito en su chat. Revisalo, apretá Enter en WhatsApp y confirmá acá.'), btn('Ya lo envié ✔', confirmarEnviado, 'grande'), h('div', { class: 'links' }, btn('No lo envié', () => { sCam.preparado = null; sCam.saltados.push(siguiente.id); dibujarCampana(); }, 'g'))]) : null;

    const editor = h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Escribí hasta 4 versiones: se van rotando (mandar siempre el mismo texto a mucha gente es lo que más llama la atención de WhatsApp). {nombre} se reemplaza por el nombre de cada persona.'),
      sCam.variantes.map((v, i) => { const t = h('textarea', { class: 'in', rows: 3, oninput: (e) => { sCam.variantes[i] = e.target.value; } }); t.value = v; return h('div', { class: 'var' }, t, sCam.variantes.length > 1 ? btn('×', () => { sCam.variantes.splice(i, 1); dibujarCampana(); }, 'mas') : null); }),
      sCam.variantes.length < 4 ? btn('+ Otra versión', () => { sCam.variantes.push(''); dibujarCampana(); }, 'g') : null,
      h('div', { class: 'dos' }, h('label', {}, 'Tope por día', h('input', { class: 'in', type: 'number', min: 1, max: 200, value: sCam.tope, oninput: (e) => { sCam.tope = e.target.value; } })), h('label', {}, 'Pausa (seg)', h('input', { class: 'in', type: 'number', min: 0, max: 600, value: sCam.pausa, oninput: (e) => { sCam.pausa = e.target.value; } }))),
      btn('Guardar mensajes', async () => { await GS.DB.guardarConfig({ variantes: sCam.variantes, tope: sCam.tope, pausa: sCam.pausa }); sCam.variantes = null; sCam.editar = false; aviso('Campaña guardada.'); }, 'p'));

    montar(el.campana(), h('div', { class: 'pc' }, seg, progreso,
      !variante ? h('p', { class: 'aviso-v' }, 'Primero guardá al menos un mensaje (abajo, en “Editar mensajes”).') : null, tarjetaAuto, tarjeta, bloqueAuto,
      cupo.quedan <= 0 && !enAuto ? h('p', { class: 'aviso-v' }, `Hoy ya hiciste los ${cupo.tope}. Mañana seguís con el resto.`) : null,
      variante && !siguiente && cupo.quedan > 0 && !enAuto ? h('p', { class: 'vacio' }, 'No quedan contactos para este grupo por ahora.') : null,
      sCam.error ? h('p', { class: 'error' }, sCam.error) : null,
      h('button', { type: 'button', class: 'plegado', onclick: () => { sCam.editar = !sCam.editar; dibujarCampana(); } }, h('span', {}, `✎ Editar mensajes (${cfg.variantes.length || 0} ${cfg.variantes.length === 1 ? 'versión' : 'versiones'})`), h('span', {}, sCam.editar ? '▴' : '▾')),
      sCam.editar ? editor : null,
      h('p', { class: 'ayuda centro' }, 'Un clic = un mensaje · pausa entre uno y otro · lunes a viernes 8–20')));
  }

  // ================= CONTACTOS =================
  const sCon = { q: '', etapa: '', abierto: null, panel: null };

  async function dibujarContactos() {
    const lista = await GS.DB.contactos();
    const q = sCon.q.trim().toLowerCase(); const dig = q.replace(/\D/g, '');
    const visibles = lista.filter((c) => (!sCon.etapa || c.etapa === sCon.etapa) && (!q || String(c.nombre || '').toLowerCase().includes(q) || (dig && (c.telefono || '').includes(dig)))).sort((a, b) => b.creado - a.creado);

    const buscar = h('input', { class: 'in', placeholder: 'Buscar por nombre o teléfono', value: sCon.q, oninput: (e) => { sCon.q = e.target.value; clearTimeout(buscar._t); buscar._t = setTimeout(dibujarContactos, 200); } });
    const filtro = h('select', { class: 'in', onchange: (e) => { sCon.etapa = e.target.value; dibujarContactos(); } }, h('option', { value: '' }, 'Todas las etapas'), GS.ETAPAS.map(([v, r]) => h('option', { value: v, selected: sCon.etapa === v }, r)));

    let panel = null;
    if (sCon.panel === 'nuevo') {
      const nom = h('input', { class: 'in', placeholder: 'Nombre' }); const tel = h('input', { class: 'in', placeholder: 'Teléfono (ej. 11 2233 4455)', type: 'tel' });
      panel = h('div', { class: 'caja' }, nom, tel, btn('Guardar', async () => { const t = GS.normalizarTelefono(tel.value); if (!t) return aviso('El teléfono no parece válido (con código de área, sin 15).', true); await GS.DB.guardarContacto({ nombre: nom.value.trim(), telefono: t }); sCon.panel = null; aviso('Contacto guardado.'); }, 'p'));
    } else if (sCon.panel === 'importar') {
      const ta = h('textarea', { class: 'in', rows: 6, placeholder: 'Marcela Rossi, 11 2233 4455\nJulián Pérez, 351 555 1234' });
      panel = h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Pegá un contacto por línea: Nombre, teléfono (o solo el teléfono). Los repetidos no se duplican.'), ta, btn('Importar', async () => { const r = await GS.DB.importarLista(ta.value); aviso(`${r.creados} nuevos${r.repetidos ? `, ${r.repetidos} ya estaban` : ''}${r.invalidos ? `, ${r.invalidos} inválidos` : ''}.`, !r.creados && r.invalidos > 0); if (r.creados) sCon.panel = null; }, 'p'));
    } else if (sCon.panel === 'respaldo') {
      const arch = h('input', { type: 'file', accept: 'application/json', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const r = await GS.DB.importarRespaldo(JSON.parse(await f.text())); aviso(r.error || `Respaldo cargado: ${r.contactos} contactos.`, Boolean(r.error)); if (!r.error) sCon.panel = null; } catch { aviso('No pude leer ese archivo.', true); } } });
      panel = h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Tus datos están solo en este Chrome. Guardá un respaldo de vez en cuando (y antes de desinstalar la extensión).'),
        btn('Exportar respaldo', async () => { const blob = new Blob([JSON.stringify(await GS.DB.exportar(), null, 1)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: `respaldo-asesor-${GS.diaAR()}.json` }); document.body.append(a); a.click(); a.remove(); }, 'p'), h('p', { class: 'ayuda' }, 'Cargar un respaldo REEMPLAZA lo que hay ahora:'), arch);
    }

    const editor = (c) => {
      const f = { nombre: h('input', { class: 'in', value: c.nombre || '' }), tel: h('input', { class: 'in', value: c.telefono || '', placeholder: 'Teléfono', type: 'tel' }),
        etapa: h('select', { class: 'in' }, GS.ETAPAS.map(([v, r]) => h('option', { value: v, selected: c.etapa === v }, r))),
        contesto: h('select', { class: 'in' }, h('option', { value: '' }, 'Sin dato'), h('option', { value: 'si', selected: c.contesto === true }, 'Contestó'), h('option', { value: 'no', selected: c.contesto === false }, 'No contestó')),
        notas: h('textarea', { class: 'in', rows: 3, placeholder: 'Notas: qué dijo, qué quiere, cuándo retomarlo…' }), no: h('input', { type: 'checkbox', checked: c.noEscribir }) };
      f.notas.value = c.notas || ''; f.no.checked = Boolean(c.noEscribir);
      return h('div', { class: 'caja' }, h('label', {}, 'Nombre', f.nombre), h('label', {}, 'Teléfono', f.tel), h('div', { class: 'dos' }, h('label', {}, 'Etapa', f.etapa), h('label', {}, '¿Contestó?', f.contesto)), h('label', {}, 'Notas', f.notas),
        h('label', { class: 'check' }, f.no, ' No escribirle más (queda afuera de las campañas)'),
        h('div', { class: 'f-b' }, btn('Guardar', async () => {
          const t = f.tel.value.trim() ? GS.normalizarTelefono(f.tel.value) : null;
          if (f.tel.value.trim() && !t) return aviso('El teléfono no parece válido.', true);
          await GS.DB.guardarContacto({ id: c.id, nombre: f.nombre.value.trim(), telefono: t, etapa: f.etapa.value, contesto: f.contesto.value === '' ? null : f.contesto.value === 'si', notas: f.notas.value, noEscribir: f.no.checked });
          sCon.abierto = null; aviso('Guardado.');
        }, 'p'), !c.noEscribir ? btn('Mandarle hoy', async () => { await GS.DB.programar({ contactoId: c.id, cuando: Date.now(), mensaje: '' }); aviso('Quedó en Hoy.'); }, 'g') : null, btn('Borrar', async () => { if (confirm('¿Borrar este contacto y lo programado?')) { await GS.DB.borrarContacto(c.id); sCon.abierto = null; } }, 'g peligro')));
    };

    montar(el.contactos(), h('div', { class: 'pc' }, h('div', { class: 'barra2' }, buscar, filtro),
      h('div', { class: 'pie-links izq' }, btn('+ Contacto', () => { sCon.panel = sCon.panel === 'nuevo' ? null : 'nuevo'; dibujarContactos(); }, 'g'), btn('Importar lista', () => { sCon.panel = sCon.panel === 'importar' ? null : 'importar'; dibujarContactos(); }, 'g'), btn('Respaldo', () => { sCon.panel = sCon.panel === 'respaldo' ? null : 'respaldo'; dibujarContactos(); }, 'g')),
      panel, !visibles.length ? h('p', { class: 'vacio' }, lista.length ? 'Ningún contacto coincide.' : 'Todavía no hay contactos. En un chat tocá la pastilla de arriba (“＋ Guardar”), o importá una lista.') : null,
      visibles.slice(0, 200).map((c) => h('div', { class: 'fila' },
        h('div', { class: 'fila-1' }, avatar(c), h('div', { class: 't', style: 'cursor:pointer', onclick: () => { sCon.abierto = sCon.abierto === c.id ? null : c.id; dibujarContactos(); } }, h('b', {}, nombre(c)), h('small', {}, punto(c.etapa), `${GS.rotuloEtapa(c.etapa)} · ${c.contesto === true ? 'contestó' : c.contesto === false ? 'no contestó' : 'sin dato'}${c.telefono ? '' : ' · sin teléfono'}${c.noEscribir ? ' · no escribirle' : ''}`)),
          c.telefono || c.nombre ? btn('Abrir chat', () => abrirChat(c, '', null), 'g') : null),
        sCon.abierto === c.id ? editor(c) : null)),
      visibles.length > 200 ? h('p', { class: 'ayuda' }, `Se muestran 200 de ${visibles.length}: usá el buscador.`) : null));
    if (document.activeElement === document.body && sCon.q) buscar.focus();
  }

  // ================= Dibujo según pestaña =================
  async function globito() {
    const [agenda, contactos] = await Promise.all([GS.DB.agenda(), GS.DB.contactos()]);
    const ids = new Set(contactos.map((c) => c.id));
    const n = agenda.filter((a) => a.estado === 'pendiente' && a.cuando <= Date.now() && ids.has(a.contactoId)).length;
    const cuenta = $('#cuenta-hoy'); cuenta.textContent = n; cuenta.hidden = !n;
  }
  window.dibujarVista = (vista) => { if (vista === 'hoy') dibujarHoy(); else if (vista === 'contactos') dibujarContactos(); else if (vista === 'campana') dibujarCampana(); };
  const redibujarActiva = () => { const v = activa(); if (v === 'hoy' || v === 'contactos' || v === 'campana') window.dibujarVista(v); };
  chrome.storage.onChanged.addListener((c) => {
    if (c.gs_agenda || c.gs_contactos) { globito(); redibujarActiva(); }
    if ((c.gs_envios || c.auto) && (activa() === 'campana' || activa() === 'hoy')) redibujarActiva();
    if (c.vistaPanel && c.vistaPanel.newValue && Date.now() - c.vistaPanel.newValue.at < 10000) window.irA(c.vistaPanel.newValue.vista);
  });
  // Al abrirse: si venía pedida una pestaña (el botón $ de la pastilla), ir ahí; si no, queda en Hoy
  chrome.storage.local.get('vistaPanel').then((o) => { if (o.vistaPanel && Date.now() - o.vistaPanel.at < 10000) window.irA(o.vistaPanel.vista); });
  dibujarHoy(); globito();
  setInterval(() => { globito(); if (activa() === 'hoy' && sHoy.mas === null && sHoy.modo === 'lista') dibujarHoy(); }, 60000);
})();
