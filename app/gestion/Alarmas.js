'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { proximasAlarmas, marcarHecho, reprogramar } from './acciones';
import { aplicarPlantilla, linkWhatsApp } from '@/lib/gestion';
import { notificarSistema, sonarAviso } from '@/app/(panel)/componentes/avisos-prefs';

const CLAVE = 'gestion_avisadas';
const leerAvisadas = () => { try { return new Set(JSON.parse(localStorage.getItem(CLAVE) ?? '[]')); } catch { return new Set(); } };
const guardarAvisadas = (set) => { try { localStorage.setItem(CLAVE, JSON.stringify([...set].slice(-200))); } catch { /* sin almacenamiento: avisa de nuevo y listo */ } };

/**
 * Alarmas: cuando llega la hora de algo programado, cartel arriba + sonido + notificación del sistema (si diste permiso).
 * Funciona con Gestión abierta (en cualquier pestaña). Se revisa cada minuto.
 */
export default function Alarmas() {
  const router = useRouter();
  const [carteles, setCarteles] = useState([]);
  const [permiso, setPermiso] = useState('desconocido');
  const avisadas = useRef(new Set());

  const revisar = useCallback(async () => {
    const pendientes = await proximasAlarmas();
    const nuevas = pendientes.filter((a) => !avisadas.current.has(a.id));
    if (!nuevas.length) return;
    nuevas.forEach((a) => avisadas.current.add(a.id));
    guardarAvisadas(avisadas.current);
    setCarteles((actuales) => [...actuales, ...nuevas.filter((a) => !actuales.some((c) => c.id === a.id))]);
    sonarAviso();
    nuevas.forEach((a) => notificarSistema('Hora de escribirle', `${a.contacto?.nombre ?? a.contacto?.telefono ?? 'Contacto'}${a.mensaje ? ` · ${a.mensaje}` : ''}`, `gestion-${a.id}`, () => router.push('/gestion/hoy')));
  }, [router]);

  useEffect(() => {
    avisadas.current = leerAvisadas();
    setPermiso(typeof Notification === 'undefined' ? 'no-soportado' : Notification.permission);
    revisar();
    const t = setInterval(revisar, 60_000);
    return () => clearInterval(t);
  }, [revisar]);

  const quitar = (id) => setCarteles((c) => c.filter((x) => x.id !== id));
  const activar = async () => { try { setPermiso(await Notification.requestPermission()); } catch { setPermiso('denied'); } };
  const posponer = async (a, minutos) => { await reprogramar(a.id, new Date(Date.now() + minutos * 60_000).toISOString()); avisadas.current.delete(a.id); quitar(a.id); router.refresh(); };
  const hecho = async (a) => { await marcarHecho(a.id); quitar(a.id); router.refresh(); };

  return (
    <>
      {permiso === 'default' ? <button type="button" className="gs-activar" onClick={activar}>🔔 Activar avisos del navegador</button> : null}
      {carteles.length ? (
        <div className="gs-alarmas" role="alert">
          {carteles.map((a) => {
            const texto = a.mensaje ? aplicarPlantilla(a.mensaje, a.contacto) : '';
            return (
              <div key={a.id} className="gs-alarma">
                <div className="gs-alarma-t"><b>⏰ Hora de escribirle a {a.contacto?.nombre ?? a.contacto?.telefono}</b>{a.mensaje ? <small>{texto}</small> : null}</div>
                <div className="gs-alarma-b">
                  <a className="gs-btn" href={linkWhatsApp(a.contacto?.telefono, texto)} target="wa-gestion" rel="noreferrer" onClick={() => quitar(a.id)}>Abrir chat</a>
                  <button type="button" className="gs-btn sec" onClick={() => hecho(a)}>Hecho</button>
                  <button type="button" className="gs-btn sec" onClick={() => posponer(a, 60)}>+1 h</button>
                  <button type="button" className="gs-x" onClick={() => quitar(a.id)} aria-label="Cerrar">×</button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
