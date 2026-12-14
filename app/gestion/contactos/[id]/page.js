import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import Ficha from './Ficha';

export const metadata = { title: 'Gestión · Ficha' };
export const dynamic = 'force-dynamic';

export default async function PaginaFicha({ params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: contacto }, { data: agenda }] = await Promise.all([
    supabase.from('gestion_contactos').select('*').eq('id', id).maybeSingle(),
    supabase.from('gestion_agenda').select('id, cuando, mensaje, estado').eq('contacto_id', id).in('estado', ['pendiente']).order('cuando')
  ]);
  if (!contacto) notFound();
  return <Ficha contacto={contacto} agenda={agenda ?? []} />;
}
