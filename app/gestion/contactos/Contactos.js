'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ETAPAS, cuandoLindo, linkWhatsApp } from '@/lib/gestion';
import { crearContacto, importarContactos, mandarHoy } from '../acciones';
import { ChipEtapa } from '../componentes';

export default function Contactos({ contactos }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [etapa, setEtapa] = useState('');
  const [panel, setPanel] = useState(null); // 'nuevo' | 'importar'
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase(); const d = t.replace(/\D/g, '');
    return contactos.filter((c) => (!etapa || c.etapa === etapa) && (!t || (c.nombre ?? '').toLowerCase().includes(t) || (d && c.telefono.includes(d))));
  }, [contactos, q, etapa]);

  const agregar = async () => {
    setOcupado(true); setAviso('');
    const r = await crearContacto({ nombre, telefono });
    setOcupado(false);
    if (r.error) return setAviso(r.error);
    setNombre(''); setTelefono(''); setPanel(null); router.refresh();
    if (r.id) router.push(`/gestion/contactos/${r.id}`);
  };
  const importar = async () => {
    setOcupado(true); setAviso('');
    const r = await importarContactos(texto);
    setOcupado(false);
    if (r.error) return setAviso(r.error);
    setAviso(`Listo: ${r.creados} nuevos${r.repetidos ? `, ${r.repetidos} ya estaban` : ''}${r.invalidos ? `, ${r.invalidos} con teléfono inválido` : ''}.`);
    setTexto(''); router.refresh();
  };

  return (
    <div>
      <h1 className="gs-h1">Contactos <small>{contactos.length}</small></h1>
      <div className="gs-barra">
        <input className="gs-in" placeholder="Buscar por nombre o teléfono" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="gs-in" value={etapa} onChange={(e) => setEtapa(e.target.value)}>
          <option value="">Todas las etapas</option>
          {ETAPAS.map((e) => <option key={e.id} value={e.id}>{e.rotulo}</option>)}
        </select>
      </div>
      <div className="gs-acciones">
        <button type="button" className="gs-btn" onClick={() => setPanel(panel === 'nuevo' ? null : 'nuevo')}>+ Contacto</button>
        <button type="button" className="gs-btn sec" onClick={() => setPanel(panel === 'importar' ? null : 'importar')}>Importar lista</button>
      </div>

      {panel === 'nuevo' ? (
        <div className="gs-caja">
          <input className="gs-in" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <input className="gs-in" placeholder="Teléfono (ej. 11 2233 4455)" value={telefono} onChange={(e) => setTelefono(e.target.value)} inputMode="tel" />
          <button type="button" className="gs-btn" disabled={ocupado || !telefono.trim()} onClick={agregar}>Guardar</button>
        </div>
      ) : null}
      {panel === 'importar' ? (
        <div className="gs-caja">
          <p className="gs-ayuda">Pegá un contacto por línea: <code>Nombre, teléfono</code> (o solo el teléfono). Los repetidos no se duplican.</p>
          <textarea className="gs-in" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={'Marcela Rossi, 11 2233 4455\nJulián Pérez, 351 555 1234'} />
          <button type="button" className="gs-btn" disabled={ocupado || !texto.trim()} onClick={importar}>Importar</button>
        </div>
      ) : null}
      {aviso ? <p className="gs-aviso">{aviso}</p> : null}

      {!visibles.length ? <p className="gs-vacio">{contactos.length ? 'Ningún contacto coincide.' : 'Todavía no hay contactos. Agregá uno o importá una lista.'}</p> : null}
      {visibles.slice(0, 300).map((c) => (
        <div key={c.id} className="gs-fila">
          <div className="gs-fila-t">
            <Link href={`/gestion/contactos/${c.id}`}><b>{c.nombre || c.telefono}</b></Link> <ChipEtapa etapa={c.etapa} />
            {c.no_escribir ? <span className="gs-chip" style={{ color: '#b91c1c', background: '#b91c1c1a' }}>No escribirle</span> : null}
            <small>{c.nombre ? `${c.telefono} · ` : ''}{c.contesto === true ? 'Contestó' : c.contesto === false ? 'No contestó' : 'Sin dato'}{c.ultimo_contacto ? ` · último contacto ${cuandoLindo(c.ultimo_contacto).replace(/ \d\d:\d\d$/, '')}` : ''}</small>
          </div>
          <div className="gs-fila-b">
            <a className="gs-btn sec" href={linkWhatsApp(c.telefono)} target="wa-gestion" rel="noreferrer">Abrir chat</a>
            {!c.no_escribir ? <button type="button" className="gs-btn" onClick={async () => { await mandarHoy(c.id); router.push('/gestion/hoy'); }}>Mandarle hoy</button> : null}
          </div>
        </div>
      ))}
      {visibles.length > 300 ? <p className="gs-pie-nota">Se muestran 300 de {visibles.length}: usá el buscador para ver el resto.</p> : null}
    </div>
  );
}
