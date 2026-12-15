// Lógica compartida de la extensión (panel, fondo y WhatsApp Web la cargan igual): fechas en hora de Argentina, mensajes con
// el nombre, grupos de campaña, cupo diario y los datos guardados en el navegador (chrome.storage.local).
// Todo es local: no se manda nada a ningún servidor. Para no perder los datos: Contactos → Exportar respaldo.
(function (root) {
  const OFFSET_AR_MS = -3 * 3_600_000; // Argentina: UTC-3 todo el año
  const MS_DIA = 86_400_000;
  const dos = (n) => String(n).padStart(2, '0');
  const pared = (d) => new Date(new Date(d).getTime() + OFFSET_AR_MS);

  const diaAR = (d = Date.now()) => { const p = pared(d); return `${p.getUTCFullYear()}-${dos(p.getUTCMonth() + 1)}-${dos(p.getUTCDate())}`; };
  const instanteAR = (ymd, hhmm = '09:00') => new Date(new Date(`${ymd}T${hhmm}:00Z`).getTime() - OFFSET_AR_MS).getTime();
  const horaAR = (d) => { const p = pared(d); return `${dos(p.getUTCHours())}:${dos(p.getUTCMinutes())}`; };
  const sumarDias = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const diaSemanaAR = (d = Date.now()) => pared(d).getUTCDay(); // 0 = domingo
  const horaEnteraAR = (d = Date.now()) => pared(d).getUTCHours();

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIAS_SEMANA = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

  function cuandoLindo(d, ahora = Date.now()) {
    const dia = diaAR(d); const hoy = diaAR(ahora); const hora = horaAR(d);
    if (dia === hoy) return `hoy ${hora}`;
    if (dia === sumarDias(hoy, 1)) return `mañana ${hora}`;
    const p = pared(d);
    return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][p.getUTCDay()]} ${p.getUTCDate()} ${MESES[p.getUTCMonth()].slice(0, 3)} ${hora}`;
  }

  /** Semanas del mes (lunes primero) con "YYYY-MM-DD" o null. mes0: 0 = enero. */
  function semanasDelMes(anio, mes0) {
    const huecos = (new Date(Date.UTC(anio, mes0, 1, 12)).getUTCDay() + 6) % 7;
    const total = new Date(Date.UTC(anio, mes0 + 1, 0, 12)).getUTCDate();
    const celdas = [...Array(huecos).fill(null), ...Array.from({ length: total }, (_, i) => `${anio}-${dos(mes0 + 1)}-${dos(i + 1)}`)];
    while (celdas.length % 7) celdas.push(null);
    return Array.from({ length: celdas.length / 7 }, (_, i) => celdas.slice(i * 7, i * 7 + 7));
  }

  /** El instante de dentro de `n` días a esa hora (Argentina). */
  const enDias = (n, hhmm = '10:00') => instanteAR(sumarDias(diaAR(), n), hhmm);
  /** El próximo lunes a esa hora (si hoy es lunes, el de la semana que viene). */
  const proximoLunes = (hhmm = '10:00') => { const d = diaSemanaAR(); return enDias(d === 1 ? 7 : (8 - d) % 7, hhmm); };
  /** "hoy 17:30", "mañana", "lun 21": lo justo para una pastilla. */
  function cuandoCorto(d, ahora = Date.now()) {
    const dia = diaAR(d); const hoy = diaAR(ahora);
    if (dia === hoy) return `hoy ${horaAR(d)}`;
    if (dia === sumarDias(hoy, 1)) return 'mañana';
    const p = pared(d);
    return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][p.getUTCDay()]} ${p.getUTCDate()}`;
  }

  // ---------- Teléfonos ----------
  function normalizarTelefono(valor) {
    let d = String(valor || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('549') && d.length === 13) return d;
    if (d.startsWith('54') && d.length === 12) return '549' + d.slice(2);
    if (d.startsWith('0')) d = d.slice(1);
    // 11 15 5555-1234 → 11 5555-1234 (saca el 15 después de la característica)
    if (d.length === 12) {
      for (const largo of [2, 3, 4]) { if (d.slice(largo, largo + 2) === '15') { d = d.slice(0, largo) + d.slice(largo + 2); break; } }
    }
    if (d.length === 10) return '549' + d;
    return d.length >= 11 ? d : '';
  }
  /** ¿El nombre del chat es en realidad un número ("+54 9 11 2233-4455")? Si es así, devuelve el teléfono normalizado. */
  const telefonoDelTitulo = (t) => (/^\+?[\d\s()-]{8,}$/.test(String(t || '').trim()) ? normalizarTelefono(t) : '');

  // ---------- Mensajes ----------
  function primerNombre(nombre) {
    const p = String(nombre ?? '').trim().split(/\s+/)[0] ?? '';
    if (!p || /^\d/.test(p) || /^\+/.test(p)) return '';
    return p.charAt(0).toLocaleUpperCase('es-AR') + p.slice(1).toLocaleLowerCase('es-AR');
  }
  /** Pone el nombre donde dice {nombre}; sin nombre el saludo queda limpio ("Hola {nombre}, ¿…" → "Hola, ¿…"). */
  function aplicarPlantilla(texto, contacto) {
    const n = primerNombre(contacto && contacto.nombre);
    return String(texto ?? '')
      .replace(/(\s?)\{nombre\}/gi, (_, sp) => (n ? `${sp}${n}` : ''))
      .replace(/\s+([,.;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  }
  const linkWhatsApp = (telefono, texto = '') => `https://web.whatsapp.com/send?phone=${String(telefono).replace(/\D/g, '')}${texto ? `&text=${encodeURIComponent(texto)}` : ''}`;

  // Cómo terminó la charla: un toque cambia la etapa y deja programado el próximo aviso (a las 10:00)
  const RESULTADOS = [
    { id: 'lo_piensa', rotulo: 'Lo piensa', hint: '+2 días', etapa: 'cotizado', contesto: true, dias: 2 },
    { id: 'pidio_precio', rotulo: 'Pidió precio', hint: '+1 día', etapa: 'en_conversacion', contesto: true, dias: 1 },
    { id: 'no_contesto', rotulo: 'No contestó', hint: '+3 días', contesto: false, dias: 3 },
    { id: 'no_le_interesa', rotulo: 'No le interesa', etapa: 'perdido', contesto: true, noEscribir: true },
    { id: 'compro', rotulo: 'Compró ✔', etapa: 'ganado', contesto: true }
  ];

  // ---------- Etapas, grupos y campaña ----------
  const ETAPAS = [['nuevo', 'Nuevo'], ['en_conversacion', 'En conversación'], ['cotizado', 'Cotizado'], ['por_cerrar', 'Por cerrar'], ['ganado', 'Ganado'], ['perdido', 'Perdido']];
  const rotuloEtapa = (id) => (ETAPAS.find((e) => e[0] === id) || [])[1] || id;
  const CERRADAS = ['ganado', 'perdido'];
  const GRUPOS = [
    { id: 'mes_pasado', rotulo: 'Los del mes pasado', ayuda: 'Los que cargaste el mes pasado' },
    { id: 'no_contestaron', rotulo: 'No contestaron', ayuda: 'Les escribiste y no respondieron' },
    { id: 'contestaron_no_cerraron', rotulo: 'Contestaron y no cerraron', ayuda: 'Hablaste con ellos pero no compraron' }
  ];
  const mesDe = (d) => diaAR(d).slice(0, 7);
  const mesAnterior = (ahora) => { const p = pared(ahora); const a = p.getUTCMonth() === 0 ? p.getUTCFullYear() - 1 : p.getUTCFullYear(); return `${a}-${dos(p.getUTCMonth() === 0 ? 12 : p.getUTCMonth())}`; };
  function perteneceAlGrupo(c, grupo, ahora) {
    if (grupo === 'mes_pasado') return mesDe(c.creado) === mesAnterior(ahora) && !CERRADAS.includes(c.etapa);
    if (grupo === 'no_contestaron') return c.contesto === false && !CERRADAS.includes(c.etapa);
    if (grupo === 'contestaron_no_cerraron') return c.contesto === true && ['en_conversacion', 'cotizado', 'por_cerrar'].includes(c.etapa);
    return false;
  }
  /** Los que se pueden contactar en una campaña: del grupo, con teléfono, sin "no escribirle más" y sin mensaje hace menos de `diasMin` días. Los más viejos primero. */
  function elegibles(contactos, grupo, ahora = Date.now(), { diasMin = 3 } = {}) {
    const corte = ahora - diasMin * MS_DIA;
    return contactos
      .filter((c) => c.telefono && !c.noEscribir && perteneceAlGrupo(c, grupo, ahora) && !(c.ultimoContacto && c.ultimoContacto > corte))
      .sort((a, b) => (a.ultimoContacto || a.creado) - (b.ultimoContacto || b.creado));
  }
  const contarPorGrupo = (contactos, ahora = Date.now()) => Object.fromEntries(GRUPOS.map((g) => [g.id, elegibles(contactos, g.id, ahora).length]));
  function cupoDelDia(envios, tope, ahora = Date.now()) {
    const hoy = diaAR(ahora);
    const hechos = envios.filter((e) => diaAR(e.at) === hoy).length;
    return { hechos, tope, quedan: Math.max(0, tope - hechos) };
  }
  function varianteQueToca(variantes, totalEnviados) {
    const v = (variantes || []).map((t) => String(t).trim()).filter(Boolean);
    if (!v.length) return null;
    const i = ((totalEnviados % v.length) + v.length) % v.length;
    return { indice: i, texto: v[i], total: v.length };
  }
  /** Lunes a viernes de 8 a 20 (Argentina): el horario en que conviene mandar campañas. */
  const enHorarioHabil = (ahora = Date.now()) => { const d = diaSemanaAR(ahora); const h = horaEnteraAR(ahora); return d >= 1 && d <= 5 && h >= 8 && h < 20; };

  // ---------- Agenda ----------
  function clasificarAgenda(agenda, ahora = Date.now()) {
    const pend = agenda.filter((a) => a.estado === 'pendiente').sort((x, y) => x.cuando - y.cuando);
    const hoy = diaAR(ahora);
    return {
      vencidos: pend.filter((a) => a.cuando <= ahora),
      paraHoy: pend.filter((a) => a.cuando > ahora && diaAR(a.cuando) === hoy),
      despues: pend.filter((a) => diaAR(a.cuando) > hoy)
    };
  }
  function agendaPorDia(agenda) {
    const por = {};
    for (const a of agenda) (por[diaAR(a.cuando)] = por[diaAR(a.cuando)] || []).push(a);
    for (const k of Object.keys(por)) por[k].sort((x, y) => x.cuando - y.cuando);
    return por;
  }

  // ---------- Datos guardados en el navegador ----------
  const K = { contactos: 'gs_contactos', agenda: 'gs_agenda', config: 'gs_config', envios: 'gs_envios' };
  const uid = () => (root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
  let cola = Promise.resolve();
  const serie = (f) => { const p = cola.then(f, f); cola = p.catch(() => {}); return p; }; // de a una escritura por vez
  const leer = async (k, def) => { const o = await root.chrome.storage.local.get(k); return o[k] === undefined ? def : o[k]; };
  const escribir = (k, v) => root.chrome.storage.local.set({ [k]: v });

  const DB = {
    contactos: () => leer(K.contactos, []),
    agenda: () => leer(K.agenda, []),
    envios: () => leer(K.envios, []),
    async config() { return { variantes: [], tope: 30, pausa: 45, ...(await leer(K.config, {})) }; },

    /** Alta o cambio. Se reconoce por teléfono; si no hay, por nombre. Devuelve el contacto guardado. */
    guardarContacto: (datos) => serie(async () => {
      const lista = await leer(K.contactos, []);
      const nombreMin = String(datos.nombre || '').trim().toLowerCase();
      let c = lista.find((x) => (datos.id && x.id === datos.id) || (datos.telefono && x.telefono === datos.telefono) || (!datos.telefono && !x.telefono && nombreMin && String(x.nombre || '').trim().toLowerCase() === nombreMin));
      if (!c) { c = { id: uid(), telefono: null, nombre: '', etapa: 'nuevo', contesto: null, noEscribir: false, notas: '', ultimoContacto: null, creado: Date.now() }; lista.push(c); }
      for (const campo of ['nombre', 'telefono', 'etapa', 'contesto', 'noEscribir', 'notas', 'ultimoContacto', 'resultado']) if (campo in datos && datos[campo] !== undefined) c[campo] = datos[campo];
      await escribir(K.contactos, lista);
      return c;
    }),
    borrarContacto: (id) => serie(async () => {
      await escribir(K.contactos, (await leer(K.contactos, [])).filter((c) => c.id !== id));
      await escribir(K.agenda, (await leer(K.agenda, [])).filter((a) => a.contactoId !== id));
    }),
    /** Pega una lista (una línea por contacto: "Nombre, teléfono"). Devuelve cuántos entraron. */
    importarLista: (texto) => serie(async () => {
      const lista = await leer(K.contactos, []);
      const tels = new Set(lista.map((c) => c.telefono).filter(Boolean));
      let creados = 0; let repetidos = 0; let invalidos = 0;
      for (const linea of String(texto || '').split(/\r?\n/)) {
        const l = linea.trim(); if (!l) continue;
        const partes = l.split(/[;\t,]/).map((p) => p.trim()).filter(Boolean);
        const esNum = (p) => /^[\d\s+()-]+$/.test(p);
        const tel = normalizarTelefono(partes.find((p) => esNum(p) && p.replace(/\D/g, '').length >= 6) || '');
        if (!tel) { invalidos++; continue; }
        if (tels.has(tel)) { repetidos++; continue; }
        tels.add(tel);
        lista.push({ id: uid(), telefono: tel, nombre: partes.find((p) => !esNum(p)) || '', etapa: 'nuevo', contesto: null, noEscribir: false, notas: '', ultimoContacto: null, creado: Date.now() });
        creados++;
      }
      await escribir(K.contactos, lista);
      return { creados, repetidos, invalidos };
    }),

    /** "¿Cómo terminó?": cambia etapa y "contestó", reemplaza lo pendiente por un único aviso nuevo (o ninguno). Devuelve el contacto. */
    aplicarResultado: (contactoId, resultadoId) => serie(async () => {
      const r = RESULTADOS.find((x) => x.id === resultadoId); if (!r) return null;
      const lista = await leer(K.contactos, []);
      const c = lista.find((x) => x.id === contactoId); if (!c) return null;
      if (r.etapa) c.etapa = r.etapa;
      c.contesto = r.contesto; c.resultado = r.id; c.ultimoContacto = Date.now();
      if (r.noEscribir) c.noEscribir = true;
      await escribir(K.contactos, lista);
      const agenda = (await leer(K.agenda, [])).filter((a) => !(a.contactoId === contactoId && a.estado === 'pendiente'));
      if (r.dias) agenda.push({ id: uid(), contactoId, cuando: enDias(r.dias), mensaje: null, estado: 'pendiente', avisado: false, creado: Date.now() });
      await escribir(K.agenda, agenda);
      return c;
    }),

    programar: ({ contactoId, cuando, mensaje }) => serie(async () => {
      const lista = await leer(K.agenda, []);
      const a = { id: uid(), contactoId, cuando, mensaje: String(mensaje || '').trim() || null, estado: 'pendiente', avisado: false, creado: Date.now() };
      lista.push(a); await escribir(K.agenda, lista); return a;
    }),
    cambiarAgenda: (id, cambios) => serie(async () => {
      const lista = await leer(K.agenda, []);
      const a = lista.find((x) => x.id === id); if (!a) return null;
      Object.assign(a, cambios); await escribir(K.agenda, lista); return a;
    }),
    quitarAgenda: (id) => serie(async () => { await escribir(K.agenda, (await leer(K.agenda, [])).filter((a) => a.id !== id)); }),

    guardarConfig: (c) => serie(async () => {
      const cfg = {
        variantes: (c.variantes || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 8),
        tope: Math.min(200, Math.max(1, Number(c.tope) || 30)), pausa: Math.min(600, Math.max(0, Number(c.pausa) || 45))
      };
      await escribir(K.config, cfg); return cfg;
    }),
    /** El mensaje de campaña salió (o el asesor confirmó que lo mandó). Respeta el cupo del día. */
    registrarEnvio: ({ contactoId, grupo, variante }) => serie(async () => {
      const cfg = { tope: 30, ...(await leer(K.config, {})) };
      const envios = await leer(K.envios, []);
      const cupo = cupoDelDia(envios, cfg.tope);
      if (cupo.quedan <= 0) return { error: `Ya hiciste los ${cupo.tope} de hoy. Mañana seguís.` };
      envios.push({ contactoId, grupo: grupo || null, variante: Number.isInteger(variante) ? variante : null, at: Date.now() });
      await escribir(K.envios, envios.slice(-3000));
      const lista = await leer(K.contactos, []);
      const c = lista.find((x) => x.id === contactoId); if (c) { c.ultimoContacto = Date.now(); await escribir(K.contactos, lista); }
      return { ok: true };
    }),

    exportar: async () => ({ version: 1, exportado: Date.now(), contactos: await leer(K.contactos, []), agenda: await leer(K.agenda, []), config: await leer(K.config, {}), envios: await leer(K.envios, []) }),
    importarRespaldo: (json) => serie(async () => {
      if (!json || json.version !== 1 || !Array.isArray(json.contactos)) return { error: 'Ese archivo no es un respaldo de esta extensión.' };
      await escribir(K.contactos, json.contactos); await escribir(K.agenda, Array.isArray(json.agenda) ? json.agenda : []);
      await escribir(K.config, json.config || {}); await escribir(K.envios, Array.isArray(json.envios) ? json.envios : []);
      return { ok: true, contactos: json.contactos.length };
    })
  };

  root.GS = {
    diaAR, instanteAR, horaAR, sumarDias, diaSemanaAR, cuandoLindo, enDias, proximoLunes, cuandoCorto, RESULTADOS, semanasDelMes, MESES, DIAS_SEMANA,
    normalizarTelefono, telefonoDelTitulo, primerNombre, aplicarPlantilla, linkWhatsApp,
    ETAPAS, rotuloEtapa, GRUPOS, elegibles, contarPorGrupo, cupoDelDia, varianteQueToca, enHorarioHabil,
    clasificarAgenda, agendaPorDia, DB, K
  };
})(globalThis);
