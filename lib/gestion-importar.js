// Gestión: lee la lista pegada para importar contactos. Aparte de acciones.js porque un archivo 'use server' solo puede exportar funciones async.
import { normalizarTelefono } from './telefono.js';

/** Una línea por contacto: "nombre, teléfono" (coma, punto y coma o tabulador) o solo el teléfono. */
export function leerLineas(texto) {
  const filas = []; let invalidos = 0;
  for (const linea of String(texto ?? '').split(/\r?\n/)) {
    const l = linea.trim();
    if (!l) continue;
    const partes = l.split(/[;\t,]/).map((p) => p.trim()).filter(Boolean);
    const tel = normalizarTelefono(partes.find((p) => /\d{6,}/.test(p.replace(/\D/g, '')) && /^[\d\s+()-]+$/.test(p)) ?? '');
    if (!tel) { invalidos++; continue; }
    const nombre = partes.find((p) => !/^[\d\s+()-]+$/.test(p)) ?? null;
    filas.push({ telefono: tel, nombre });
  }
  return { filas, invalidos };
}
