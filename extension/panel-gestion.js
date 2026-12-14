// Pestañas Hoy, Contactos y Campaña del panel. Todo sale de los datos guardados en el navegador (comun.js).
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
    for (const c of hijos.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
    return e;
  };
  const btn = (texto, onclick, clase = '', extra = {}) => h('button', { class: `gs-btn ${clase}`, type: 'button', onclick, ...extra }, texto);
  const aviso = (t, e) => window.avisar && window.avisar(t, e);
  const chip = (etapa) => h('span', { class: `chip e-${etapa}` }, GS.rotuloEtapa(etapa));
  const mandar = (trabajo) => chrome.runtime.sendMessage({ tipo: 'directo', trabajo });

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

  const el = { hoy: () => $('#vista-hoy'), contactos: () => $('#vista-contactos'), campana: () => $('#vista-campana') };
  const activa = () => (document.querySelector('.pestana.activa') || {}).dataset?.vista;
  const montar = (cont, ...hijos) => { cont.textContent = ''; cont.append(...hijos.flat().filter(Boolean)); };

  // ================= HOY =================
  const sHoy = { modo: 'lista', anio: Number(GS.diaAR().slice(0, 4)), mes0: Number(GS.diaAR().slice(5, 7)) - 1, dia: GS.diaAR(), movir: null };

  async function dibujarHoy() {
    const [agenda, contactos] = await Promise.all([GS.DB.agenda(), GS.DB.contactos()]);
    const por = Object.fromEntries(contactos.map((c) => [c.id, c]));
    const ahora = Date.now();
    const { vencidos, paraHoy, despues } = GS.clasificarAgenda(agenda.filter((a) => por[a.contactoId]), ahora);

    const abrirChat = (a) => { const c = por[a.contactoId]; const texto = a.mensaje ? GS.aplicarPlantilla(a.mensaje, c) : ''; const pedido = c.telefono ? mandar({ telefono: c.telefono, texto, modo: 'preparar', origen: { tipo: 'agenda', id: a.id } }) : chrome.runtime.sendMessage({ tipo: 'abrir-por-nombre', nombre: c.nombre, texto }); pedido.then((r) => r && !r.ok && aviso(r.error, true)); };
    const hecho = async (a) => { await GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }); await GS.DB.guardarContacto({ id: a.contactoId, ultimoContacto: Date.now() }); };

    const fila = (a, venc) => {
      const c = por[a.contactoId];
      const mover = sHoy.movir === a.id;
      return h('div', { class: `fila ${venc ? 'venc' : ''}` },
        h('div', { class: 'f-t' }, h('b', {}, c.nombre || (c.telefono ? `+${c.telefono}` : 'Sin nombre')), ' ', chip(c.etapa), h('small', {}, `${venc ? 'Venció ' : ''}${GS.cuandoLindo(a.cuando, ahora)}`),
          a.mensaje ? h('small', { class: 'prev' }, `“${GS.aplicarPlantilla(a.mensaje, c)}”`) : null, c.notas ? h('small', { class: 'nota' }, c.notas) : null),
        h('div', { class: 'f-b' }, btn('Abrir chat', () => abrirChat(a)), btn('Hecho', () => hecho(a), 'sec'), btn('Mover', () => { sHoy.movir = mover ? null : a.id; dibujarHoy(); }, 'sec'), btn('Quitar', () => GS.DB.quitarAgenda(a.id), 'sec peligro')),
        mover ? h('div', { class: 'f-m' }, h('input', { type: 'date', id: `mv-d-${a.id}`, value: GS.diaAR(a.cuando) }), h('input', { type: 'time', id: `mv-h-${a.id}`, value: GS.horaAR(a.cuando) }),
          btn('Guardar', async () => { const cu = GS.instanteAR($(`#mv-d-${a.id}`).value, $(`#mv-h-${a.id}`).value); await GS.DB.cambiarAgenda(a.id, { cuando: cu, avisado: false, estado: 'pendiente' }); sHoy.movir = null; }), btn('Mañana', async () => { await GS.DB.cambiarAgenda(a.id, { cuando: GS.instanteAR(GS.sumarDias(GS.diaAR(), 1), GS.horaAR(a.cuando)), avisado: false }); sHoy.movir = null; }, 'sec')) : null);
    };

    const programadosIds = new Set(agenda.filter((a) => a.estado === 'pendiente').map((a) => a.contactoId));
    const nuevos = contactos.filter((c) => c.etapa === 'nuevo' && !c.ultimoContacto && !c.noEscribir && c.telefono && !programadosIds.has(c.id)).slice(0, 30);

    const cab = h('div', { class: 'sub' }, btn('Lista', () => { sHoy.modo = 'lista'; dibujarHoy(); }, sHoy.modo === 'lista' ? '' : 'sec'), btn('Calendario', () => { sHoy.modo = 'calendario'; dibujarHoy(); }, sHoy.modo === 'calendario' ? '' : 'sec'));
    if (sHoy.modo === 'calendario') return montar(el.hoy(), cab, calendario(agenda.filter((a) => por[a.contactoId] && a.estado !== 'cancelado'), por, contactos, ahora));

    const total = vencidos.length + paraHoy.length;
    montar(el.hoy(), cab, h('h2', { class: 'h' }, `Hoy · ${total ? `${total} para contactar` : 'nada pendiente'}`),
      !agenda.length && !nuevos.length ? h('p', { class: 'vacio' }, 'Todavía no programaste nada. En un chat tocá “⏰ Programar”, o en Contactos usá “Mandarle hoy”.') : null,
      vencidos.length ? [h('h3', { class: 'h3 rojo' }, `Vencidos (${vencidos.length})`), vencidos.map((a) => fila(a, true))] : null,
      paraHoy.length ? [h('h3', { class: 'h3' }, `Para hoy (${paraHoy.length})`), paraHoy.map((a) => fila(a, false))] : null,
      nuevos.length ? [h('h3', { class: 'h3 gris' }, `Nuevos sin contactar (${nuevos.length})`), nuevos.map((c) => h('div', { class: 'fila' },
        h('div', { class: 'f-t' }, h('b', {}, c.nombre || `+${c.telefono}`), ' ', chip('nuevo')),
        h('div', { class: 'f-b' }, btn('Abrir chat', () => mandar({ telefono: c.telefono, texto: '', modo: 'preparar', origen: null })), btn('Mandarle hoy', () => GS.DB.programar({ contactoId: c.id, cuando: Date.now(), mensaje: '' }), 'sec'))))] : null,
      despues.length ? h('p', { class: 'ayuda' }, `Después: ${despues.length} programado${despues.length === 1 ? '' : 's'} en los próximos días (mirá el Calendario).`) : null);
  }

  function calendario(agenda, por, contactos, ahora) {
    const porDia = GS.agendaPorDia(agenda);
    const mes2 = (n) => String(n).padStart(2, '0');
    const vecino = (n) => { const d = new Date(Date.UTC(sHoy.anio, sHoy.mes0 + n, 1)); sHoy.anio = d.getUTCFullYear(); sHoy.mes0 = d.getUTCMonth(); dibujarHoy(); };
    const hoyYmd = GS.diaAR(ahora);
    const del = porDia[sHoy.dia] || [];
    const celdas = GS.semanasDelMes(sHoy.anio, sHoy.mes0).flat().map((d) => {
      if (!d) return h('div', { class: 'cal-v' });
      const items = porDia[d] || []; const pend = items.filter((a) => a.estado === 'pendiente').length;
      return h('button', { type: 'button', class: `cal-c ${d === sHoy.dia ? 'sel' : ''} ${d === hoyYmd ? 'hoy' : ''}`, onclick: () => { sHoy.dia = d; dibujarHoy(); } }, h('span', {}, Number(d.slice(8))), items.length ? h('i', { class: pend ? 'pend' : 'ok' }, pend || items.length) : null);
    });
    let sel = ''; let hora = '10:00'; let msg = '';
    const selContacto = h('select', { class: 'in' }, h('option', { value: '' }, 'Elegí un contacto…'), contactos.filter((c) => !c.noEscribir).map((c) => h('option', { value: c.id }, c.nombre || `+${c.telefono}`)));
    const inHora = h('input', { class: 'in', type: 'time', value: hora });
    const inMsg = h('textarea', { class: 'in', rows: 3, placeholder: 'Mensaje (opcional, con {nombre}). Avisa a la hora y deja el chat listo.' });
    return h('div', {},
      h('div', { class: 'mes' }, btn('‹', () => vecino(-1), 'sec'), h('b', {}, `${GS.MESES[sHoy.mes0]} ${sHoy.anio}`), btn('›', () => vecino(1), 'sec')),
      h('div', { class: 'cal' }, GS.DIAS_SEMANA.map((d) => h('div', { class: 'cal-d' }, d)), celdas),
      h('h3', { class: 'h3' }, `${sHoy.dia.split('-').reverse().join('/')}${sHoy.dia === hoyYmd ? ' · hoy' : ''}`),
      !del.length ? h('p', { class: 'vacio' }, 'Nada programado este día.') : del.map((a) => {
        const c = por[a.contactoId];
        return h('div', { class: `fila ${a.estado === 'hecho' ? 'hecho' : ''}` }, h('div', { class: 'f-t' }, h('b', {}, `${GS.horaAR(a.cuando)} · ${c.nombre || '+' + c.telefono}`), ' ', chip(c.etapa), a.estado === 'hecho' ? h('small', {}, 'Hecho ✔') : null, a.mensaje ? h('small', { class: 'prev' }, `“${GS.aplicarPlantilla(a.mensaje, c)}”`) : null),
          a.estado === 'pendiente' ? h('div', { class: 'f-b' }, btn('Hecho', () => GS.DB.cambiarAgenda(a.id, { estado: 'hecho' }), 'sec'), btn('Quitar', () => GS.DB.quitarAgenda(a.id), 'sec peligro')) : null);
      }),
      h('h3', { class: 'h3' }, 'Programar para este día'),
      h('div', { class: 'caja' }, selContacto, inHora, inMsg, btn('Programar', async () => {
        if (!selContacto.value) return aviso('Elegí un contacto.', true);
        const cu = GS.instanteAR(sHoy.dia, inHora.value || '10:00');
        if (!(cu > Date.now())) return aviso('Elegí un día y hora que no hayan pasado.', true);
        await GS.DB.programar({ contactoId: selContacto.value, cuando: cu, mensaje: inMsg.value }); aviso('Programado.');
      })));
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
      panel = h('div', { class: 'caja' }, nom, tel, btn('Guardar', async () => { const t = GS.normalizarTelefono(tel.value); if (!t) return aviso('El teléfono no parece válido (con código de área, sin 15).', true); await GS.DB.guardarContacto({ nombre: nom.value.trim(), telefono: t }); sCon.panel = null; aviso('Contacto guardado.'); }));
    } else if (sCon.panel === 'importar') {
      const ta = h('textarea', { class: 'in', rows: 6, placeholder: 'Marcela Rossi, 11 2233 4455\nJulián Pérez, 351 555 1234' });
      panel = h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Pegá un contacto por línea: Nombre, teléfono (o solo el teléfono). Los repetidos no se duplican.'), ta, btn('Importar', async () => { const r = await GS.DB.importarLista(ta.value); aviso(`${r.creados} nuevos${r.repetidos ? `, ${r.repetidos} ya estaban` : ''}${r.invalidos ? `, ${r.invalidos} inválidos` : ''}.`, !r.creados && r.invalidos > 0); if (r.creados) sCon.panel = null; }));
    } else if (sCon.panel === 'respaldo') {
      const arch = h('input', { type: 'file', accept: 'application/json', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const r = await GS.DB.importarRespaldo(JSON.parse(await f.text())); aviso(r.error || `Respaldo cargado: ${r.contactos} contactos.`, Boolean(r.error)); if (!r.error) sCon.panel = null; } catch { aviso('No pude leer ese archivo.', true); } } });
      panel = h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Tus datos están solo en este Chrome. Guardá un respaldo de vez en cuando (y antes de desinstalar la extensión).'),
        btn('Exportar respaldo', async () => { const blob = new Blob([JSON.stringify(await GS.DB.exportar(), null, 1)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: `respaldo-asesor-${GS.diaAR()}.json` }); document.body.append(a); a.click(); a.remove(); }), h('p', { class: 'ayuda' }, 'Cargar un respaldo REEMPLAZA lo que hay ahora:'), arch);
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
        }), btn('Borrar', async () => { if (confirm('¿Borrar este contacto y lo programado?')) { await GS.DB.borrarContacto(c.id); sCon.abierto = null; } }, 'sec peligro')));
    };

    montar(el.contactos(), h('h2', { class: 'h' }, `Contactos · ${lista.length}`), h('div', { class: 'barra2' }, buscar, filtro),
      h('div', { class: 'f-b' }, btn('+ Contacto', () => { sCon.panel = sCon.panel === 'nuevo' ? null : 'nuevo'; dibujarContactos(); }), btn('Importar lista', () => { sCon.panel = sCon.panel === 'importar' ? null : 'importar'; dibujarContactos(); }, 'sec'), btn('Respaldo', () => { sCon.panel = sCon.panel === 'respaldo' ? null : 'respaldo'; dibujarContactos(); }, 'sec')),
      panel, !visibles.length ? h('p', { class: 'vacio' }, lista.length ? 'Ningún contacto coincide.' : 'Todavía no hay contactos. En un chat tocá “💾 Guardar”, o importá una lista.') : null,
      visibles.slice(0, 200).map((c) => h('div', { class: 'fila' },
        h('div', { class: 'f-t' }, h('b', {}, c.nombre || (c.telefono ? `+${c.telefono}` : 'Sin nombre')), ' ', chip(c.etapa), c.noEscribir ? h('span', { class: 'chip e-perdido' }, 'No escribirle') : null,
          h('small', {}, `${c.nombre && c.telefono ? `+${c.telefono} · ` : ''}${c.telefono ? '' : 'Sin teléfono · '}${c.contesto === true ? 'Contestó' : c.contesto === false ? 'No contestó' : 'Sin dato'}${c.ultimoContacto ? ` · último contacto ${GS.cuandoLindo(c.ultimoContacto).replace(/ \d\d:\d\d$/, '')}` : ''}`)),
        h('div', { class: 'f-b' }, c.telefono ? btn('Abrir chat', () => mandar({ telefono: c.telefono, texto: '', modo: 'preparar', origen: null })) : (c.nombre ? btn('Abrir chat', () => chrome.runtime.sendMessage({ tipo: 'abrir-por-nombre', nombre: c.nombre, texto: '' }).then((r) => r && !r.ok && aviso(r.error, true))) : null), !c.noEscribir ? btn('Mandarle hoy', async () => { await GS.DB.programar({ contactoId: c.id, cuando: Date.now(), mensaje: '' }); aviso('Quedó en Hoy.'); }, 'sec') : null, btn(sCon.abierto === c.id ? 'Cerrar' : 'Editar', () => { sCon.abierto = sCon.abierto === c.id ? null : c.id; dibujarContactos(); }, 'sec')),
        sCon.abierto === c.id ? editor(c) : null)),
      visibles.length > 200 ? h('p', { class: 'ayuda' }, `Se muestran 200 de ${visibles.length}: usá el buscador.`) : null);
    if (document.activeElement === document.body && sCon.q) buscar.focus();
  }

  // ================= CAMPAÑA =================
  const sCam = { grupo: 'contestaron_no_cerraron', saltados: [], preparado: null, espera: 0, ocupado: false, error: '', variantes: null, tope: null, pausa: null, guardado: '', timer: null };
  const TEXTO_EJEMPLO = 'Hola {nombre}, ¿pudiste ver con tu familia el plan que te pasé? Si querés lo repasamos y te lo ajusto.';

  async function dibujarCampana() {
    const [contactos, cfg, envios] = await Promise.all([GS.DB.contactos(), GS.DB.config(), GS.DB.envios()]);
    if (!sCam.variantes) { sCam.variantes = cfg.variantes.length ? [...cfg.variantes] : [TEXTO_EJEMPLO]; sCam.tope = cfg.tope; sCam.pausa = cfg.pausa; }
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

    const enviarYSeguir = async () => {
      if (!confirmarHorario()) return;
      sCam.ocupado = true; sCam.error = ''; dibujarCampana();
      const r = await mandar({ telefono: siguiente.telefono, texto, modo: 'enviar', origen });
      if (!r.ok) { sCam.ocupado = false; sCam.error = r.error; return dibujarCampana(); }
      const res = await esperarResultado(r.id);
      sCam.ocupado = false;
      if (!res.ok) sCam.error = res.error || 'No salió el mensaje.'; else { sCam.error = ''; empezarPausa(); }
      dibujarCampana();
    };
    const soloPreparar = async () => {
      sCam.ocupado = true; sCam.error = ''; dibujarCampana();
      const r = await mandar({ telefono: siguiente.telefono, texto, modo: 'preparar', origen });
      if (!r.ok) { sCam.ocupado = false; sCam.error = r.error; return dibujarCampana(); }
      const res = await esperarResultado(r.id);
      sCam.ocupado = false;
      if (!res.ok) sCam.error = res.error || 'No se pudo preparar el mensaje.'; else sCam.preparado = origen;
      dibujarCampana();
    };
    const confirmarEnviado = async () => { const r = await GS.DB.registrarEnvio(sCam.preparado); sCam.preparado = null; if (r.error) sCam.error = r.error; else empezarPausa(); dibujarCampana(); };

    const variantesUI = sCam.variantes.map((v, i) => h('div', { class: 'var' }, h('textarea', { class: 'in', rows: 3, oninput: (e) => { sCam.variantes[i] = e.target.value; } }, v), sCam.variantes.length > 1 ? btn('×', () => { sCam.variantes.splice(i, 1); dibujarCampana(); }, 'x') : null));
    variantesUI.forEach((n, i) => { n.querySelector('textarea').value = sCam.variantes[i]; });

    const grupo = h('select', { class: 'in', onchange: (e) => { sCam.grupo = e.target.value; sCam.preparado = null; dibujarCampana(); } }, GS.GRUPOS.map((g) => h('option', { value: g.id, selected: g.id === sCam.grupo }, `${g.rotulo} (${conteo[g.id]})`)));
    const sig = siguiente && variante && cupo.quedan > 0 ? h('div', { class: 'caja sig' },
      h('span', { class: 'ayuda' }, `Siguiente · quedan ${cola.length} en este grupo`), h('div', {}, h('b', {}, siguiente.nombre || `+${siguiente.telefono}`), ' ', chip(siguiente.etapa)), h('small', {}, `Variante ${variante.indice + 1} de ${variante.total}`), h('div', { class: 'msg' }, texto),
      !sCam.preparado ? [
        btn(sCam.ocupado ? 'Mandando…' : sCam.espera > 0 ? `Esperá ${sCam.espera} s…` : 'Enviar y siguiente ▶', enviarYSeguir, '', { disabled: sCam.ocupado || sCam.espera > 0, id: 'cam-enviar' }),
        h('div', { class: 'f-b' }, btn('Solo preparar', soloPreparar, 'sec', { disabled: sCam.ocupado || sCam.espera > 0 }), btn('Saltear', () => { sCam.saltados.push(siguiente.id); dibujarCampana(); }, 'sec'), btn('No escribirle más', async () => { await GS.DB.guardarContacto({ id: siguiente.id, noEscribir: true }); }, 'sec peligro'))
      ] : [h('p', { class: 'ayuda' }, 'Quedó escrito en su chat. Revisalo, apretá Enter en WhatsApp y confirmá acá.'), btn('Ya lo envié ✔', confirmarEnviado), h('div', { class: 'f-b' }, btn('No lo envié', () => { sCam.preparado = null; sCam.saltados.push(siguiente.id); dibujarCampana(); }, 'sec'))]) : null;

    montar(el.campana(), h('h2', { class: 'h' }, 'Campaña · un clic por mensaje'),
      h('div', { class: 'caja' }, h('label', {}, 'Grupo', grupo), h('p', { class: 'ayuda' }, `${GS.GRUPOS.find((g) => g.id === sCam.grupo).ayuda}. Quedan afuera los marcados “no escribirle más”, los que no tienen teléfono y los que recibieron algo hace menos de 3 días.`),
        h('div', { class: 'cupo' }, h('b', {}, `Hoy: ${cupo.hechos} de ${cupo.tope}`), h('span', {}, cupo.quedan ? `quedan ${cupo.quedan}` : 'cupo completo · mañana seguís')),
        h('div', { class: 'barra-cupo' }, h('div', { style: `width:${Math.min(100, (cupo.hechos / cupo.tope) * 100)}%` }))),
      !variante ? h('p', { class: 'aviso-v' }, 'Primero guardá al menos un texto abajo (en “Mensajes de la campaña”).') : null, sig,
      cupo.quedan <= 0 ? h('p', { class: 'aviso-v' }, `Hoy ya hiciste los ${cupo.tope}. Mañana seguís con el resto.`) : null,
      variante && !siguiente && cupo.quedan > 0 ? h('p', { class: 'vacio' }, 'No quedan contactos para este grupo por ahora.') : null,
      sCam.error ? h('p', { class: 'error' }, sCam.error) : null,
      h('h3', { class: 'h3' }, 'Mensajes de la campaña'),
      h('div', { class: 'caja' }, h('p', { class: 'ayuda' }, 'Escribí hasta 4 versiones y se van rotando (mandar siempre el mismo texto a mucha gente es lo que más llama la atención de WhatsApp). {nombre} se reemplaza por el nombre de cada persona.'), variantesUI,
        sCam.variantes.length < 4 ? btn('+ Otra versión', () => { sCam.variantes.push(''); dibujarCampana(); }, 'sec') : null,
        h('div', { class: 'dos' }, h('label', {}, 'Tope por día', h('input', { class: 'in', type: 'number', min: 1, max: 200, value: sCam.tope, oninput: (e) => { sCam.tope = e.target.value; } })), h('label', {}, 'Pausa (seg)', h('input', { class: 'in', type: 'number', min: 0, max: 600, value: sCam.pausa, oninput: (e) => { sCam.pausa = e.target.value; } }))),
        btn('Guardar', async () => { await GS.DB.guardarConfig({ variantes: sCam.variantes, tope: sCam.tope, pausa: sCam.pausa }); sCam.variantes = null; aviso('Campaña guardada.'); }),
        h('p', { class: 'ayuda' }, 'Recomendado: 30 por día como máximo, de lunes a viernes, y solo a gente que ya habló con vos.')));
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
    if (c.gs_envios && activa() === 'campana') dibujarCampana();
    if (c.vistaPanel && c.vistaPanel.newValue && Date.now() - c.vistaPanel.newValue.at < 10000) window.irA(c.vistaPanel.newValue.vista);
  });
  // Al abrirse: si venía pedida una pestaña (botón de la barra del chat), ir ahí; y dejar al día el globito de Hoy
  chrome.storage.local.get('vistaPanel').then((o) => { if (o.vistaPanel && Date.now() - o.vistaPanel.at < 10000) window.irA(o.vistaPanel.vista); });
  globito();
  setInterval(() => { globito(); if (activa() === 'hoy' && sHoy.movir === null) dibujarHoy(); }, 60000);
})();
