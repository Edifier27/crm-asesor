// Pastilla dentro del encabezado del chat de WhatsApp Web (Shadow DOM, flota sobre el encabezado, junto al nombre: no tapa
// mensajes, ni la lista de chats ni la caja de escribir). Muestra la etapa y el próximo aviso; al tocarla se abre una tarjeta
// con "¿Cómo terminó?", "Escribirle de nuevo" y una nota. Todo se guarda solo, en el navegador (comun.js).
(function () {
  if (window.__gsBarra) return;
  window.__gsBarra = true;
  const GS = globalThis.GS;
  const COLORES = { nuevo: '#9ca3af', en_conversacion: '#2563eb', cotizado: '#d97706', por_cerrar: '#7c3aed', ganado: '#16a34a', perdido: '#b91c1c' };

  const host = document.createElement('div');
  host.id = 'gs-barra';
  host.style.cssText = 'position:fixed;z-index:2147483000;top:0;left:0;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    :host{all:initial}
    *{box-sizing:border-box;font-family:Inter,"Segoe UI",system-ui,sans-serif}
    .grupo{display:flex;align-items:center;gap:8px;position:relative}
    button{font:inherit;cursor:pointer}
    .pill{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid #e3e6e8;border-radius:18px;height:34px;padding:0 12px;font-size:13px;font-weight:700;color:#111b21;box-shadow:0 1px 3px rgba(0,0,0,.1);white-space:nowrap}
    .pill.vacia{color:#667781;border-style:dashed}
    .dot{width:9px;height:9px;border-radius:50%;flex:none}
    .tarea{color:#D50032}.car{color:#667781;font-size:11px}
    .pesos{width:34px;height:34px;border-radius:50%;border:0;background:#D50032;color:#fff;font-weight:800;font-size:15px;box-shadow:0 1px 3px rgba(0,0,0,.25)}
    .pop{position:absolute;right:0;top:42px;width:330px;background:#fff;border:1px solid #e3e6e8;border-radius:14px;box-shadow:0 14px 40px rgba(0,0,0,.28);padding:14px;display:none}
    .pop.abierto{display:block}
    h4{font-size:11px;letter-spacing:.06em;color:#667781;font-weight:800;margin:14px 0 7px;text-transform:uppercase}h4:first-child{margin-top:0}
    .chips{display:flex;flex-wrap:wrap;gap:6px}
    .chip{border:1.5px solid #e3e6e8;border-radius:16px;padding:6px 11px;font-size:13px;font-weight:600;background:#fff;color:#111b21}
    .chip small{color:#667781;font-weight:500;margin-left:3px}.chip:hover{border-color:#cbd1d4}
    .chip.on{background:#fff0f3;border-color:#D50032;color:#b8002b}
    .prog{display:flex;align-items:center;justify-content:space-between;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:7px 10px;font-size:13px;margin-bottom:8px;color:#9a3412;font-weight:600}
    .prog button{border:0;background:none;color:#9a3412;font-size:15px;font-weight:800}
    .elegir{display:none;flex-direction:column;gap:6px;margin-top:8px}.elegir.abierto{display:flex}
    .fila{display:flex;gap:6px}.fila>*{flex:1}
    input,textarea{width:100%;font:inherit;font-size:13px;border:1.5px solid #e3e6e8;border-radius:10px;padding:7px 9px;background:#fafafa;color:#111b21}
    .ok{border:0;background:#D50032;color:#fff;border-radius:10px;padding:8px;font-weight:700;font-size:13px}
    .aviso{position:absolute;right:0;top:42px;background:#111b21;color:#fff;border-radius:10px;padding:6px 12px;font-size:12px;font-weight:600;white-space:nowrap;display:none}
    .aviso.visible{display:block}
  </style>
  <div class="grupo" id="grupo">
    <button class="pill" id="pill"></button>
    <button class="pesos" id="cotizar" title="Cotizar">$</button>
    <div class="pop" id="pop">
      <h4>¿Cómo terminó?</h4><div class="chips" id="resultados"></div>
      <h4>Escribirle de nuevo</h4><div id="proximo"></div>
      <div class="chips" id="rapidos"><button class="chip" data-q="manana">Mañana</button><button class="chip" data-q="tres">En 3 días</button><button class="chip" data-q="lunes">El lunes</button><button class="chip" data-q="elegir">Elegir…</button></div>
      <div class="elegir" id="elegir"><div class="fila"><input type="date" id="dia"><input type="time" id="hora"></div><textarea id="msg" rows="2" placeholder="Mensaje (opcional, con {nombre})"></textarea><button class="ok" id="ok">Programar</button></div>
      <h4>Nota</h4><textarea id="nota" rows="2" placeholder="Qué dijo, qué quiere…"></textarea>
      <div id="tel" style="display:none"><h4>Teléfono (para campañas)</h4><input id="telin" type="tel" placeholder="11 5555-1234"></div>
    </div>
    <div class="aviso" id="aviso"></div>
  </div>`;
  document.documentElement.appendChild(host);
  const $ = (id) => root.getElementById(id);

  let chat = { nombre: '', telefono: '' };
  let contacto = null;
  let pendiente = null; // el próximo aviso de este contacto
  let avisoT = null;
  const avisar = (t) => { const a = $('aviso'); a.textContent = t; a.classList.add('visible'); clearTimeout(avisoT); avisoT = setTimeout(() => a.classList.remove('visible'), 2800); };

  function nombreDelChat() { const t = document.querySelector('#main header span[dir="auto"]'); return t ? t.textContent.trim() : ''; }
  const hayChat = () => Boolean(document.querySelector('#main header') && nombreDelChat());
  // Teléfono del chat: del título (contactos no agendados) o de los identificadores de los mensajes (ver whatsapp.js)
  function telefonoDelChat() {
    const t = GS.telefonoDelTitulo(nombreDelChat());
    if (t) return t;
    const filas = document.querySelectorAll('#main [data-id]');
    for (let i = filas.length - 1; i >= 0 && i > filas.length - 60; i--) {
      const m = /(?:true|false)_(\d{8,15})@(?:c\.us|s\.whatsapp\.net)/.exec(filas[i].getAttribute('data-id') || '');
      if (m) return GS.normalizarTelefono(m[1]);
    }
    return '';
  }

  async function buscar() {
    const lista = await GS.DB.contactos();
    const nombreMin = chat.nombre.toLowerCase();
    return lista.find((c) => (chat.telefono && c.telefono === chat.telefono) || (nombreMin && String(c.nombre || '').toLowerCase() === nombreMin)) || null;
  }
  // Guarda el contacto si todavía no existe (con teléfono si se lo pudo leer; nunca lo pide)
  async function asegurar() {
    if (contacto) return contacto;
    const nombre = chat.nombre && !GS.telefonoDelTitulo(chat.nombre) ? chat.nombre : '';
    contacto = await GS.DB.guardarContacto({ nombre, telefono: chat.telefono || null });
    return contacto;
  }

  function dibujarPill() {
    const p = $('pill');
    if (!contacto) { p.className = 'pill vacia'; p.innerHTML = '＋ Guardar'; return; }
    const venc = pendiente && pendiente.cuando <= Date.now();
    p.className = 'pill';
    p.innerHTML = `<span class="dot" style="background:${COLORES[contacto.etapa] || '#9ca3af'}"></span>${GS.rotuloEtapa(contacto.etapa)}${pendiente ? `<span class="tarea">⏰ ${venc ? 'ahora' : GS.cuandoCorto(pendiente.cuando)}</span>` : ''}<span class="car">▾</span>`;
  }
  function dibujarTarjeta() {
    $('resultados').innerHTML = GS.RESULTADOS.map((r) => `<button class="chip ${contacto && contacto.resultado === r.id ? 'on' : ''}" data-r="${r.id}">${r.rotulo}${r.hint ? `<small>${r.hint}</small>` : ''}</button>`).join('');
    $('proximo').innerHTML = pendiente ? `<div class="prog"><span>⏰ ${GS.cuandoLindo(pendiente.cuando)}</span><button id="quitar" title="Quitar">✕</button></div>` : '';
    const n = $('nota'); if (root.activeElement !== n) n.value = contacto ? contacto.notas || '' : '';
    $('tel').style.display = contacto && !contacto.telefono ? 'block' : 'none';
  }
  async function refrescar() {
    if (!hayChat()) { host.style.display = 'none'; return; }
    host.style.display = 'block';
    chat = { nombre: nombreDelChat(), telefono: telefonoDelChat() };
    contacto = await buscar();
    // Si el contacto estaba guardado sin teléfono y ahora se lo lee, se completa solo
    if (contacto && !contacto.telefono && chat.telefono) contacto = await GS.DB.guardarContacto({ id: contacto.id, telefono: chat.telefono });
    pendiente = contacto ? (await GS.DB.agenda()).filter((a) => a.contactoId === contacto.id && a.estado === 'pendiente').sort((a, b) => a.cuando - b.cuando)[0] || null : null;
    dibujarPill(); dibujarTarjeta(); colocar();
  }
  // Sobre el encabezado, a la derecha del nombre y dejando libres los íconos de WhatsApp (buscar y menú)
  function colocar() {
    const h = document.querySelector('#main header');
    if (!h) return;
    const r = h.getBoundingClientRect();
    const g = $('grupo').getBoundingClientRect();
    host.style.top = `${Math.round(r.top + (r.height - 34) / 2)}px`;
    host.style.left = `${Math.max(r.left + 200, Math.round(r.right - 140 - g.width))}px`;
  }

  const abierta = () => $('pop').classList.contains('abierto');
  const cerrar = () => { $('pop').classList.remove('abierto'); $('elegir').classList.remove('abierto'); };

  $('pill').addEventListener('click', async () => {
    if (!contacto) { await asegurar(); await refrescar(); $('pop').classList.add('abierto'); avisar(contacto.telefono ? 'Contacto guardado.' : 'Guardado sin teléfono.'); return; }
    $('pop').classList.toggle('abierto');
  });
  $('cotizar').addEventListener('click', () => chrome.runtime.sendMessage({ tipo: 'abrir-panel', vista: 'cotizador' }).catch(() => {}));

  // ¿Cómo terminó? y accesos rápidos
  $('resultados').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    const c = await asegurar(); await GS.DB.aplicarResultado(c.id, b.dataset.r); await refrescar();
    const r = GS.RESULTADOS.find((x) => x.id === b.dataset.r);
    avisar(r.dias ? `Listo. Te aviso ${GS.cuandoCorto(GS.enDias(r.dias))}.` : 'Listo.');
  });
  async function programarRapido(cuando, mensaje) {
    const c = await asegurar();
    if (pendiente) await GS.DB.cambiarAgenda(pendiente.id, { cuando, avisado: false, ...(mensaje ? { mensaje } : {}) });
    else await GS.DB.programar({ contactoId: c.id, cuando, mensaje });
    await refrescar(); avisar(`Te aviso ${GS.cuandoLindo(cuando)}.`);
  }
  $('rapidos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    if (b.dataset.q === 'manana') programarRapido(GS.enDias(1));
    else if (b.dataset.q === 'tres') programarRapido(GS.enDias(3));
    else if (b.dataset.q === 'lunes') programarRapido(GS.proximoLunes());
    else { $('elegir').classList.toggle('abierto'); $('dia').value = GS.sumarDias(GS.diaAR(), 1); $('hora').value = '10:00'; }
  });
  $('ok').addEventListener('click', () => {
    const cuando = GS.instanteAR($('dia').value, $('hora').value || '10:00');
    if (!(cuando > Date.now())) return avisar('Elegí un día y hora que no hayan pasado.');
    programarRapido(cuando, $('msg').value.trim() || null); $('msg').value = ''; $('elegir').classList.remove('abierto');
  });
  $('proximo').addEventListener('click', async (e) => { if (e.target.closest('#quitar') && pendiente) { await GS.DB.quitarAgenda(pendiente.id); await refrescar(); } });

  // Nota: se guarda sola
  let notaT = null;
  $('nota').addEventListener('input', () => { clearTimeout(notaT); notaT = setTimeout(async () => { const c = await asegurar(); await GS.DB.guardarContacto({ id: c.id, notas: $('nota').value }); dibujarPill(); }, 600); });
  $('telin').addEventListener('change', async () => {
    const t = GS.normalizarTelefono($('telin').value);
    if (!t) return avisar('Ese teléfono no parece válido.');
    const c = await asegurar(); await GS.DB.guardarContacto({ id: c.id, telefono: t }); $('telin').value = ''; await refrescar(); avisar('Teléfono guardado.');
  });

  // Se cierra al tocar afuera o con Esc
  document.addEventListener('mousedown', (e) => { if (abierta() && !e.composedPath().includes(host)) cerrar(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && abierta()) cerrar(); }, true);

  chrome.storage.onChanged.addListener((c) => { if (c.gs_contactos || c.gs_agenda) refrescar(); });
  let ultimo = hayChat() ? nombreDelChat() : ''; // el nombre del chat ya mostrado: al cambiar de chat se cierra la tarjeta
  setInterval(() => { if (!hayChat()) { host.style.display = 'none'; ultimo = ''; return; } colocar(); if (nombreDelChat() !== ultimo) { const cambio = ultimo !== ''; ultimo = nombreDelChat(); if (cambio) cerrar(); refrescar(); } }, 800);
  refrescar();
})();
