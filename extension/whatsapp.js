// Corre dentro de web.whatsapp.com: pega en el chat abierto lo que manda el cotizador y envía los programados.
// Los selectores dependen de cómo arma WhatsApp su página: si algo deja de andar, revisar CAJAS / BOTON_ENVIAR.

const CAJAS = [
  '#main footer div[contenteditable="true"]',
  'footer div[contenteditable="true"][role="textbox"]',
  'div[contenteditable="true"][data-tab="10"]',
];
const BOTON_ENVIAR = [
  '#main footer button[aria-label="Enviar"]',
  '#main footer button[aria-label="Send"]',
  '#main footer span[data-icon="send"]',
  '#main footer span[data-icon="wds-ic-send-filled"]',
];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function primero(selectores) {
  for (const s of selectores) {
    const el = document.querySelector(s);
    if (el) return el;
  }
  return null;
}

function cajaDelChat() { return primero(CAJAS); }

function nombreDelChat() {
  const t = document.querySelector('#main header span[dir="auto"]');
  return t ? t.textContent.trim() : '';
}

// Teléfono del chat abierto. WhatsApp Web muestra solo el nombre de los contactos agendados, pero cada mensaje trae su
// identificador (data-id="false_5491155551234@c.us_…"): de ahí se lee. Grupos y contactos con identificador oculto (@lid) no tienen número.
function telefonoDelChat() {
  const titulo = nombreDelChat();
  if (/^\+?[\d\s()-]{8,}$/.test(titulo)) return titulo.replace(/\D/g, '');
  const filas = document.querySelectorAll('#main [data-id]');
  for (let i = filas.length - 1; i >= 0 && i > filas.length - 60; i--) {
    const m = /(?:true|false)_(\d{8,15})@(?:c\.us|s\.whatsapp\.net)/.exec(filas[i].getAttribute('data-id') || '');
    if (m) return m[1];
  }
  return '';
}

function textoDe(caja) { return (caja.innerText || caja.textContent || '').replace(/\s+/g, ' ').trim(); }

async function archivoDe(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], 'cotizacion.png', { type: blob.type || 'image/png' });
}

async function pegar({ texto, imagen }) {
  const caja = cajaDelChat();
  if (!caja) return { ok: false, error: 'Abrí un chat en WhatsApp Web primero (quedó copiado: pegalo con Ctrl+V).' };
  caja.focus();
  const dt = new DataTransfer();
  if (texto) dt.setData('text/plain', texto);
  if (imagen) dt.items.add(await archivoDe(imagen));
  const antes = textoDe(caja);
  caja.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  if (texto) {
    await esperar(150);
    // Si WhatsApp no tomó el pegado, se escribe directo
    if (textoDe(caja) === antes) document.execCommand('insertText', false, texto);
  }
  return { ok: true, chat: nombreDelChat() };
}

chrome.runtime.onMessage.addListener((msg, remitente, responder) => {
  if (msg.tipo === 'chat-actual') { responder({ nombre: nombreDelChat(), telefono: telefonoDelChat() }); return false; }
  if (msg.tipo === 'abrir-por-nombre') {
    abrirPorNombre(msg).then(responder, (e) => responder({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg.tipo !== 'pegar') return false;
  pegar(msg).then(responder, (e) => responder({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// Abre el chat de un contacto SIN teléfono buscando su nombre en WhatsApp Web. Solo deja el texto escrito (nunca lo envía) y
// solo si el chat que se abrió se llama exactamente igual: con nombres repetidos, mejor no escribir en el chat equivocado.
async function abrirPorNombre({ nombre, texto }) {
  const buscador = document.querySelector('#side div[contenteditable="true"][data-tab="3"], div[contenteditable="true"][role="textbox"][data-tab="3"]');
  if (!buscador) return { ok: false, error: 'No encuentro el buscador de WhatsApp Web. Abrí el chat a mano.' };
  buscador.focus();
  document.execCommand('selectAll');
  document.execCommand('insertText', false, nombre);
  const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  let fila = null;
  for (let i = 0; i < 8 && !fila; i++) {
    await esperar(500);
    const resultados = [...document.querySelectorAll('#pane-side [role="listitem"], #pane-side [role="row"], #pane-side [role="gridcell"]')];
    fila = resultados.find((f) => [...f.querySelectorAll('span[title]')].some((t) => igual(t.getAttribute('title'), nombre)));
  }
  if (!fila) return { ok: false, error: `No encontré un chat llamado “${nombre}”. Abrilo a mano.` };
  fila.click();
  await esperar(900);
  if (!igual(nombreDelChat(), nombre)) return { ok: false, error: 'Se abrió otro chat: no escribí nada.' };
  if (texto) { const r = await pegar({ texto }); if (!r.ok) return r; }
  return { ok: true, chat: nombreDelChat() };
}

// ── Programados ──
function numeroInvalido() {
  return [...document.querySelectorAll('[role="dialog"]')].some((d) =>
    /no es v[aá]lido|is invalid|not on whatsapp|no est[aá] en whatsapp/i.test(d.textContent || ''));
}

// modo 'enviar': toca Enviar cuando el chat abre con el texto escrito. modo 'preparar': deja el texto escrito y listo (no toca Enviar).
async function enviarProgramado(p) {
  const comienzo = textoDe({ innerText: p.texto }).slice(0, 25);
  const limite = Date.now() + 75 * 1000;
  // Espera a que WhatsApp abra el chat con el texto escrito (la página tarda en cargar)
  while (Date.now() < limite) {
    if (numeroInvalido()) return { ok: false, error: `El número +${p.telefono} no tiene WhatsApp o no es válido.` };
    const caja = cajaDelChat();
    if (caja && textoDe(caja).includes(comienzo)) {
      if (p.modo === 'preparar') return { ok: true, preparado: true };
      const icono = primero(BOTON_ENVIAR);
      const boton = icono && (icono.closest('button') || icono.closest('[role="button"]') || icono);
      if (boton) {
        await esperar(600);
        boton.click();
        for (let i = 0; i < 20; i++) {
          await esperar(500);
          if (!textoDe(cajaDelChat() || { innerText: '' }).includes(comienzo)) return { ok: true };
        }
        return { ok: false, error: 'Se tocó Enviar pero el mensaje siguió en el cuadro.' };
      }
    }
    await esperar(1000);
  }
  return { ok: false, error: 'WhatsApp Web no abrió el chat a tiempo (¿está conectado?).' };
}

(async () => {
  let r;
  try { r = await chrome.runtime.sendMessage({ tipo: 'que-envio' }); } catch { return; }
  if (!r || !r.programado) return;
  const resultado = await enviarProgramado(r.programado);
  chrome.runtime.sendMessage({ tipo: 'resultado', id: r.programado.id, ...resultado });
})();
