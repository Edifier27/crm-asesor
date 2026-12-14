import { createClient } from '@/lib/supabase/server';
import Cotizar from './Cotizar';

export const metadata = { title: 'Gestión · Cotizar' };
export const dynamic = 'force-dynamic';

export default async function PaginaCotizar({ searchParams }) {
  const { c } = await searchParams;
  const supabase = await createClient();
  const { data: contacto } = /^[0-9a-f-]{36}$/i.test(c ?? '')
    ? await supabase.from('gestion_contactos').select('id, nombre, telefono, zona, integrantes, situacion').eq('id', c).maybeSingle()
    : { data: null };
  return <Cotizar contacto={contacto} />;
}
