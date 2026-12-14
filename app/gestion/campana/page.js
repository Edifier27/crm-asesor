import { createClient } from '@/lib/supabase/server';
import Campana from './Campana';

export const metadata = { title: 'Gestión · Campaña' };
export const dynamic = 'force-dynamic';

export default async function PaginaCampana() {
  const supabase = await createClient();
  const [{ data: contactos }, { data: cfg }, { data: envios }, { count: total }] = await Promise.all([
    supabase.from('gestion_contactos').select('id, nombre, telefono, etapa, contesto, no_escribir, ultimo_contacto, creado_at').eq('no_escribir', false).not('etapa', 'in', '(ganado,perdido)').limit(5000),
    supabase.from('gestion_config').select('variantes, tope_diario, pausa_seg').maybeSingle(),
    supabase.from('gestion_envios').select('enviado_at').gte('enviado_at', new Date(Date.now() - 36 * 3_600_000).toISOString()),
    supabase.from('gestion_envios').select('id', { count: 'exact', head: true })
  ]);
  return <Campana contactos={contactos ?? []} config={cfg ?? { variantes: [], tope_diario: 30, pausa_seg: 45 }} envios={envios ?? []} totalEnviados={total ?? 0} />;
}
