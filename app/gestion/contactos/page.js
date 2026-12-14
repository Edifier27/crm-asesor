import { createClient } from '@/lib/supabase/server';
import Contactos from './Contactos';

export const metadata = { title: 'Gestión · Contactos' };
export const dynamic = 'force-dynamic';

export default async function PaginaContactos() {
  const supabase = await createClient();
  const { data } = await supabase.from('gestion_contactos').select('id, nombre, telefono, etapa, contesto, no_escribir, ultimo_contacto, creado_at').order('creado_at', { ascending: false }).limit(2000);
  return <Contactos contactos={data ?? []} />;
}
