'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SECCIONES = [['hoy', 'Hoy'], ['calendario', 'Calendario'], ['contactos', 'Contactos'], ['cotizar', 'Cotizar'], ['campana', 'Campaña']];

export default function MenuGestion() {
  const ruta = usePathname();
  return (
    <nav className="gs-menu">
      {SECCIONES.map(([id, rotulo]) => (
        <Link key={id} href={`/gestion/${id}`} className={ruta.startsWith(`/gestion/${id}`) ? 'on' : ''}>{rotulo}</Link>
      ))}
    </nav>
  );
}
