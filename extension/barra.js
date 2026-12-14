// Barra de botones dentro del chat de WhatsApp Web (Shadow DOM, flota arriba de la caja de mensaje: no depende de cómo
// arma WhatsApp su página, así que es difícil que se rompa). Guarda el contacto, cambia su etapa, marca si contestó y
// programa un aviso. Los datos quedan en el navegador (comun.js).
(function () {
  if (window.__gsBarra) return;
  window.__gsBarra = true;
  const GS = globalThis.GS;
  const host = document.createElement('div');
  host.id = 'gs-barra';
  host.style.cssText = 'position:fixed;z-index:2147483000;left:0;bottom:90px;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    :host{all:initial}
    *{box-sizing:border-box;font-family:Segoe UI,system-ui,sans-serif}
    .barra{display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:6px 8px;box-shadow:0 4px 18px rgba(0,0,0,.18);font-size:12px;max-width:640px}
    .tit{font-weight:800;color:#D50032;margin:0 4px 0 2px}
    button,select{font:inherit;font-size:12px;font-weight:700;border:1px solid #f1c9d2;background:#fff5f7;color:#b8002b;border-radius:14px;padding:4px 10px;cursor:pointer}
    button.fuerte{background:#D50032;color:#fff;border-color:#D50032}
    button.ok{background:#ecfdf5;color:#065f46;border-color:#a7f3d0}
    .min{border:0;background:none;color:#6b7280;padding:0 4px;font-size:16px}
    .pop{margin-top:6px;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:10px;box-shadow:0 4px 18px rgba(0,0,0,.18);width:300px;display:none;flex-direction:column;gap:6px}
    .pop.abierto{display:flex}
    .pop label{font-size:11px;font-weight:700;color:#6b7280;text-transform:uppercase}
    .pop input,.pop textarea{width:100%;font:inherit;font-size:13px;border:1.5px solid #e5e7eb;border-radius:8px;padding:6px 8px}
    .fila{display:flex;gap:6px}.fila>*{flex:1}
    .aviso{margin-top:6px;background:#111827;color:#fff;border-radius:10px;padding:6px 10px;font-size:12px;display:none}
    .aviso.visible{display:block}
    .pill{background:#D50032;color:#fff;border:0;border-radius:14px;padding:5px 10px;font-weight:800;box-shadow:0 2px 8px rgba(0,0,0,.25)}
  </style>
  <div id="pill" style="display:none"><button class="pill" id="abrir">Asesor ▸</button></div>
  <div id="cuerpo">
    <div class="barra">
      <span class="tit">Asesor</span>
      <button id="guardar">💾 Guardar</button>
      <select id="etapa" title="Etapa"></select>
      <select id="contesto" title="¿Contestó?"><option value="">¿Contestó?</option><option value="si">✔ Contestó</option><option value="no">✖ No contestó</option></select>
      <button id="programar">⏰ Programar</button>
      <button id="cotizar">💲 Cotizar</button>
      <button id="campania" class="fuerte">📣 Campaña</button>
      <button class="min" id="minimizar" title="Achicar">–</button>
    </div>
    <div class="pop" id="pop">
      <label>Día y hora</label>
      <div class="fila"><input type="date" id="dia"><input type="time" id="hora"></div>
      <label>Mensaje (opcional, con {nombre})</label>
      <textarea id="msg" rows="3" placeholder="Hola {nombre}, ¿pudiste ver el plan?"></textarea>
      <div class="fila"><button class="fuerte" id="ok">Programar</button><button id="manana">Mañana 10:00</button><button id="cerrar">Cerrar</button></div>
    </div>
    <div class="aviso" id="aviso"></div>
  </div>`;
  document.documentElement.appendChild(host);
  const $ = (id) => root.getElementById(id);
  $('etapa').innerHTML = GS.ETAPAS.map(([v, r]) => `<option value="${v}">${r}</option>`).join('');

  let chat = { nombre: '', telefono: '' };
  let contacto = null;
  let minimizada = false;
  let avisoT = null;
  const avisar = (t) => { const a = $('aviso'); a.textContent = t; a.classList.add('visible'); clearTimeout(avisoT); avisoT = setTimeout(() => a.classList.remove('visible'), 3500); };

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
  function nombreDelChat() { const t = document.querySelector('#main header span[dir="auto"]'); return t ? t.textContent.trim() : ''; }
  const hayChat = () => Boolean(document.querySelector('#main header') && nombreDelChat());

  async function buscar() {
    const lista = await GS.DB.contactos();
    const nombreMin = chat.nombre.toLowerCase();
    return lista.find((c) => (chat.telefono && c.telefono === chat.telefono) || (nombreMin && String(c.nombre || '').toLowerCase() === nombreMin)) || null;
  }
  async function refrescar() {
    if (!hayChat()) { host.style.display = 'none'; return; }
    host.style.display = 'block';
    const nombre = nombreDelChat();
    chat = { nombre, telefono: telefonoDelChat() };
    contacto = await buscar();
    // Si el contacto estaba guardado sin teléfono y ahora se lo lee, se completa solo
    if (contacto && !contacto.telefono && chat.telefono) contacto = await GS.DB.guardarContacto({ id: contacto.id, telefono: chat.telefono });
    const g = $('guardar');
    g.textContent = contacto ? '✔ Guardado' : '💾 Guardar'; g.classList.toggle('ok', Boolean(contacto));
    $('etapa').value = contacto ? contacto.etapa : 'nuevo';
    $('contesto').value = !contacto || contacto.contesto === null ? '' : (contacto.contesto ? 'si' : 'no');
    $('cotizar').title = contacto && !contacto.telefono ? 'Falta el teléfono: tocá Guardar' : '';
  }
  function colocar() {
    const f = document.querySelector('#main footer');
    if (!f) return;
    const r = f.getBoundingClientRect();
    host.style.left = `${Math.max(8, r.left + 12)}px`;
    host.style.bottom = `${Math.max(8, window.innerHeight - r.top + 6)}px`;
  }

  // Asegura el contacto con el teléfono si se lo pudo leer. Nunca lo pide: sin teléfono se guarda igual (se puede cargar en
  // Contactos) y el chat se abre buscando su nombre; para las campañas sí hace falta el teléfono.
  async function asegurarContacto() {
    const tel = (contacto && contacto.telefono) || chat.telefono || null;
    const nombre = chat.nombre && !GS.telefonoDelTitulo(chat.nombre) ? chat.nombre : (contacto ? contacto.nombre : '');
    contacto = await GS.DB.guardarContacto({ id: contacto ? contacto.id : undefined, nombre, telefono: tel });
    return contacto;
  }

  $('guardar').addEventListener('click', async () => { const c = await asegurarContacto(); await refrescar(); avisar(c.telefono ? 'Contacto guardado.' : 'Guardado sin teléfono (para campañas cargalo en Contactos).'); });
  $('etapa').addEventListener('change', async () => { const c = await asegurarContacto(); await GS.DB.guardarContacto({ id: c.id, etapa: $('etapa').value }); await refrescar(); avisar(`Etapa: ${GS.rotuloEtapa($('etapa').value)}`); });
  $('contesto').addEventListener('change', async () => { const c = await asegurarContacto(); const v = $('contesto').value; await GS.DB.guardarContacto({ id: c.id, contesto: v === '' ? null : v === 'si' }); await refrescar(); });
  const abrirPanel = (vista) => chrome.runtime.sendMessage({ tipo: 'abrir-panel', vista }).catch(() => {});
  $('cotizar').addEventListener('click', () => abrirPanel('cotizador'));
  $('campania').addEventListener('click', () => abrirPanel('campana'));

  // Programar un aviso (a la hora suena y deja el chat listo con el mensaje)
  const pop = $('pop');
  $('programar').addEventListener('click', () => {
    pop.classList.toggle('abierto');
    if (pop.classList.contains('abierto')) { $('dia').value = GS.sumarDias(GS.diaAR(), 1); $('hora').value = '10:00'; }
  });
  $('cerrar').addEventListener('click', () => pop.classList.remove('abierto'));
  async function agendar(dia, hora) {
    const cuando = GS.instanteAR(dia, hora);
    if (!(cuando > Date.now())) return avisar('Elegí un día y hora que no hayan pasado.');
    const c = await asegurarContacto();
    await GS.DB.programar({ contactoId: c.id, cuando, mensaje: $('msg').value });
    $('msg').value = ''; pop.classList.remove('abierto'); await refrescar();
    avisar(`Programado: ${GS.cuandoLindo(cuando)}`);
  }
  $('ok').addEventListener('click', () => agendar($('dia').value, $('hora').value));
  $('manana').addEventListener('click', () => agendar(GS.sumarDias(GS.diaAR(), 1), '10:00'));

  $('minimizar').addEventListener('click', () => { minimizada = true; $('cuerpo').style.display = 'none'; $('pill').style.display = 'block'; chrome.storage.local.set({ gs_barra_min: true }); });
  $('abrir').addEventListener('click', () => { minimizada = false; $('cuerpo').style.display = 'block'; $('pill').style.display = 'none'; chrome.storage.local.set({ gs_barra_min: false }); });

  chrome.storage.local.get('gs_barra_min').then((o) => { if (o.gs_barra_min) $('minimizar').click(); });
  chrome.storage.onChanged.addListener((c) => { if (c.gs_contactos) refrescar(); });
  let ultimo = '';
  setInterval(() => { colocar(); const n = hayChat() ? nombreDelChat() : ''; if (n !== ultimo) { ultimo = n; refrescar(); } }, 1000);
  refrescar();
})();
