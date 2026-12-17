import { createClient } from '@/lib/supabase/server';
import { traerLista } from '@/lib/consultas';
import { armarMiDia } from '@/lib/mi-dia';
import MiDia from './MiDia';

export const metadata = { title: 'Mi día' };

/**
 * Mi día (Darío, 26-nov-2026): lo que hay que hacer ahora, de todos lados en una pantalla: mensajes que no salieron o sin
 * teléfono válido, chats que te esperan, lo programado para hoy y las ventas que faltan cobrar. Cada asesor ve lo suyo.
 */
export default async function PaginaMiDia() {
  const supabase = await createClient();
  const desde = new Date(Date.now() - 75 * 86_400_000).toISOString().slice(0, 10);
  // Lo programado para hoy o ya vencido se pide aparte: la lista general trae solo los 300 chats más recientes y un
  // seguimiento vencido de un chat viejo quedaba afuera (Darío, 17-dic-2026: "puede ser que tenga chats vencidos y no aparezcan")
  const finDeHoy = new Date(Date.now() + 86_400_000).toISOString();
  const [{ data: recientes }, { data: programados }, { data: ventas }] = await Promise.all([
    traerLista(supabase),
    traerLista(supabase, (q) => q.not('seguimiento_at', 'is', null).lte('seguimiento_at', finDeHoy).is('archivada_at', null).limit(500)),
    // Sin la planilla de ventas (migración 0075) o con un error, Mi día sigue andando con el resto
    supabase.from('ventas').select('id, nombre, plan, estado, fecha_venta, vigencia, contacto_id, carga_bu').gte('fecha_venta', desde).order('fecha_venta').limit(1000)
  ]);
  const vistos = new Set((recientes ?? []).map((c) => c.id));
  const lista = [...(recientes ?? []), ...(programados ?? []).filter((c) => !vistos.has(c.id))];
  const ahora = Date.now();
  return <MiDia datos={armarMiDia({ lista, ventas: ventas ?? [], ahora })} ahora={ahora} />;
}
