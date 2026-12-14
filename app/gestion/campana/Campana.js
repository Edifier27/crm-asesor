'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GRUPOS, aplicarPlantilla, contarPorGrupo, cupoDelDia, elegibles, linkWhatsApp, varianteQueToca } from '@/lib/gestion';
import { guardarConfig, noEscribirMas, registrarEnvio } from '../acciones';
import { ChipEtapa } from '../componentes';

const TEXTO_EJEMPLO = 'Hola {nombre}, ¿pudiste ver con tu familia el plan que te pasé? Si querés lo repasamos y te lo ajusto.';

/**
 * Campaña manual: 30 por día (o el tope que pongas). Se elige un grupo; para cada contacto se abre su chat con el mensaje
 * escrito (con su nombre), el asesor lo revisa y aprieta Enter, y confirma acá. Nada se manda solo.
 */
export default function Campana({ contactos, config, envios, totalEnviados }) {
  const router = useRouter();
  const [grupo, setGrupo] = useState('contestaron_no_cerraron');
  const [variantes, setVariantes] = useState(config.variantes?.length ? config.variantes : [TEXTO_EJEMPLO]);
  const [tope, setTope] = useState(config.tope_diario);
  const [pausa, setPausa] = useState(config.pausa_seg);
  const [guardado, setGuardado] = useState('');
  const [saltados, setSaltados] = useState([]);
  const [abierto, setAbierto] = useState(null); // contacto con el chat abierto, esperando confirmar
  const [espera, setEspera] = useState(0);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const ahora = new Date();
  const cupo = cupoDelDia(envios, config.tope_diario, ahora);
  const conteo = useMemo(() => contarPorGrupo(contactos, ahora), [contactos]); // eslint-disable-line react-hooks/exhaustive-deps
  const cola = useMemo(() => elegibles(contactos, grupo, ahora).filter((c) => !saltados.includes(c.id)), [contactos, grupo, saltados]); // eslint-disable-line react-hooks/exhaustive-deps
  const siguiente = abierto ?? cola[0] ?? null;
  const variante = varianteQueToca(config.variantes, totalEnviados);
  const texto = siguiente && variante ? aplicarPlantilla(variante.texto, siguiente) : '';

  useEffect(() => {
    if (espera <= 0) return undefined;
    const t = setTimeout(() => setEspera((e) => e - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const guardar = async () => {
    const r = await guardarConfig({ variantes, tope, pausa });
    setGuardado(r.error ?? 'Guardado ✔'); if (!r.error) router.refresh();
  };
  const preparar = () => { setError(''); setAbierto(siguiente); window.open(linkWhatsApp(siguiente.telefono, texto), 'wa-gestion'); };
  const confirmar = async () => {
    setOcupado(true);
    const r = await registrarEnvio({ contactoId: abierto.id, grupo, variante: variante?.indice });
    setOcupado(false);
    if (r.error) return setError(r.error);
    setAbierto(null); setEspera(config.pausa_seg); router.refresh();
  };
  const saltear = () => { setSaltados((s) => [...s, siguiente.id]); setAbierto(null); };
  const nunca = async () => { await noEscribirMas(siguiente.id); setAbierto(null); router.refresh(); };

  return (
    <div>
      <h1 className="gs-h1">Campaña <small>manual, un clic por mensaje</small></h1>

      <div className="gs-caja">
        <label>Grupo
          <select className="gs-in" value={grupo} onChange={(e) => { setGrupo(e.target.value); setAbierto(null); }}>
            {GRUPOS.map((g) => <option key={g.id} value={g.id}>{g.rotulo} ({conteo[g.id]})</option>)}
          </select>
        </label>
        <p className="gs-ayuda">{GRUPOS.find((g) => g.id === grupo)?.ayuda}. Quedan afuera los marcados “no escribirle más” y los que ya recibieron algo hace menos de 3 días.</p>
        <div className="gs-cupo"><b>Hoy: {cupo.hechos} de {cupo.tope}</b><span>{cupo.quedan ? `quedan ${cupo.quedan}` : 'cupo completo · mañana seguís'}</span></div>
        <div className="gs-barra-cupo"><div style={{ width: `${Math.min(100, (cupo.hechos / cupo.tope) * 100)}%` }} /></div>
      </div>

      {!variante ? <p className="gs-aviso">Primero guardá al menos un texto abajo (en “Mensajes de la campaña”).</p> : null}

      {siguiente && variante && cupo.quedan > 0 ? (
        <div className="gs-caja gs-sig">
          <span className="gs-ayuda">Siguiente · quedan {cola.length} en este grupo</span>
          <div><b>{siguiente.nombre || siguiente.telefono}</b> <ChipEtapa etapa={siguiente.etapa} /></div>
          <small>Variante {variante.indice + 1} de {variante.total}</small>
          <div className="gs-msg">{texto}</div>
          {!abierto ? (
            <>
              <button type="button" className="gs-btn" disabled={espera > 0} onClick={preparar}>{espera > 0 ? `Esperá ${espera} s…` : 'Abrir chat y preparar mensaje'}</button>
              <div className="gs-acciones"><button type="button" className="gs-btn sec" onClick={saltear}>Saltear</button><button type="button" className="gs-btn sec peligro" onClick={nunca}>No escribirle más</button></div>
            </>
          ) : (
            <>
              <p className="gs-ayuda">Se abrió su chat con el mensaje escrito. Revisalo, apretá Enter en WhatsApp y confirmá acá.</p>
              <button type="button" className="gs-btn" disabled={ocupado} onClick={confirmar}>Ya lo envié ✔</button>
              <div className="gs-acciones"><button type="button" className="gs-btn sec" onClick={saltear}>No lo envié</button><button type="button" className="gs-btn sec" onClick={preparar}>Volver a abrir el chat</button></div>
            </>
          )}
        </div>
      ) : null}
      {cupo.quedan <= 0 ? <p className="gs-aviso">Hoy ya hiciste los {cupo.tope}. Mañana seguís con el resto.</p> : null}
      {variante && !siguiente && cupo.quedan > 0 ? <p className="gs-vacio">No quedan contactos para este grupo por ahora.</p> : null}
      {error ? <p className="gs-error">{error}</p> : null}

      <h2 className="gs-h2">Mensajes de la campaña</h2>
      <div className="gs-caja">
        <p className="gs-ayuda">Escribí hasta 4 versiones y se van rotando (mandar siempre el mismo texto a mucha gente es lo que más llama la atención de WhatsApp). <code>{'{nombre}'}</code> se reemplaza por el nombre de cada persona.</p>
        {variantes.map((v, i) => (
          <div key={i} className="gs-int-f" style={{ alignItems: 'flex-start' }}>
            <textarea className="gs-in" rows={3} value={v} onChange={(e) => setVariantes((l) => l.map((x, j) => (j === i ? e.target.value : x)))} />
            {variantes.length > 1 ? <button type="button" className="gs-x" onClick={() => setVariantes((l) => l.filter((_, j) => j !== i))} aria-label="Quitar">×</button> : null}
          </div>
        ))}
        {variantes.length < 4 ? <button type="button" className="gs-btn sec" onClick={() => setVariantes((l) => [...l, ''])}>+ Otra versión</button> : null}
        <div className="gs-dos">
          <label>Tope por día<input className="gs-in" type="number" min="1" max="200" value={tope} onChange={(e) => setTope(e.target.value)} /></label>
          <label>Pausa entre mensajes (seg)<input className="gs-in" type="number" min="0" max="600" value={pausa} onChange={(e) => setPausa(e.target.value)} /></label>
        </div>
        <button type="button" className="gs-btn" onClick={guardar}>Guardar</button>
        {guardado ? <p className="gs-aviso">{guardado}</p> : null}
        <p className="gs-ayuda">Recomendado: 30 por día como máximo, de lunes a viernes, y solo a gente que ya habló con vos.</p>
      </div>
    </div>
  );
}
