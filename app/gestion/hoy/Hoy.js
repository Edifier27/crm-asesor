'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { aplicarPlantilla, clasificarAgenda, cuandoLindo, diaAR, horaAR, instanteAR, linkWhatsApp, sumarDias } from '@/lib/gestion';
import { cancelarAgenda, marcarHecho, mandarHoy, reprogramar } from '../acciones';
import { ChipEtapa } from '../componentes';

function Fila({ a, ahora, vencida }) {
  const router = useRouter();
  const [mover, setMover] = useState(false);
  const [dia, setDia] = useState(diaAR(a.cuando));
  const [hora, setHora] = useState(horaAR(a.cuando));
  const [error, setError] = useState('');
  const texto = a.mensaje ? aplicarPlantilla(a.mensaje, a.contacto) : '';
  const correr = async (f) => { const r = await f(); if (r?.error) setError(r.error); else router.refresh(); };
  return (
    <div className={`gs-fila ${vencida ? 'venc' : ''}`}>
      <div className="gs-fila-t">
        <b>{a.contacto?.nombre || a.contacto?.telefono}</b> <ChipEtapa etapa={a.contacto?.etapa} />
        <small>{vencida ? 'Venció ' : ''}{cuandoLindo(a.cuando, ahora)}</small>
        {texto ? <small className="gs-prev">“{texto}”</small> : null}
        {a.contacto?.notas ? <small className="gs-nota">{a.contacto.notas}</small> : null}
      </div>
      <div className="gs-fila-b">
        <a className="gs-btn" href={linkWhatsApp(a.contacto?.telefono, texto)} target="wa-gestion" rel="noreferrer">Abrir chat</a>
        <button type="button" className="gs-btn sec" onClick={() => correr(() => marcarHecho(a.id))}>Hecho</button>
        <button type="button" className="gs-btn sec" onClick={() => setMover((m) => !m)}>Mover</button>
        <button type="button" className="gs-btn sec peligro" onClick={() => correr(() => cancelarAgenda(a.id))}>Quitar</button>
      </div>
      {mover ? (
        <div className="gs-mover">
          <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
          <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
          <button type="button" className="gs-btn" onClick={() => correr(() => reprogramar(a.id, instanteAR(dia, hora).toISOString()))}>Guardar</button>
          <button type="button" className="gs-btn sec" onClick={() => setDia(sumarDias(diaAR(ahora), 1))}>Mañana</button>
        </div>
      ) : null}
      {error ? <p className="gs-error">{error}</p> : null}
    </div>
  );
}

export default function Hoy({ agenda, nuevos, ahoraInicial }) {
  const router = useRouter();
  const ahora = new Date(ahoraInicial);
  const { vencidos, paraHoy, despues } = clasificarAgenda(agenda, ahora);
  const yaProgramados = new Set(agenda.map((a) => a.contacto?.id));
  const sinProgramar = nuevos.filter((n) => !yaProgramados.has(n.id));
  const total = vencidos.length + paraHoy.length;

  return (
    <div>
      <h1 className="gs-h1">Hoy <small>{total ? `${total} para contactar` : 'nada pendiente'}</small></h1>
      {!agenda.length && !sinProgramar.length ? <p className="gs-vacio">Todavía no programaste nada. Entrá a <b>Contactos</b>, elegí uno y tocá “Mandarle hoy” o programale una fecha.</p> : null}

      {vencidos.length ? <><h2 className="gs-h2 rojo">Vencidos ({vencidos.length})</h2>{vencidos.map((a) => <Fila key={a.id} a={a} ahora={ahora} vencida />)}</> : null}
      {paraHoy.length ? <><h2 className="gs-h2">Para hoy ({paraHoy.length})</h2>{paraHoy.map((a) => <Fila key={a.id} a={a} ahora={ahora} />)}</> : null}
      {sinProgramar.length ? (
        <>
          <h2 className="gs-h2 gris">Nuevos sin contactar ({sinProgramar.length})</h2>
          {sinProgramar.map((n) => (
            <div key={n.id} className="gs-fila">
              <div className="gs-fila-t"><b>{n.nombre || n.telefono}</b> <ChipEtapa etapa="nuevo" /></div>
              <div className="gs-fila-b">
                <a className="gs-btn" href={linkWhatsApp(n.telefono)} target="wa-gestion" rel="noreferrer">Abrir chat</a>
                <button type="button" className="gs-btn sec" onClick={async () => { await mandarHoy(n.id); router.refresh(); }}>Mandarle hoy</button>
              </div>
            </div>
          ))}
        </>
      ) : null}
      {despues.length ? <p className="gs-pie-nota">Después: {despues.length} programado{despues.length === 1 ? '' : 's'} en los próximos días (mirá el Calendario).</p> : null}
    </div>
  );
}
