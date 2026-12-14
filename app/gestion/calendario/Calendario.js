'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DIAS_SEMANA, agendaPorDia, aplicarPlantilla, horaAR, instanteAR, linkWhatsApp, nombreMes, semanasDelMes } from '@/lib/gestion';
import { cancelarAgenda, marcarHecho, programar } from '../acciones';
import { ChipEtapa } from '../componentes';

const vecino = (anio, mes0, n) => { const d = new Date(Date.UTC(anio, mes0 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

export default function Calendario({ anio, mes0, hoy, agenda, contactos }) {
  const router = useRouter();
  const [dia, setDia] = useState(hoy.startsWith(`${anio}-${String(mes0 + 1).padStart(2, '0')}`) ? hoy : `${anio}-${String(mes0 + 1).padStart(2, '0')}-01`);
  const [contactoId, setContactoId] = useState('');
  const [hora, setHora] = useState('10:00');
  const [mensaje, setMensaje] = useState('');
  const [aviso, setAviso] = useState('');
  const porDia = useMemo(() => agendaPorDia(agenda), [agenda]);
  const delDia = porDia[dia] ?? [];

  const agregar = async () => {
    if (!contactoId) return setAviso('Elegí un contacto.');
    const r = await programar({ contactoId, cuando: instanteAR(dia, hora).toISOString(), mensaje });
    if (r.error) return setAviso(r.error);
    setAviso('Programado ✔'); setMensaje(''); router.refresh();
  };

  return (
    <div>
      <div className="gs-mes">
        <Link className="gs-btn sec" href={`/gestion/calendario?mes=${vecino(anio, mes0, -1)}`}>‹</Link>
        <h1 className="gs-h1" style={{ margin: 0 }}>{nombreMes(mes0)} {anio}</h1>
        <Link className="gs-btn sec" href={`/gestion/calendario?mes=${vecino(anio, mes0, 1)}`}>›</Link>
      </div>
      <div className="gs-cal">
        {DIAS_SEMANA.map((d) => <div key={d} className="gs-cal-d">{d}</div>)}
        {semanasDelMes(anio, mes0).flat().map((d, i) => {
          if (!d) return <div key={i} className="gs-cal-v" />;
          const items = porDia[d] ?? [];
          const pend = items.filter((a) => a.estado === 'pendiente').length;
          return (
            <button key={d} type="button" className={`gs-cal-c ${d === dia ? 'sel' : ''} ${d === hoy ? 'hoy' : ''}`} onClick={() => setDia(d)}>
              <span>{Number(d.slice(8))}</span>
              {items.length ? <i className={pend ? 'pend' : 'ok'}>{pend || items.length}</i> : null}
            </button>
          );
        })}
      </div>

      <h2 className="gs-h2">{dia.split('-').reverse().join('/')} {dia === hoy ? '· hoy' : ''}</h2>
      {!delDia.length ? <p className="gs-vacio">Nada programado este día.</p> : null}
      {delDia.map((a) => (
        <div key={a.id} className={`gs-fila ${a.estado === 'hecho' ? 'hecho' : ''}`}>
          <div className="gs-fila-t">
            <b>{horaAR(a.cuando)} · {a.contacto?.nombre || a.contacto?.telefono}</b> <ChipEtapa etapa={a.contacto?.etapa} />
            {a.estado === 'hecho' ? <small>Hecho ✔</small> : null}
            {a.mensaje ? <small className="gs-prev">“{aplicarPlantilla(a.mensaje, a.contacto)}”</small> : null}
          </div>
          {a.estado === 'pendiente' ? (
            <div className="gs-fila-b">
              <a className="gs-btn" href={linkWhatsApp(a.contacto?.telefono, a.mensaje ? aplicarPlantilla(a.mensaje, a.contacto) : '')} target="wa-gestion" rel="noreferrer">Abrir chat</a>
              <button type="button" className="gs-btn sec" onClick={async () => { await marcarHecho(a.id); router.refresh(); }}>Hecho</button>
              <button type="button" className="gs-btn sec peligro" onClick={async () => { await cancelarAgenda(a.id); router.refresh(); }}>Quitar</button>
            </div>
          ) : null}
        </div>
      ))}

      <h2 className="gs-h2">Programar para este día</h2>
      <div className="gs-caja">
        <select className="gs-in" value={contactoId} onChange={(e) => setContactoId(e.target.value)}>
          <option value="">Elegí un contacto…</option>
          {contactos.map((c) => <option key={c.id} value={c.id}>{c.nombre || c.telefono}{c.nombre ? ` · ${c.telefono}` : ''}</option>)}
        </select>
        <input className="gs-in" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
        <textarea className="gs-in" rows={3} value={mensaje} onChange={(e) => setMensaje(e.target.value)} placeholder="Mensaje (opcional, con {nombre}). No se envía solo: a la hora te avisa y queda listo para mandarlo con un clic." />
        <button type="button" className="gs-btn" onClick={agregar}>Programar</button>
        {aviso ? <p className="gs-aviso">{aviso}</p> : null}
      </div>
    </div>
  );
}
