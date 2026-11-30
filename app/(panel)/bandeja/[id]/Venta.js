'use client';

import { useState, useTransition } from 'react';
import { pesos } from '@/lib/cotizador';
import { fechaCorta } from '@/lib/formato';
import { diasDesde, linkBienvenida, tipoDeModalidad } from '@/lib/venta';
import { cerrarCobro, enviarLinkPago, registrarVenta, sugerirVenta } from './acciones';

/**
 * Venta y cobro del lead.
 * · "Venta hecha": desregulado → Ganado; directo → Falta de cobro (pide DNI y N° de precarga para el link de pago).
 * · "Venta por OB" (Darío, 9-nov-2026): hecha por onboarding; pide DNI, N° de precarga y, si es una inclusión, titular,
 *   incluido y valor. Va directo a la planilla de ventas, sin cargarla a mano.
 * · En Falta de cobro: Enviar link ahora, Pagó ✓ o No pagó.
 */
export default function Venta({ conversacionId, contacto, etapas, onCambio, dniLeido }) {
  const etapa = etapas.find((e) => e.id === contacto.etapa_id)?.nombre;
  const venta = contacto.venta;
  const [abierto, setAbierto] = useState(false);
  const [editandoDatos, setEditandoDatos] = useState(false);
  const [aviso, setAviso] = useState('');
  const [ocupado, iniciar] = useTransition();

  // Tipo propuesto por la última cotización (derivación de aportes = desregulado)
  const ultima = contacto.cotizacion?.enviadas?.find((e) => e.tipo === 'cotizacion');
  const [borrador, setBorrador] = useState({
    tipo: tipoDeModalidad(ultima?.modalidad ?? contacto.cotizacion?.modalidad),
    plan: contacto.plan_cotizado ?? ultima?.planes?.[0]?.plan ?? '',
    monto: contacto.valor ?? ultima?.planes?.[0]?.final ?? '',
    dni: venta?.dni ?? dniLeido ?? '', precarga: venta?.precarga ?? '', onboarding: false,
    esInclusion: false, titular: '', incluido: contacto.nombre ?? '', valorInclusion: ''
  });
  const link = linkBienvenida(borrador.dni, borrador.precarga);
  // Al abrir el formulario, la IA lee la charla y completa plan, cuota y tipo (si no los tocaste vos)
  const [tocado, setTocado] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  async function abrir(onboarding) {
    setBorrador((b) => ({ ...b, onboarding }));
    setAbierto(true);
    if (tocado) return;
    setLeyendo(true);
    const r = await sugerirVenta(conversacionId).catch(() => null);
    setLeyendo(false);
    const s = r?.sugerencia;
    if (!s) return;
    setBorrador((b) => (tocado ? b : { ...b, ...(s.plan ? { plan: s.plan } : {}), ...(s.monto ? { monto: Math.round(s.monto) } : {}), ...(s.tipo ? { tipo: s.tipo } : {}) }));
    setAviso(s.plan ? `La IA completó el plan y la cuota según la charla (${s.plan}). Revisalos.` : '');
  }
  const cambiar = (campos) => { setTocado(true); setBorrador({ ...borrador, ...campos }); };

  const correr = (fn, ok) => iniciar(async () => {
    setAviso('');
    const r = await fn();
    if (r.error) return setAviso(r.error);
    if (r.etapaId || r.venta) onCambio({ ...(r.etapaId ? { etapa_id: r.etapaId } : {}), ...(r.venta ? { venta: r.venta } : {}) });
    setAviso(ok); setAbierto(false); setEditandoDatos(false);
  });

  if (etapa === 'Perdido') return null;

  // Link de pago de Swiss ya guardado en la ficha (llegó el mail "Pago de primera cuota"): se ve en cualquier etapa hasta que paga
  const plata = (m) => (String(m).trim().startsWith('$') ? String(m).trim() : `$ ${String(m).trim()}`);
  const linkGuardado = venta?.link_pago && !venta.pagado_at && etapa !== 'Ganado' ? (
    <div className="link-guardado">
      <span className="bloque-titulo">🔗 Link de pago de Swiss{venta.link_enviado_at ? ` · enviado ${fechaCorta(venta.link_enviado_at)}` : ' · listo para enviar'}</span>
      {(venta.monto_primera_cuota || venta.vence_primera_cuota) && (
        <span className="selector-detalle">
          {venta.monto_primera_cuota ? `Primera cuota ${plata(venta.monto_primera_cuota)}` : ''}{venta.monto_primera_cuota && venta.vence_primera_cuota ? ' · ' : ''}{venta.vence_primera_cuota ? `vence el ${venta.vence_primera_cuota}` : ''}
        </span>
      )}
      <div className="acciones">
        <button type="button" className="boton-secundario"
          onClick={() => navigator.clipboard?.writeText(venta.link_pago).then(() => setAviso('Link copiado'), () => setAviso(venta.link_pago))}>Copiar link</button>
        <a className="boton-secundario boton-link" href={venta.link_pago} target="_blank" rel="noreferrer">Abrir</a>
        {!venta.link_enviado_at && (
          <button type="button" className="boton-primario" disabled={ocupado}
            onClick={() => correr(() => enviarLinkPago(conversacionId, { dni: venta.dni, precarga: venta.precarga }), 'Link enviado. Si en 48 h hábiles no marcás Pagó, vuelve a tu bandeja.')}>Enviar al cliente</button>
        )}
      </div>
    </div>
  ) : null;

  const camposCobro = (
    <div className="campos-dobles">
      <label className="campo"><span>DNI</span>
        <input inputMode="numeric" value={borrador.dni} maxLength={10} placeholder="Sin puntos"
          onChange={(e) => setBorrador({ ...borrador, dni: e.target.value.replace(/\D/g, '') })} /></label>
      <label className="campo"><span>N° de precarga</span>
        <input inputMode="numeric" value={borrador.precarga} maxLength={12}
          onChange={(e) => setBorrador({ ...borrador, precarga: e.target.value.replace(/\D/g, '') })} /></label>
    </div>
  );

  // ── Falta de cobro ── (también si se pasó a mano a esta etapa, sin "Venta hecha": ya se puede mandar el link)
  if (etapa === 'Falta de cobro') {
    const venta = contacto.venta ?? {};
    const dias = venta.fecha ? diasDesde(venta.fecha) : null;
    return (
      <>
      {!venta.link_enviado_at && linkGuardado}
      <div className="bloque venta cobro">
        <span className="bloque-titulo">💳 Falta de cobro · {dias === null ? 'mandale el link de pago' : dias === 0 ? 'vendido hoy' : `hace ${dias} día${dias === 1 ? '' : 's'}`}</span>
        <span className="selector-detalle">
          {venta.plan ?? 'Plan'}{venta.monto ? ` · ${pesos(venta.monto)}` : ''} · {venta.link_enviado_at ? `link enviado ${fechaCorta(venta.link_enviado_at)}; si no paga, en 48 h vuelve a tu bandeja` : 'falta mandarle el link de pago'}
        </span>
        {venta.link_enviado_at && !editandoDatos ? (
          <span className="link-pago">
            <a href={venta.link_pago} target="_blank" rel="noreferrer">Link de pago</a> · DNI {venta.dni} · precarga {venta.precarga}
            <button type="button" className="boton-link-texto" onClick={() => setEditandoDatos(true)}>Reenviar / corregir</button>
          </span>
        ) : (
          <>
            {camposCobro}
            {link && <a className="link-pago" href={link} target="_blank" rel="noreferrer">Ver link armado</a>}
          </>
        )}
        <div className="acciones">
          {(!venta.link_enviado_at || editandoDatos) && (
            <button type="button" className="boton-primario" disabled={!link || ocupado}
              onClick={() => correr(() => enviarLinkPago(conversacionId, { dni: borrador.dni, precarga: borrador.precarga }), 'Link enviado. Si en 48 h hábiles no marcás Pagó, vuelve a tu bandeja.')}>
              Enviar link
            </button>
          )}
          <button type="button" className="boton-secundario exito" disabled={ocupado}
            onClick={() => correr(() => cerrarCobro(conversacionId, true), '¡Venta ganada!')}>Pagó ✓</button>
          <button type="button" className="boton-secundario peligro" disabled={ocupado}
            onClick={() => confirm('¿Marcar que no pagó? Pasa a Perdido.') && correr(() => cerrarCobro(conversacionId, false), 'Marcado como no abonó')}>No pagó / baja</button>
        </div>
        {aviso && <span className="pp-aviso">{aviso}</span>}
      </div>
      </>
    );
  }

  // ── Ganado ──
  // Ganado sin venta cargada (lo pasó el CRM solo, o fue por OB): se sigue de largo al formulario para dejarla en la planilla
  const ganadoSinVenta = etapa === 'Ganado' && !venta;
  if (etapa === 'Ganado' && !ganadoSinVenta) {
    return venta ? (
      <div className="bloque venta ganada">
        <span className="bloque-titulo">✅ Venta {venta.tipo === 'desregulado' ? 'desregulada' : 'directa'}</span>
        <span className="selector-detalle">{venta.plan ?? ''}{venta.monto ? ` · ${pesos(venta.monto)}` : ''} · {fechaCorta(venta.fecha)}{venta.pagado_at ? ` · pagó ${fechaCorta(venta.pagado_at)}` : ''}</span>
        {venta.impactada_at && (
          <span className="selector-detalle alta-impactada">
            Alta impactada {fechaCorta(venta.impactada_at)}
            {venta.vigencia ? ` · vigencia ${fechaCorta(venta.vigencia)}` : ''}
            {venta.asociado ? <> · <b>Asociado N° {venta.asociado}</b>{' '}
              <button type="button" className="boton-link-texto" onClick={() => navigator.clipboard?.writeText(String(venta.asociado)).catch(() => {})}>Copiar</button></> : ' · sin N° de asociado en el mail'}
          </span>
        )}
      </div>
    ) : null;
  }

  // ── Antes de vender ──
  return (
    <div className="bloque venta">
      {linkGuardado}
      {!abierto ? (
        <div className="acciones">
          {ganadoSinVenta && <span className="selector-detalle">Está en Ganado pero no en la planilla de ventas. Marcá la venta para cargarla.</span>}
          <button type="button" className="boton-primario boton-venta" onClick={() => abrir(false)}>Venta hecha</button>
          <button type="button" className="boton-secundario boton-venta-ov" title="Venta o inclusión hecha por onboarding: va directo a la planilla"
            onClick={() => abrir(true)}>Venta por OB</button>
        </div>
      ) : (
        <div className="venta-form">
          <span className="bloque-titulo">{borrador.onboarding ? 'Venta por onboarding (OB)' : 'Registrar venta'}{leyendo ? ' · la IA está leyendo la charla…' : ''}</span>
          <div className="pp-atajos" role="radiogroup" aria-label="Tipo de venta">
            {[['directo', 'Directo', 'Particular, monotributo, Nordelta: falta que pague'], ['desregulado', 'Desregulado', 'Deriva aportes: ya queda impactado']].map(([v, r, t]) => (
              <button key={v} type="button" role="radio" aria-checked={borrador.tipo === v} title={t}
                className={`chip-filtro${borrador.tipo === v ? ' activo' : ''}`} onClick={() => cambiar({ tipo: v })}>{r}</button>
            ))}
          </div>
          <div className="campos-dobles">
            <label className="campo"><span>Plan</span><input value={borrador.plan} list={`planes-cotizados-${conversacionId}`} onChange={(e) => cambiar({ plan: e.target.value })} />
              {/* Los planes que se le cotizaron: con el plan exacto, la planilla calcula sola la carga BU */}
              <datalist id={`planes-cotizados-${conversacionId}`}>
                {[...new Set((contacto.cotizacion?.enviadas ?? []).filter((e) => e.tipo === 'cotizacion').flatMap((e) => (e.planes ?? []).map((p) => p.plan)).filter(Boolean))]
                  .map((p) => <option key={p} value={p} />)}
              </datalist></label>
            <label className="campo"><span>Cuota</span>
              <span className="campo-pesos"><span>$</span>
                <input inputMode="numeric" value={borrador.monto ? Number(borrador.monto).toLocaleString('es-AR') : ''}
                  onChange={(e) => cambiar({ monto: e.target.value.replace(/\D/g, '') })} /></span>
            </label>
          </div>
          <label className="venta-ov">
            <input type="checkbox" checked={borrador.onboarding} onChange={(e) => setBorrador({ ...borrador, onboarding: e.target.checked })} />
            Hecha por onboarding
          </label>
          {borrador.onboarding && (
            <>
              {camposCobro}
              <label className="venta-ov">
                <input type="checkbox" checked={borrador.esInclusion} onChange={(e) => setBorrador({ ...borrador, esInclusion: e.target.checked })} />
                Es una inclusión (se suma al plan de un afiliado)
              </label>
              {borrador.esInclusion && (
                <div className="campos-dobles">
                  <label className="campo"><span>Titular (nombre y apellido)</span>
                    <input value={borrador.titular} onChange={(e) => setBorrador({ ...borrador, titular: e.target.value })} /></label>
                  <label className="campo"><span>Incluido (nombre y apellido)</span>
                    <input value={borrador.incluido} onChange={(e) => setBorrador({ ...borrador, incluido: e.target.value })} /></label>
                  <label className="campo"><span>Valor de la inclusión</span>
                    <span className="campo-pesos"><span>$</span>
                      <input inputMode="numeric" value={borrador.valorInclusion ? Number(borrador.valorInclusion).toLocaleString('es-AR') : ''}
                        onChange={(e) => setBorrador({ ...borrador, valorInclusion: e.target.value.replace(/\D/g, '') })} /></span></label>
                </div>
              )}
            </>
          )}
          <p className="pp-explicacion">
            {ganadoSinVenta
              ? 'Sigue en "Ganado" y queda cargada en la planilla de ventas como impactada.'
              : borrador.tipo === 'directo'
              ? 'Pasa a "Falta de cobro" y ya te queda en Mis chats para mandarle el link de pago (cargás DNI y N° de precarga). Después, cada 48 h hábiles sin pago te vuelve a aparecer para recordárselo. No sale nada automático.'
              : 'Pasa directo a "Ganado": al derivar aportes ya queda impactado.'}
          </p>
          <div className="acciones">
            <button type="button" className="boton-primario" disabled={ocupado}
              onClick={() => correr(() => registrarVenta(conversacionId, {
                ...borrador, yaGanado: ganadoSinVenta,
                inclusion: borrador.onboarding && borrador.esInclusion ? { titular: borrador.titular, incluido: borrador.incluido, valor: borrador.valorInclusion } : null
              }), `${borrador.onboarding ? 'Venta por OB: ya está en la planilla. ' : ''}${borrador.tipo === 'directo' && !ganadoSinVenta ? 'Pasa a Falta de cobro' : '¡Venta ganada!'}`)}>
              Confirmar venta
            </button>
            <button type="button" className="boton-secundario" onClick={() => setAbierto(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {aviso && <span className="pp-aviso">{aviso}</span>}
    </div>
  );
}
