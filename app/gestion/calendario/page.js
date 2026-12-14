import { createClient } from '@/lib/supabase/server';
import { diaAR, inicioDiaAR, sumarDias } from '@/lib/gestion';
import Calendario from './Calendario';

export const metadata = { title: 'Gestión · Calendario' };
export const dynamic = 'force-dynamic';

export default async function PaginaCalendario({ searchParams }) {
  const { mes } = await searchParams;
  const hoy = diaAR();
  const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(mes ?? '') ? mes : hoy.slice(0, 7);
  const [anio, m] = ym.split('-').map(Number);
  const desde = inicioDiaAR(`${ym}-01`);
  const hasta = inicioDiaAR(sumarDias(`${ym}-${String(new Date(Date.UTC(anio, m, 0)).getUTCDate()).padStart(2, '0')}`, 1));
  const supabase = await createClient();
  const [{ data: agenda }, { data: contactos }] = await Promise.all([
    supabase.from('gestion_agenda').select('id, cuando, mensaje, estado, contacto:gestion_contactos(id, nombre, telefono, etapa)').neq('estado', 'cancelado').gte('cuando', desde.toISOString()).lt('cuando', hasta.toISOString()).order('cuando').limit(1000),
    supabase.from('gestion_contactos').select('id, nombre, telefono').eq('no_escribir', false).order('nombre').limit(1500)
  ]);
  return <Calendario anio={anio} mes0={m - 1} hoy={hoy} agenda={agenda ?? []} contactos={contactos ?? []} />;
}
