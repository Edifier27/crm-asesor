// Decoración navideña (Darío, 1-dic-2026): del 1 de diciembre al 6 de enero, hora de Argentina. Se apaga sola después
// y cada persona puede apagarla antes desde Perfil (se guarda en su dispositivo, como el modo oscuro). Es solo visual.
export const CLAVE_NAVIDAD = 'crm-navidad';
export const EVENTO_NAVIDAD = 'crm-navidad-cambio';

/** ¿Estamos entre el 1 de diciembre y el 6 de enero (hora de Argentina)? */
export function enFiestas(fecha = new Date()) {
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(fecha); // AAAA-MM-DD
  const mesDia = dia.slice(5);
  return mesDia >= '12-01' || mesDia <= '01-06';
}

/** 'fuera' (no es época), 'no' (la apagó esa persona) o 'si' (se ve). */
export function estadoNavidad(fecha = new Date()) {
  if (!enFiestas(fecha)) return 'fuera';
  try { return localStorage.getItem(CLAVE_NAVIDAD) === 'no' ? 'no' : 'si'; } catch { return 'si'; }
}

export function guardarNavidad(prendida) {
  try { localStorage.setItem(CLAVE_NAVIDAD, prendida ? 'si' : 'no'); } catch { /* sin almacenamiento: vale hasta recargar */ }
  window.dispatchEvent(new Event(EVENTO_NAVIDAD));
}
