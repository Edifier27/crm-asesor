// Fondo de la extensión: abre el panel con el ícono, manda los mensajes (programados y de campaña) de a uno, y avisa de la agenda.
//
// Cómo sale un mensaje: la pestaña de WhatsApp Web va a web.whatsapp.com/send?phone=…&text=… (el chat abre con el texto
// escrito); whatsapp.js toca Enviar (modo "enviar") o lo deja escrito (modo "preparar") y avisa el resultado.
// Si WhatsApp no contesta en 2 min, queda "No salió".
importScripts('comun.js');
const GS = globalThis.GS;

const ATRASO_MAXIMO = 2 * 60 * 60 * 1000; // con Chrome cerrado a la hora: hasta 2 h tarde sale igual, después "Vencido"
const ESPERA_MAXIMA = 2 * 60 * 1000;

chrome.runtime.onInstalled.addListener(iniciar);
chrome.runtime.onStartup.addListener(iniciar);

function iniciar() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.alarms.create('revisar', { periodInMinutes: 1 });
  revisar();
  revisarAgenda();
}

async function leer() {
  const { programados = [], enCurso = null } = await chrome.storage.local.get(['programados', 'enCurso']);
  return { programados, enCurso };
}

async function cambiar(id, cambios) {
  const { programados } = await leer();
  const p = programados.find((x) => x.id === id);
  if (!p) return null;
  Object.assign(p, cambios);
  await chrome.storage.local.set({ programados });
  return p;
}

chrome.alarms.onAlarm.addListener((alarma) => {
  if (alarma.name === 'revisar' || alarma.name.startsWith('prog:')) { revisar(); revisarAgenda(); }
});

// ── Agenda: avisos a la hora y globito con lo vencido sobre el ícono ──
async function revisarAgenda() {
  const ahora = Date.now();
  const [agenda, contactos] = await Promise.all([GS.DB.agenda(), GS.DB.contactos()]);
  const vencidos = agenda.filter((a) => a.estado === 'pendiente' && a.cuando <= ahora);
  await chrome.action.setBadgeBackgroundColor({ color: '#D50032' });
  await chrome.action.setBadgeText({ text: vencidos.length ? String(vencidos.length) : '' });
  for (const a of vencidos.filter((x) => !x.avisado)) {
    const c = contactos.find((x) => x.id === a.contactoId);
    await GS.DB.cambiarAgenda(a.id, { avisado: true });
    chrome.notifications.create(`ag:${a.id}`, {
      type: 'basic', iconUrl: 'icono128.png', title: `Hora de escribirle a ${(c && (c.nombre || c.telefono)) || 'un contacto'}`,
      message: a.mensaje ? GS.aplicarPlantilla(a.mensaje, c) : 'Tocá para abrir su chat.', requireInteraction: true,
      buttons: [{ title: 'Abrir chat' }, { title: 'Hecho' }]
    });
  }
}

// Contacto sin teléfono: se busca su nombre en la pestaña de WhatsApp Web que ya está abierta (solo deja el texto escrito)
async function abrirPorNombre(nombre, texto) {
  const [tab] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (!tab) { await chrome.tabs.create({ url: 'https://web.whatsapp.com/', active: true }); return { ok: false, error: 'Abrí WhatsApp Web y volvé a tocar “Abrir chat”.' }; }
  await chrome.tabs.update(tab.id, { active: true });
  try { return await chrome.tabs.sendMessage(tab.id, { tipo: 'abrir-por-nombre', nombre, texto }); }
  catch { return { ok: false, error: 'Recargá WhatsApp Web (F5) para conectar la extensión.' }; }
}

async function abrirChatDeAgenda(id) {
  const [agenda, contactos] = await Promise.all([GS.DB.agenda(), GS.DB.contactos()]);
  const a = agenda.find((x) => x.id === id); if (!a) return;
  const c = contactos.find((x) => x.id === a.contactoId);
  if (!c) return;
  if (!c.telefono) return abrirPorNombre(c.nombre, a.mensaje ? GS.aplicarPlantilla(a.mensaje, c) : '');
  await iniciarTrabajo({ id: `ag-${a.id}`, tipo: 'directo', telefono: c.telefono, texto: a.mensaje ? GS.aplicarPlantilla(a.mensaje, c) : '', modo: 'preparar', origen: { tipo: 'agenda', id: a.id } });
}
chrome.notifications.onClicked.addListener((nid) => { if (nid.startsWith('ag:')) abrirChatDeAgenda(nid.slice(3)); chrome.notifications.clear(nid); });
chrome.notifications.onButtonClicked.addListener(async (nid, i) => {
  if (!nid.startsWith('ag:')) return;
  const id = nid.slice(3);
  if (i === 0) await abrirChatDeAgenda(id);
  else { await GS.DB.cambiarAgenda(id, { estado: 'hecho' }); await revisarAgenda(); }
  chrome.notifications.clear(nid);
});
chrome.storage.onChanged.addListener((c) => { if (c.gs_agenda) revisarAgenda(); });

// ── Envíos (programados y directos) ──
// Pone al día los vencidos y arranca el próximo envío.
async function revisar() {
  const ahora = Date.now();
  const { programados, enCurso } = await leer();
  let cambio = false;
  for (const p of programados) {
    if (p.estado === 'pendiente' && p.cuando < ahora - ATRASO_MAXIMO && !p.forzado) {
      p.estado = 'vencido';
      p.error = 'Chrome estaba cerrado a esa hora. Tocá "Enviar ahora" si todavía sirve.';
      cambio = true;
    }
  }
  if (enCurso && ahora - enCurso.desde > ESPERA_MAXIMA) {
    const p = programados.find((x) => x.id === enCurso.id);
    if (p && p.estado === 'enviando') {
      p.estado = 'error';
      p.error = 'WhatsApp Web no respondió (¿estaba abierto y conectado?).';
    }
    if (enCurso.tipo === 'directo') await chrome.storage.local.set({ ultimoResultado: { id: enCurso.id, ok: false, error: 'WhatsApp Web no respondió (¿estaba abierto y conectado?).', origen: enCurso.origen, at: Date.now() } });
    await chrome.storage.local.set({ programados, enCurso: null });
    return revisar();
  }
  if (cambio) await chrome.storage.local.set({ programados });
  if (enCurso) return;

  const proximo = programados
    .filter((p) => p.estado === 'pendiente' && p.cuando <= ahora)
    .sort((a, b) => a.cuando - b.cuando)[0];
  if (proximo) await enviar(proximo);
}

// trabajo = { id, tipo: 'programado' | 'directo', telefono, texto, modo: 'enviar' | 'preparar', origen }
async function iniciarTrabajo(trabajo) {
  await chrome.storage.local.set({ enCurso: { ...trabajo, desde: Date.now() } });
  const url = GS.linkWhatsApp(trabajo.telefono, trabajo.texto);
  const [tab] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (tab) { await chrome.tabs.update(tab.id, { url, active: true }); if (tab.windowId) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {}); }
  else await chrome.tabs.create({ url, active: true });
}

async function enviar(p) {
  await cambiar(p.id, { estado: 'enviando', error: '' });
  await iniciarTrabajo({ id: p.id, tipo: 'programado', telefono: p.telefono, texto: p.texto, modo: 'enviar' });
}

chrome.runtime.onMessage.addListener((msg, remitente, responder) => {
  manejar(msg, remitente).then(responder, (e) => responder({ ok: false, error: String(e && e.message || e) }));
  return true;
});

async function manejar(msg, remitente) {
  if (msg.tipo === 'programar') {
    const { programados } = await leer();
    const id = crypto.randomUUID();
    programados.push({ id, ...msg.programado, estado: 'pendiente', creado: Date.now() });
    await chrome.storage.local.set({ programados });
    chrome.alarms.create(`prog:${id}`, { when: msg.programado.cuando });
    return { ok: true, id };
  }
  if (msg.tipo === 'enviar-ahora') {
    await cambiar(msg.id, { estado: 'pendiente', cuando: Date.now(), forzado: true, error: '' });
    await revisar();
    return { ok: true };
  }
  if (msg.tipo === 'borrar') {
    const { programados } = await leer();
    await chrome.storage.local.set({ programados: programados.filter((x) => x.id !== msg.id) });
    chrome.alarms.clear(`prog:${msg.id}`);
    return { ok: true };
  }
  // Un mensaje directo (campaña o agenda): "enviar" toca Enviar; "preparar" lo deja escrito
  if (msg.tipo === 'directo') {
    const { enCurso } = await leer();
    if (enCurso && Date.now() - enCurso.desde < ESPERA_MAXIMA) return { ok: false, error: 'Todavía hay un mensaje saliendo: esperá un momento.' };
    const t = msg.trabajo;
    if (!t || !t.telefono) return { ok: false, error: 'Falta el teléfono.' };
    if (t.origen && t.origen.tipo === 'campania' && t.modo === 'enviar') {
      const cupo = GS.cupoDelDia(await GS.DB.envios(), (await GS.DB.config()).tope);
      if (cupo.quedan <= 0) return { ok: false, error: `Ya hiciste los ${cupo.tope} de hoy. Mañana seguís.` };
    }
    await chrome.storage.local.remove('ultimoResultado');
    const id = `d-${Date.now()}`;
    await iniciarTrabajo({ id, tipo: 'directo', telefono: t.telefono, texto: t.texto || '', modo: t.modo === 'enviar' ? 'enviar' : 'preparar', origen: t.origen || null });
    return { ok: true, id };
  }
  if (msg.tipo === 'abrir-por-nombre') return abrirPorNombre(msg.nombre, msg.texto || '');
  // whatsapp.js pregunta al cargar si tiene que mandar algo
  if (msg.tipo === 'que-envio') {
    const { programados, enCurso } = await leer();
    if (!enCurso) return { programado: null };
    if (enCurso.tipo === 'programado') {
      const p = programados.find((x) => x.id === enCurso.id && x.estado === 'enviando');
      return { programado: p ? { id: p.id, telefono: p.telefono, texto: p.texto, modo: 'enviar' } : null };
    }
    return { programado: { id: enCurso.id, telefono: enCurso.telefono, texto: enCurso.texto, modo: enCurso.modo } };
  }
  if (msg.tipo === 'resultado') {
    const { enCurso } = await leer();
    if (enCurso && enCurso.tipo === 'directo' && enCurso.id === msg.id) {
      const o = enCurso.origen || {};
      if (msg.ok && enCurso.modo === 'enviar') {
        if (o.tipo === 'campania') await GS.DB.registrarEnvio({ contactoId: o.contactoId, grupo: o.grupo, variante: o.variante });
        if (o.tipo === 'agenda') {
          const a = (await GS.DB.agenda()).find((x) => x.id === o.id);
          await GS.DB.cambiarAgenda(o.id, { estado: 'hecho' });
          if (a) await GS.DB.guardarContacto({ id: a.contactoId, ultimoContacto: Date.now() });
        }
      }
      await chrome.storage.local.set({ ultimoResultado: { id: msg.id, ok: Boolean(msg.ok), error: msg.error || '', preparado: Boolean(msg.preparado), origen: o, at: Date.now() } });
    } else {
      await cambiar(msg.id, msg.ok
        ? { estado: 'enviado', enviadoAt: Date.now(), error: '' }
        : { estado: 'error', error: msg.error || 'No se pudo enviar.' });
    }
    await chrome.storage.local.set({ enCurso: null });
    await revisar();
    return { ok: true };
  }
  // El botón "Cotizar" / "Campaña" de la barra del chat abre el panel en esa pestaña
  if (msg.tipo === 'abrir-panel') {
    await chrome.storage.local.set({ vistaPanel: { vista: msg.vista, at: Date.now() } });
    if (remitente && remitente.tab && remitente.tab.id) await chrome.sidePanel.open({ tabId: remitente.tab.id }).catch(() => {});
    return { ok: true };
  }
  return { ok: false };
}
