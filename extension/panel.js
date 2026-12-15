// Panel lateral: el cotizador (cotizadorsmg.com.ar en un recuadro) y los mensajes programados.

// Para probar con el cotizador local: 'http://localhost:5599/'
const COTIZADOR_URL = 'https://cotizadorsmg.com.ar/';
const COTIZADOR_ORIGEN = new URL(COTIZADOR_URL).origin;

const $ = (sel) => document.querySelector(sel);
const GS = globalThis.GS;

// ── Pestañas ──
function irA(vista) {
  if (vista === 'programados') telefonoDelChatAbierto();
  document.querySelectorAll('.pestana').forEach((x) => x.classList.toggle('activa', x.dataset.vista === vista));
  document.querySelectorAll('.vista').forEach((v) => { v.hidden = v.id !== `vista-${vista}`; });
  if (window.dibujarVista) window.dibujarVista(vista);
}
document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => irA(b.dataset.vista)));
$('#volver-hoy').addEventListener('click', () => irA('hoy'));

let avisoTimer = null;
function avisar(texto, error = false) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.toggle('error', error);
  a.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { a.hidden = true; }, error ? 6000 : 3000);
}

// ── Cotizador ──
$('#cotizador').src = COTIZADOR_URL;

async function pestanaWhatsApp() {
  const [activa] = await chrome.tabs.query({ active: true, currentWindow: true, url: 'https://web.whatsapp.com/*' });
  if (activa) return activa;
  const [cualquiera] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  return cualquiera || null;
}

function blobADataUrl(blob) {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = mal;
    r.readAsDataURL(blob);
  });
}

// Lo que se copia en el cotizador llega acá y se pega en el chat abierto (sin enviarlo).
window.addEventListener('message', async (e) => {
  if (e.origin !== COTIZADOR_ORIGEN || !e.data || e.data.origen !== 'cotizador-smg') return;
  const tab = await pestanaWhatsApp();
  if (!tab) { avisar('Abrí WhatsApp Web para pasar la cotización al chat (igual quedó copiada).', true); return; }
  const pedido = { tipo: 'pegar' };
  if (e.data.tipo === 'texto') pedido.texto = e.data.texto;
  else if (e.data.tipo === 'imagen' && e.data.blob) pedido.imagen = await blobADataUrl(e.data.blob);
  else return;
  try {
    const r = await chrome.tabs.sendMessage(tab.id, pedido);
    if (r && r.ok) avisar(r.chat ? `Listo en el chat de ${r.chat}: revisalo y tocá Enviar.` : 'Listo en el chat: revisalo y tocá Enviar.');
    else avisar((r && r.error) || 'No se pudo pasar al chat (quedó copiado: pegalo con Ctrl+V).', true);
  } catch {
    avisar('Recargá WhatsApp Web (F5) para conectar el panel. Quedó copiado: pegalo con Ctrl+V.', true);
  }
});

// ── Programados ──
const normalizarTelefono = (v) => GS.normalizarTelefono(v);

$('#telefono').addEventListener('input', () => {
  const n = normalizarTelefono($('#telefono').value);
  $('#telefono-ayuda').textContent = $('#telefono').value ? (n ? `Se manda a +${n}` : 'Número incompleto') : '';
});

// El teléfono se completa solo: con el chat que tenés abierto en WhatsApp Web, o eligiendo un contacto guardado
function ponerTelefono(valor, ayuda) {
  $('#telefono').value = valor;
  $('#telefono').dispatchEvent(new Event('input'));
  if (ayuda) $('#telefono-ayuda').textContent = `${ayuda} · se manda a +${normalizarTelefono(valor)}`;
}
async function llenarContactos() {
  const lista = (await GS.DB.contactos()).filter((c) => c.telefono).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  const sel = $('#elegir-contacto');
  sel.textContent = '';
  sel.append(new Option('— o escribí el teléfono abajo —', ''));
  for (const c of lista) sel.append(new Option(c.nombre || `+${c.telefono}`, c.telefono));
}
$('#elegir-contacto').addEventListener('change', (e) => { if (e.target.value) ponerTelefono(e.target.value, 'Contacto elegido'); });
async function telefonoDelChatAbierto() {
  try {
    const tab = await pestanaWhatsApp();
    if (!tab || $('#telefono').value) return;
    const r = await chrome.tabs.sendMessage(tab.id, { tipo: 'chat-actual' });
    if (r && r.telefono) ponerTelefono(r.telefono, `Chat abierto: ${r.nombre}`);
  } catch { /* WhatsApp Web sin recargar: se escribe a mano */ }
}
llenarContactos();
chrome.storage.onChanged.addListener((c) => { if (c.gs_contactos) llenarContactos(); });

function valorLocal(fecha) {
  const p = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}T${p(fecha.getHours())}:${p(fecha.getMinutes())}`;
}
$('#cuando').value = valorLocal(new Date(Date.now() + 60 * 60 * 1000));

$('#form-programar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const telefono = normalizarTelefono($('#telefono').value);
  const texto = $('#texto').value.trim();
  const cuando = new Date($('#cuando').value).getTime();
  if (!telefono) { avisar('Revisá el teléfono.', true); return; }
  if (!texto) { avisar('Escribí el mensaje.', true); return; }
  if (!(cuando > Date.now())) { avisar('Elegí un día y hora que no hayan pasado.', true); return; }
  const r = await chrome.runtime.sendMessage({ tipo: 'programar', programado: { telefono, texto, cuando } });
  if (r && r.ok) {
    avisar('Programado.');
    $('#texto').value = '';
  } else avisar('No se pudo programar.', true);
});

const ESTADOS = { pendiente: 'Programado', enviando: 'Enviando…', enviado: 'Enviado', error: 'No salió', vencido: 'Vencido' };

function fechaLinda(ms) {
  return new Date(ms).toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function dibujarProgramados() {
  const { programados = [] } = await chrome.storage.local.get('programados');
  const lista = $('#lista-programados');
  lista.textContent = '';
  const pendientes = programados.filter((p) => p.estado === 'pendiente' || p.estado === 'enviando').length;
  $('#cuenta-programados').textContent = pendientes;
  $('#cuenta-programados').hidden = !pendientes;
  if (!programados.length) {
    lista.innerHTML = '<p class="vacio">No hay mensajes programados.</p>';
    return;
  }
  const orden = [...programados].sort((a, b) => {
    const abiertoA = a.estado === 'pendiente' || a.estado === 'enviando';
    const abiertoB = b.estado === 'pendiente' || b.estado === 'enviando';
    if (abiertoA !== abiertoB) return abiertoA ? -1 : 1;
    return abiertoA ? a.cuando - b.cuando : b.cuando - a.cuando;
  });
  for (const p of orden) {
    const div = document.createElement('div');
    div.className = 'programado';
    const cabeza = document.createElement('div');
    cabeza.className = 'cabeza';
    const quien = document.createElement('span');
    quien.textContent = `+${p.telefono} · ${fechaLinda(p.enviadoAt || p.cuando)}`;
    const estado = document.createElement('span');
    estado.className = `estado ${p.estado === 'enviando' ? 'pendiente' : p.estado}`;
    estado.textContent = ESTADOS[p.estado] || p.estado;
    if (p.error) estado.title = p.error;
    cabeza.append(quien, estado);
    const texto = document.createElement('div');
    texto.className = 'texto';
    texto.textContent = p.texto;
    const acciones = document.createElement('div');
    acciones.className = 'acciones';
    const boton = (etiqueta, accion) => {
      const b = document.createElement('button');
      b.textContent = etiqueta;
      b.addEventListener('click', async () => { await chrome.runtime.sendMessage({ tipo: accion, id: p.id }); });
      acciones.append(b);
    };
    if (p.estado === 'pendiente') { boton('Enviar ahora', 'enviar-ahora'); boton('Cancelar', 'borrar'); }
    if (p.estado === 'error' || p.estado === 'vencido') { boton('Enviar ahora', 'enviar-ahora'); boton('Borrar', 'borrar'); }
    if (p.estado === 'enviado') boton('Borrar', 'borrar');
    div.append(cabeza, texto);
    if (p.error && p.estado !== 'enviado') {
      const err = document.createElement('div');
      err.className = 'ayuda';
      err.textContent = p.error;
      div.append(err);
    }
    div.append(acciones);
    lista.append(div);
  }
}

chrome.storage.onChanged.addListener((cambios) => { if (cambios.programados) dibujarProgramados(); });
dibujarProgramados();
