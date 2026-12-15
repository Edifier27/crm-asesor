// Datos que hacen falta para dar de alta al cliente en Salesforce (Darío, 17-nov-2026). Se piden cuando confirma, en el
// mismo mensaje que el resto del cierre, y el pedido a Salesforce los lleva completos. DNI frente y dorso de TODOS los que
// contratan (Darío, 15-dic-2026: con 2 personas se piden los dos; antes solo el del titular). Sin dependencias de servidor.
//  · Cliente que NO vino de Salesforce: hay que cargarlo como candidato B2C → foto del DNI (frente y dorso), mail y
//    domicilio con localidad. De la foto del DNI salen la fecha de nacimiento y el domicilio.
//  · Cliente que SÍ vino de Salesforce: esos datos ya están cargados allá. Solo se piden las fotos del DNI y el agente que
//    arma el alta los CHEQUEA contra la ficha de Salesforce (no los vuelve a cargar).

import { miembrosDesdeRelevamiento } from '../cotizador.js';

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const esDni = (d) => String(d?.tipo ?? '').startsWith('dni');
const esTitular = (d) => !d.persona || /titular/i.test(d.persona);

/**
 * @param {object} contacto  la ficha (email, salesforce_id, venta, relevamiento)
 * @param {Array}  docs      documentos_cliente del contacto: [{ tipo, persona, datos }]
 * @returns {{ vieneDeSalesforce, titular, faltan: string[], pedir: string[], chequear: string[] }}
 *   faltan = lo que frena el pase a "listo para cerrar"; pedir = lo que se le pide al cliente en el mensaje (incluye faltan)
 */
export function datosDelAlta(contacto, docs = []) {
  const rel = contacto?.relevamiento ?? {};
  const vieneDeSalesforce = Boolean(contacto?.salesforce_id);
  // Solo cuentan los documentos ya leídos y legibles; los que se están leyendo (llegaron hace segundos) no se vuelven a pedir
  const leyendo = docs.some((d) => d.estado === 'leyendo' || d.tipo === 'pendiente');
  const dnis = docs.filter((d) => (!d.estado || d.estado === 'leido') && esDni(d));
  const delTitular = dnis.filter(esTitular);
  // Solo lo del titular (o de un documento sin persona asignada): el DNI de un hijo o del cónyuge no es el del titular
  const leido = (campo) => delTitular.map((d) => d.datos?.[campo]).find(Boolean) ?? null;
  const tipos = new Set(delTitular.map((d) => d.tipo));
  const dniCompleto = tipos.has('dni_completo') || (tipos.has('dni_frente') && tipos.has('dni_dorso'));
  const dniNumero = digitos(contacto?.venta?.dni ?? leido('dni')) || null;

  // Los demás integrantes del grupo: cada persona distinta con su DNI completo (frente y dorso, o completo en una foto).
  // Se reconoce a cada uno por el número o el nombre que figura en la foto; sin eso, por el parentesco asignado.
  const integrantes = Math.max(1, miembrosDesdeRelevamiento(rel.integrantes).length);
  const porPersona = new Map();   // clave → { persona, tipos }
  const sinClave = [];
  for (const d of dnis.filter((x) => !esTitular(x))) {
    const clave = digitos(d.datos?.dni) || String(d.datos?.nombre_completo ?? '').toLowerCase().trim();
    if (!clave) { sinClave.push(d); continue; }
    const g = porPersona.get(clave) ?? { persona: d.persona, tipos: [] };
    g.tipos.push(d.tipo);
    porPersona.set(clave, g);
  }
  // Un dorso sin número ni nombre se suma a la persona (parentesco) que ya tiene el frente; si no hay, es una persona más
  for (const d of sinClave) {
    const g = [...porPersona.values()].find((x) => x.persona === d.persona && !(x.tipos.includes('dni_completo') || (x.tipos.includes('dni_frente') && x.tipos.includes('dni_dorso'))))
      ?? (porPersona.set(`sin-${porPersona.size}`, { persona: d.persona, tipos: [] }), porPersona.get(`sin-${porPersona.size - 1}`));
    g.tipos.push(d.tipo);
  }
  const otrosCompletos = [...porPersona.values()].filter(({ tipos: t }) => t.includes('dni_completo') || (t.includes('dni_frente') && t.includes('dni_dorso'))).length;
  const otrosQueFaltan = Math.max(0, integrantes - 1 - otrosCompletos);

  const titular = {
    nombre_completo: leido('nombre_completo'),
    dni: dniNumero,
    fecha_nacimiento: leido('fecha_nacimiento'),
    domicilio: leido('domicilio'),
    localidad: rel.localidad ?? null,
    provincia: rel.provincia ?? null,
    email: contacto?.email ?? null,
    telefono: contacto?.telefono ?? null
  };

  const faltan = [];
  const pedir = [];
  // La foto del DNI se pide siempre: de ahí salen el número, la fecha de nacimiento y el domicilio
  if (!dniCompleto && !dniNumero && !leyendo) { faltan.push('la foto del DNI del titular, frente y dorso'); pedir.push('la foto del DNI del titular, frente y dorso'); }
  else if (!dniCompleto && !leyendo) pedir.push('la foto del DNI del titular, frente y dorso (de la foto salen la fecha de nacimiento y el domicilio)');
  // Con 2 o más personas: el DNI de cada uno (no se le pide de nuevo el que ya mandó)
  if (otrosQueFaltan > 0 && !leyendo) {
    const quien = integrantes === 2 ? 'la otra persona' : `las otras ${integrantes - 1} personas`;
    faltan.push(`el DNI, frente y dorso, de ${quien} del grupo`);
    pedir.push(integrantes === 2
      ? 'la foto del DNI, frente y dorso, de la otra persona que contrata (además de la del titular)'
      : `la foto del DNI, frente y dorso, de cada una de las otras ${integrantes - 1} personas que contratan (además de la del titular)`);
  }
  if (!vieneDeSalesforce) {
    if (!titular.email) { faltan.push('el mail'); pedir.push('tu mail'); }
    if (!titular.domicilio && !titular.localidad) { faltan.push('el domicilio con la localidad'); pedir.push('tu domicilio con la localidad (si en el DNI figura el actual, alcanza con la foto)'); }
  }
  // Lo que Salesforce ya tiene: no se vuelve a pedir, se compara con lo que dijo el cliente y con el DNI
  const chequear = vieneDeSalesforce
    ? ['nombre y apellido', 'DNI', 'fecha de nacimiento', 'localidad y domicilio', 'mail y teléfono'].map((x) => `${x}: que coincida con la ficha de Salesforce`)
    : [];
  return { vieneDeSalesforce, titular, faltan, pedir, chequear };
}
