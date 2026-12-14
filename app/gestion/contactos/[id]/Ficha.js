'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ZONAS, ZONA_ROTULO } from '@/lib/cotizador';
import { ETAPAS, aplicarPlantilla, cuandoLindo, diaAR, instanteAR, linkWhatsApp, sumarDias } from '@/lib/gestion';
import { borrarContacto, cancelarAgenda, guardarContacto, mandarHoy, noEscribirMas, programar } from '../../acciones';

const PARENTESCOS = [['titular', 'Titular'], ['conyuge', 'Cónyuge'], ['hijo', 'Hijo/a']];

export default function Ficha({ contacto, agenda }) {
  const router = useRouter();
  const [c, setC] = useState({ ...contacto, integrantes: contacto.integrantes ?? [] });
  const [aviso, setAviso] = useState('');
  const [dia, setDia] = useState(sumarDias(diaAR(), 1));
  const [hora, setHora] = useState('10:00');
  const [mensaje, setMensaje] = useState('');
  const poner = (campo, valor) => setC((x) => ({ ...x, [campo]: valor }));
  const setInt = (i, campo, valor) => poner('integrantes', c.integrantes.map((x, j) => (j === i ? { ...x, [campo]: valor } : x)));

  const guardar = async () => {
    const r = await guardarContacto(c.id, { nombre: c.nombre, integrantes: c.integrantes, zona: c.zona, situacion: c.situacion, etapa: c.etapa, notas: c.notas, contesto: c.contesto, no_escribir: c.no_escribir });
    setAviso(r.error ?? 'Guardado ✔'); router.refresh();
  };
  const agendar = async () => {
    const r = await programar({ contactoId: c.id, cuando: instanteAR(dia, hora).toISOString(), mensaje });
    if (r.error) return setAviso(r.error);
    setMensaje(''); setAviso('Programado ✔'); router.refresh();
  };
  const hoy = async () => { const r = await mandarHoy(c.id, mensaje); if (r.error) return setAviso(r.error); router.push('/gestion/hoy'); };
  const borrar = async () => { if (!window.confirm('¿Borrar este contacto y lo programado?')) return; await borrarContacto(c.id); router.push('/gestion/contactos'); };
  const nombreSolo = aplicarPlantilla('{nombre}', c);

  return (
    <div>
      <p><Link href="/gestion/contactos" className="gs-volver">‹ Contactos</Link></p>
      <h1 className="gs-h1">{c.nombre || c.telefono} <small>{c.telefono}</small></h1>
      <div className="gs-acciones">
        <a className="gs-btn" href={linkWhatsApp(c.telefono)} target="wa-gestion" rel="noreferrer">Abrir chat</a>
        <Link className="gs-btn sec" href={`/gestion/cotizar?c=${c.id}`}>Cotizar</Link>
      </div>

      <div className="gs-caja">
        <label>Nombre<input className="gs-in" value={c.nombre ?? ''} onChange={(e) => poner('nombre', e.target.value)} placeholder="Nombre y apellido" /></label>
        <div className="gs-dos">
          <label>Etapa<select className="gs-in" value={c.etapa} onChange={(e) => poner('etapa', e.target.value)}>{ETAPAS.map((e) => <option key={e.id} value={e.id}>{e.rotulo}</option>)}</select></label>
          <label>¿Contestó?<select className="gs-in" value={c.contesto === null ? '' : String(c.contesto)} onChange={(e) => poner('contesto', e.target.value === '' ? null : e.target.value === 'true')}><option value="">Sin dato</option><option value="true">Contestó</option><option value="false">No contestó</option></select></label>
        </div>
        <div className="gs-dos">
          <label>Zona<select className="gs-in" value={c.zona ?? ''} onChange={(e) => poner('zona', e.target.value || null)}><option value="">—</option>{ZONAS.map((z) => <option key={z} value={z}>{ZONA_ROTULO[z]}</option>)}</select></label>
          <label>Situación<input className="gs-in" value={c.situacion ?? ''} onChange={(e) => poner('situacion', e.target.value)} placeholder="Monotributo, empleado…" /></label>
        </div>
        <div className="gs-int">
          <span>Integrantes</span>
          {c.integrantes.map((i, n) => (
            <div key={n} className="gs-int-f">
              <select className="gs-in" value={i.parentesco} onChange={(e) => setInt(n, 'parentesco', e.target.value)}>{PARENTESCOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
              <input className="gs-in" type="number" min="0" max="99" value={i.edad ?? ''} onChange={(e) => setInt(n, 'edad', e.target.value)} placeholder="Edad" />
              <button type="button" className="gs-x" onClick={() => poner('integrantes', c.integrantes.filter((_, j) => j !== n))} aria-label="Quitar">×</button>
            </div>
          ))}
          <button type="button" className="gs-btn sec" onClick={() => poner('integrantes', [...c.integrantes, { parentesco: c.integrantes.length ? 'hijo' : 'titular', edad: '' }])}>+ Integrante</button>
        </div>
        <label>Notas<textarea className="gs-in" rows={4} value={c.notas ?? ''} onChange={(e) => poner('notas', e.target.value)} placeholder="Qué dijo, qué quiere, cuándo retomarlo…" /></label>
        <label className="gs-check"><input type="checkbox" checked={c.no_escribir} onChange={(e) => poner('no_escribir', e.target.checked)} /> No escribirle más (queda afuera de las campañas)</label>
        <button type="button" className="gs-btn" onClick={guardar}>Guardar cambios</button>
      </div>

      <h2 className="gs-h2">Programar</h2>
      <div className="gs-caja">
        <div className="gs-dos"><input className="gs-in" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /><input className="gs-in" type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></div>
        <textarea className="gs-in" rows={3} value={mensaje} onChange={(e) => setMensaje(e.target.value)} placeholder={`Mensaje (opcional). Podés usar {nombre}${nombreSolo ? `, sale “${nombreSolo}”` : ''}. No se envía solo: a la hora te avisa y queda listo para mandarlo con un clic.`} />
        <div className="gs-acciones"><button type="button" className="gs-btn" onClick={agendar}>Programar</button><button type="button" className="gs-btn sec" onClick={hoy}>Mandarle hoy</button></div>
        {agenda.map((a) => (
          <div key={a.id} className="gs-fila-t"><b>{cuandoLindo(a.cuando)}</b>{a.mensaje ? <small className="gs-prev">“{aplicarPlantilla(a.mensaje, c)}”</small> : null} <button type="button" className="gs-x" onClick={async () => { await cancelarAgenda(a.id); router.refresh(); }}>quitar</button></div>
        ))}
      </div>
      {aviso ? <p className="gs-aviso">{aviso}</p> : null}
      <div className="gs-acciones">
        {!c.no_escribir ? <button type="button" className="gs-btn sec peligro" onClick={async () => { await noEscribirMas(c.id); router.refresh(); }}>No escribirle más</button> : null}
        <button type="button" className="gs-btn sec peligro" onClick={borrar}>Borrar contacto</button>
      </div>
    </div>
  );
}
