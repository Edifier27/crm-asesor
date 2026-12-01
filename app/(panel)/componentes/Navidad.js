'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { EVENTO_NAVIDAD, estadoNavidad } from '@/lib/navidad';

function suscribir(avisar) {
  window.addEventListener('storage', avisar);
  window.addEventListener(EVENTO_NAVIDAD, avisar);
  return () => { window.removeEventListener('storage', avisar); window.removeEventListener(EVENTO_NAVIDAD, avisar); };
}

/** 'fuera' | 'no' | 'si'. En el servidor 'fuera', así el primer dibujo coincide y después se ajusta. */
export function useNavidad() {
  return useSyncExternalStore(suscribir, () => estadoNavidad(), () => 'fuera');
}

const LUCES = 28;

// Guirnalda de luces arriba de todo, transparente y sin clics (ninguna pantalla tiene texto en esos 12 px). Prende también
// data-navidad en el .app, que usan los gorritos del CSS. Con "reducir movimiento" no titila.
export default function Navidad() {
  const estado = useNavidad();
  useEffect(() => {
    const app = document.querySelector('.app');
    if (!app) return undefined;
    if (estado === 'si') app.setAttribute('data-navidad', 'on'); else app.removeAttribute('data-navidad');
    return () => app.removeAttribute('data-navidad');
  }, [estado]);
  if (estado !== 'si') return null;
  return (
    <div className="luces-navidad" aria-hidden="true">
      {Array.from({ length: LUCES }, (_, i) => <i key={i}><b /></i>)}
    </div>
  );
}

/** Saludo chico para "Mi día". */
export function SaludoFiestas() {
  if (useNavidad() !== 'si') return null;
  return <p className="saludo-fiestas">🎄 Felices fiestas, equipo</p>;
}
