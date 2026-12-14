'use client';

import { useState } from 'react';
import { CAMPANIAS, ZONAS, ZONA_ROTULO, pesos } from '@/lib/cotizador';
import { aplicarPlantilla, linkWhatsApp } from '@/lib/gestion';
import { cotizarGestion } from '../acciones';

const PARENTESCOS = [['titular', 'Titular'], ['conyuge', 'Cónyuge'], ['hijo', 'Hijo/a']];

/** Cotiza con la lista vigente de Precios (la misma del CRM). El mensaje queda armado para copiar o abrir en el chat. */
export default function Cotizar({ contacto }) {
  const [zona, setZona] = useState(contacto?.zona ?? 'AMBA');
  const [campania, setCampania] = useState('familiar');
  const [ints, setInts] = useState(contacto?.integrantes?.length ? contacto.integrantes : [{ parentesco: 'titular', edad: '' }]);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const setInt = (i, campo, valor) => setInts((l) => l.map((x, j) => (j === i ? { ...x, [campo]: valor } : x)));

  const calcular = async () => {
    setOcupado(true); setError(''); setRes(null); setPlan('');
    const r = await cotizarGestion({ zona, campania, integrantes: ints });
    setOcupado(false);
    if (r.error) return setError(r.error);
    setRes(r); setPlan(r.planes[0]?.plan ?? '');
  };

  const elegido = res?.planes.find((p) => p.plan === plan);
  const quien = res ? (res.personas === 1 ? 'vos' : `los ${res.personas}`) : '';
  const texto = elegido ? aplicarPlantilla(`Hola {nombre}! Para ${quien} el plan ${elegido.plan} queda en ${pesos(elegido.total)} por mes. ¿Querés que lo veamos?`, contacto) : '';
  const copiar = async () => { try { await navigator.clipboard.writeText(texto); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { setError('No pude copiar: seleccioná el texto a mano.'); } };

  return (
    <div>
      <h1 className="gs-h1">Cotizar{contacto ? <small> · {contacto.nombre || contacto.telefono}</small> : null}</h1>
      <div className="gs-caja">
        <div className="gs-dos">
          <label>Zona<select className="gs-in" value={zona} onChange={(e) => setZona(e.target.value)}>{ZONAS.map((z) => <option key={z} value={z}>{ZONA_ROTULO[z]}</option>)}</select></label>
          <label>Campaña<select className="gs-in" value={campania} onChange={(e) => setCampania(e.target.value)}>{CAMPANIAS.filter((c) => c.id !== 'nordelta' || zona === 'AMBA').map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}</select></label>
        </div>
        <div className="gs-int">
          <span>Integrantes</span>
          {ints.map((i, n) => (
            <div key={n} className="gs-int-f">
              <select className="gs-in" value={i.parentesco} onChange={(e) => setInt(n, 'parentesco', e.target.value)}>{PARENTESCOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
              <input className="gs-in" type="number" min="0" max="99" value={i.edad ?? ''} onChange={(e) => setInt(n, 'edad', e.target.value)} placeholder="Edad" />
              <button type="button" className="gs-x" onClick={() => setInts((l) => (l.length > 1 ? l.filter((_, j) => j !== n) : l))} aria-label="Quitar">×</button>
            </div>
          ))}
          <button type="button" className="gs-btn sec" onClick={() => setInts((l) => [...l, { parentesco: l.length ? 'hijo' : 'titular', edad: '' }])}>+ Integrante</button>
        </div>
        <button type="button" className="gs-btn" disabled={ocupado} onClick={calcular}>{ocupado ? 'Calculando…' : 'Cotizar'}</button>
        {error ? <p className="gs-error">{error}</p> : null}
      </div>

      {res ? (
        <>
          <h2 className="gs-h2">Planes · {res.personas} persona{res.personas === 1 ? '' : 's'}</h2>
          {res.planes.map((p) => (
            <button key={p.plan} type="button" className={`gs-plan ${p.plan === plan ? 'sel' : ''}`} onClick={() => setPlan(p.plan)}>
              <b>{p.plan}</b><span>{pesos(p.total)} <small>por mes</small></span>
            </button>
          ))}
          <p className="gs-ayuda">Precios de la lista vigente (Precios del CRM). Total del grupo, con el descuento de la campaña elegida.</p>
          {elegido ? (
            <div className="gs-caja">
              <b>Mensaje listo</b>
              <div className="gs-msg">{texto}</div>
              <div className="gs-acciones">
                <button type="button" className="gs-btn" onClick={copiar}>{copiado ? 'Copiado ✔' : 'Copiar mensaje'}</button>
                {contacto ? <a className="gs-btn sec" href={linkWhatsApp(contacto.telefono, texto)} target="wa-gestion" rel="noreferrer">Abrir chat con este mensaje</a> : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
