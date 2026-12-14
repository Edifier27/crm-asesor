'use client';

// Piezas chicas compartidas por las pantallas de Gestión
import { ETAPAS } from '@/lib/gestion';

const COLORES = { nuevo: '#6b7280', en_conversacion: '#2563eb', cotizado: '#b45309', por_cerrar: '#7c3aed', ganado: '#15803d', perdido: '#b91c1c' };

export function ChipEtapa({ etapa }) {
  const e = ETAPAS.find((x) => x.id === etapa);
  return <span className="gs-chip" style={{ color: COLORES[etapa] ?? '#444', background: `${COLORES[etapa] ?? '#444'}1a` }}>{e?.rotulo ?? etapa}</span>;
}

export const iniciales = (n) => String(n ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
