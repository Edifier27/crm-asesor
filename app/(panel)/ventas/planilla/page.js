import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { cargaDeLaVenta } from '@/lib/planilla';
import { miembrosDesdeRelevamiento } from '@/lib/cotizador';
import { nombreMes, telefonoLindo } from '@/lib/formato';
import PlanillaVentas from './PlanillaVentas';

export const metadata = { title: 'Planilla de ventas' };

// Formulario de Microsoft donde se informa cada venta (boca de urna): a mano en la planilla (Darío, 16-nov-2026).
// Darío tiene uno nuevo desde el 7-dic-2026; las demás cuentas (Gaby) siguen con el de antes.
const FORMULARIO_CARGA = 'https://forms.office.com/r/76aUFDmHfJ';
const FORMULARIO_POR_CUENTA = { '744ee759-b166-4db6-95ed-6961e7c1c784': 'https://forms.office.com/r/sqBPPk0NSu' };

// Mes actual en Argentina, como 'AAAA-MM'
const mesDeHoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' }).format(new Date());
const siguiente = (mes) => { const [a, m] = mes.split('-').map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`; };

/**
 * Planilla de ventas por mes (Darío, 9-nov-2026; migración 0075): todas las ventas hechas, impactadas o en falta de
 * cobro, con lo que se comisiona. Las del CRM entran solas; las demás se cargan a mano. Cada asesor ve las suyas.
 */
export default async function PaginaPlanilla({ searchParams }) {
  const pedido = (await searchParams)?.mes;
  const mes = /^\d{4}-\d{2}$/.test(pedido ?? '') ? pedido : mesDeHoy();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const formulario = FORMULARIO_POR_CUENTA[user?.id] ?? FORMULARIO_CARGA;
  // Las pestañas filtran por el mes de producción (migración 0076); sin la columna, por la fecha de venta
  const delMes = (campo) => supabase.from('ventas').select('*').gte(campo, `${mes}-01`).lt(campo, `${siguiente(mes)}-01`).order('fecha_venta').order('creado_at');
  let { data: filas, error } = await delMes('mes');
  const conMes = !error;
  if (error) ({ data: filas, error } = await delMes('fecha_venta'));
  if (error) {
    return (
      <div className="pagina">
        <h1>Planilla de ventas</h1>
        <p className="selector-detalle">Falta correr el SQL 0075 (planilla de ventas) en Supabase.</p>
      </div>
    );
  }

  // Inclusiones (migración 0077): titular, persona a incluir y valor; sin las columnas no se ofrecen
  const { error: sinInclusion } = await supabase.from('ventas').select('titular, incluido, valor_inclusion').limit(1);
  const conInclusion = conMes && !sinInclusion;
  // Teléfono del cliente (migración 0078): sin la columna no se muestra
  const { error: sinTelefono } = await supabase.from('ventas').select('telefono').limit(1);
  const conTelefono = !sinTelefono;
  // Cápitas: cuántas personas se afilian en la venta (migración 0079)
  const { error: sinCapitas } = await supabase.from('ventas').select('capitas').limit(1);
  const conCapitas = !sinCapitas;
  // Link de pago (migración 0081): el botón "Enviar link de pago" y el aviso de las 48 h
  const { error: sinLink } = await supabase.from('ventas').select('link_pago').limit(1);
  const conLinkPago = !sinLink;

  // Meses con ventas (para las pestañas) + el actual
  const campoMes = conMes ? 'mes' : 'fecha_venta';
  const { data: fechas } = await supabase.from('ventas').select(campoMes).order(campoMes, { ascending: false }).limit(2000);
  const meses = [...new Set([mesDeHoy(), mes, ...(fechas ?? []).map((f) => String(f[campoMes]).slice(0, 7))])].sort().reverse().slice(0, 12);
  // Para elegir el mes de producción de cada venta: del mes siguiente al actual hacia atrás, un año
  const opcionesMes = [siguiente(mesDeHoy())];
  for (let i = 0; i < 12; i++) { const [a, m] = opcionesMes.at(-1).split('-').map(Number); opcionesMes.push(m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`); }

  // Carga BU que falta (ventas del CRM recién llegadas) y el chat de cada venta
  const conContacto = (filas ?? []).filter((f) => f.contacto_id);
  const ids = conContacto.map((f) => f.contacto_id);
  const [{ data: contactos }, { data: convs }, { data: lista }] = ids.length ? await Promise.all([
    supabase.from('contactos').select('id, telefono, zona, relevamiento, cotizacion').in('id', ids),
    supabase.from('conversaciones').select('id, contacto_id').in('contacto_id', ids),
    supabase.from('listas_precios').select('precios, tope_aportes, aumento').eq('activa', true).maybeSingle()
  ]) : [{ data: [] }, { data: [] }, { data: null }];
  const chatDe = Object.fromEntries((convs ?? []).map((c) => [c.contacto_id, c.id]));
  // Las ventas del CRM toman el teléfono del lead la primera vez que aparecen (después se puede corregir a mano)
  if (conTelefono) {
    for (const f of conContacto) {
      if (f.telefono) continue;
      const tel = telefonoLindo((contactos ?? []).find((c) => c.id === f.contacto_id)?.telefono);
      if (!tel) continue;
      f.telefono = tel;
      await supabase.from('ventas').update({ telefono: tel }).eq('id', f.id);
    }
  }
  // Las ventas del CRM toman las cápitas del grupo relevado en el lead (después se pueden corregir a mano)
  if (conCapitas) {
    for (const f of conContacto) {
      if (f.capitas != null) continue;
      const n = miembrosDesdeRelevamiento((contactos ?? []).find((c) => c.id === f.contacto_id)?.relevamiento?.integrantes ?? []).length;
      if (!n) continue;
      f.capitas = n;
      await supabase.from('ventas').update({ capitas: n }).eq('id', f.id);
    }
  }
  for (const f of conContacto) {
    if (f.carga_bu !== null) continue;
    const valor = cargaDeLaVenta(lista, (contactos ?? []).find((c) => c.id === f.contacto_id), f);
    if (valor === null) continue;
    f.carga_bu = valor;
    await supabase.from('ventas').update({ carga_bu: valor }).eq('id', f.id);
  }

  return (
    <div className="pagina pagina-planilla">
      <div className="tablero-cabecera">
        <h1>Planilla de ventas</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href={formulario} target="_blank" rel="noopener noreferrer" className="boton-primario">Cargar venta (formulario) ↗</a>
          <Link href="/ventas" className="boton-secundario">Tablero semanal</Link>
        </div>
      </div>
      <nav className="pp-atajos" aria-label="Mes de producción">
        {meses.map((m) => (
          <Link key={m} href={`/ventas/planilla?mes=${m}`} className={`chip-filtro${m === mes ? ' activo' : ''}`}>{nombreMes(`${m}-01`)}</Link>
        ))}
      </nav>
      <PlanillaVentas key={mes} mes={mes} conMes={conMes} conInclusion={conInclusion} conTelefono={conTelefono} conCapitas={conCapitas} conLinkPago={conLinkPago} opcionesMes={opcionesMes.map((m) => ({ valor: m, rotulo: nombreMes(`${m}-01`) }))}
        inicial={(filas ?? []).map((f) => ({ ...f, chat: chatDe[f.contacto_id] ?? null }))} />
    </div>
  );
}
