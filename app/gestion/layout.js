import { createClient, usuarioActual } from '@/lib/supabase/server';
import Link from 'next/link';
import MenuGestion from './MenuGestion';
import Alarmas from './Alarmas';
import './gestion.css';

export const metadata = { title: 'Gestión' };

/**
 * Gestión (14-dic-2026): CRM liviano para trabajar al lado de WhatsApp Web, sin IA. Los contactos, la agenda y las
 * campañas son de cada cuenta. Nada se manda solo: el mensaje queda preparado y el asesor lo envía.
 */
export default async function LayoutGestion({ children }) {
  const supabase = await createClient();
  const user = await usuarioActual(supabase);
  const { data: perfil } = user ? await supabase.from('perfiles').select('nombre').eq('id', user.id).maybeSingle() : { data: null };
  const nombre = (perfil?.nombre ?? user?.email ?? '').trim().split(/\s+/)[0];
  return (
    <div className="gs">
      <header className="gs-cab">
        <div className="gs-marca"><span className="gs-punto" />Gestión{nombre ? <small> · {nombre}</small> : null}</div>
        <span className="gs-tag">sin IA · manual</span>
      </header>
      <MenuGestion />
      <Alarmas />
      <main className="gs-main">{children}</main>
      <footer className="gs-pie"><Link href="/bandeja">Ir a AsesorCRM</Link></footer>
    </div>
  );
}
