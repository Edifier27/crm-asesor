import { createClient } from '@/lib/supabase/server';
import Hoy from './Hoy';

export const metadata = { title: 'Gestión · Hoy' };
export const dynamic = 'force-dynamic';

export default async function PaginaHoy() {
  const supabase = await createClient();
  const [{ data: agenda }, { data: nuevos }] = await Promise.all([
    supabase.from('gestion_agenda').select('id, cuando, mensaje, contacto:gestion_contactos(id, nombre, telefono, etapa, notas)').eq('estado', 'pendiente').order('cuando').limit(500),
    supabase.from('gestion_contactos').select('id, nombre, telefono, etapa, creado_at').eq('etapa', 'nuevo').eq('no_escribir', false).is('ultimo_contacto', null).order('creado_at', { ascending: false }).limit(30)
  ]);
  return <Hoy agenda={agenda ?? []} nuevos={nuevos ?? []} ahoraInicial={Date.now()} />;
}
