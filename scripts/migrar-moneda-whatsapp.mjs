// Pasa la cuenta de WhatsApp (WABA) de una conexión a facturar en otra moneda (dólares), con la API de migración de
// moneda de Meta (https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/change-billing-currency).
// Meta clona la cuenta en la moneda nueva (copia plantillas y usuarios; los números NO se tocan) y, al completar, la
// cuenta nueva pasa a ser la que factura. La vieja queda solo para ver historial y ya no puede mandar mensajes.
// Cada conexión tiene su propia cuenta y su propio token: Darío = WHATSAPP_TOKEN + WHATSAPP_WABA_ID; Gaby = WHATSAPP_TOKEN_GABY y
// su WABA (sale de numeros_whatsapp, o se pasa con --waba=). El token no se imprime nunca. Pasos, en orden:
//
//   1. Mirar (no cambia nada):      node --env-file=.env.local scripts/migrar-moneda-whatsapp.mjs --cuenta=dario
//   2. Iniciar la migración:        ... --cuenta=dario --paso=iniciar --aplicar            (con --credito=<id> si es línea de crédito)
//   3. Ver cómo va (hasta READY_TO_COMPLETE):  ... --cuenta=dario --paso=estado --migracion=<id>
//   4. Cargar la tarjeta en USD A MANO en la cuenta nueva (Business Suite → Facturación) y recién ahí completar:
//                                   ... --cuenta=dario --paso=completar --migracion=<id> --aplicar --tarjeta-cargada
//
// Sin --aplicar, "iniciar" y "completar" solo muestran lo que harían. Para probar contra un servidor falso: META_GRAPH_URL.
import { createRequire } from 'node:module';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const bandera = (n) => process.argv.includes(`--${n}`);

const CUENTA = (arg('cuenta') ?? '').toLowerCase();
if (!/^(dario|gaby)$/.test(CUENTA)) { console.error('Falta --cuenta=dario o --cuenta=gaby'); process.exit(1); }
const PASO = arg('paso') ?? 'mirar';
if (!['mirar', 'iniciar', 'estado', 'completar'].includes(PASO)) { console.error('--paso tiene que ser mirar, iniciar, estado o completar'); process.exit(1); }
const MONEDA = (arg('moneda') ?? 'USD').toUpperCase();
const CREDITO = arg('credito');
const MIGRACION = arg('migracion');
const APLICAR = bandera('aplicar');
const BASE = process.env.META_GRAPH_URL || 'https://graph.facebook.com';
const VERSION = process.env.WHATSAPP_API_VERSION || 'v23.0';
const TOKEN = CUENTA === 'dario' ? process.env.WHATSAPP_TOKEN : process.env.WHATSAPP_TOKEN_GABY;
if (!TOKEN) { console.error(`Falta el token de ${CUENTA} en el entorno (${CUENTA === 'dario' ? 'WHATSAPP_TOKEN' : 'WHATSAPP_TOKEN_GABY'}); corré con --env-file=.env.local`); process.exit(1); }

async function waba() {
  if (arg('waba')) return arg('waba');
  if (CUENTA === 'dario') {
    if (!process.env.WHATSAPP_WABA_ID) throw new Error('Falta WHATSAPP_WABA_ID en el entorno (o pasá --waba=)');
    return process.env.WHATSAPP_WABA_ID;
  }
  const require = createRequire(import.meta.url);
  const { createClient } = require('@supabase/supabase-js');
  const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data } = await s.from('numeros_whatsapp').select('waba_id').eq('conexion', 'GABY').maybeSingle();
  if (!data?.waba_id) throw new Error('No encontré el WABA de Gaby en numeros_whatsapp: pasalo con --waba=');
  return data.waba_id;
}

async function meta(ruta, { metodo = 'GET', cuerpo } = {}) {
  const r = await fetch(`${BASE}/${VERSION}/${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined
  });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = { raw: texto.slice(0, 300) }; }
  if (!r.ok) throw new Error(`Meta respondió ${r.status}: ${json.error?.message ?? json.raw ?? 'sin detalle'}${json.error?.error_user_msg ? ` (${json.error.error_user_msg})` : ''}`);
  return json;
}

const WABA = await waba();
try {
  if (PASO === 'mirar') {
    const c = await meta(`${WABA}?fields=id,name,currency,timezone_id,account_review_status`);
    console.log(`Cuenta de ${CUENTA}: ${c.name ?? '(sin nombre)'} · id ${c.id}`);
    console.log(`Moneda de facturación actual: ${c.currency}`);
    if (c.currency === MONEDA) console.log(`Ya factura en ${MONEDA}: no hace falta migrar. Si el cobro falla, el problema es el medio de pago, no la moneda.`);
    else console.log(`Para pasarla a ${MONEDA}: --paso=iniciar --aplicar (si usás línea de crédito de Meta, sumá --credito=<id>).`);
  }

  if (PASO === 'iniciar') {
    const c = await meta(`${WABA}?fields=id,name,currency`);
    if (c.currency === MONEDA) { console.log(`La cuenta ya factura en ${MONEDA}. No hago nada.`); process.exit(0); }
    console.log(`Voy a clonar la cuenta "${c.name}" (${c.currency}) en ${MONEDA}${CREDITO ? ' con línea de crédito' : ' con tarjeta (se carga a mano después)'}.`);
    console.log('Mientras tanto la cuenta vieja sigue mandando: no se corta nada hasta completar.');
    if (!APLICAR) { console.log('Es una vista previa. Sumá --aplicar para iniciar.'); process.exit(0); }
    const r = await meta(`${WABA}/set_payment_method_migration_intent`, { metodo: 'POST', cuerpo: { currency: MONEDA, ...(CREDITO ? { extended_credit_id: CREDITO } : {}) } });
    console.log(`Migración iniciada. id: ${r.migration_id} · estado: ${r.status}`);
    console.log(`Siguiente: --paso=estado --migracion=${r.migration_id} (hasta READY_TO_COMPLETE).`);
  }

  if (PASO === 'estado') {
    if (!MIGRACION) throw new Error('Falta --migracion=<id>');
    const r = await meta(MIGRACION);
    console.log(`Estado: ${r.status}`);
    if (r.destination_waba) console.log(`Cuenta nueva: ${r.destination_waba.name} · id ${r.destination_waba.id} · moneda ${r.destination_waba.currency}`);
    if (r.status === 'READY_TO_COMPLETE') {
      console.log('Listo. Antes de completar: (1) cargá la tarjeta en USD en la cuenta nueva (Business Suite → Facturación); si usás línea de crédito ya quedó asociada;');
      console.log('(2) mirá que las plantillas y la app estén en la cuenta nueva. Después: --paso=completar --aplicar --tarjeta-cargada.');
    } else if (['FAILED', 'REJECTED', 'FAILED_TO_COMPLETE'].includes(r.status)) console.log('Falló: ', JSON.stringify(r.failure_reasons ?? r));
  }

  if (PASO === 'completar') {
    if (!MIGRACION) throw new Error('Falta --migracion=<id>');
    const e = await meta(MIGRACION);
    if (e.status !== 'READY_TO_COMPLETE') throw new Error(`La migración está en ${e.status}: tiene que estar en READY_TO_COMPLETE para completar.`);
    console.log(`Voy a COMPLETAR: la cuenta nueva (${e.destination_waba?.id}, ${e.destination_waba?.currency}) pasa a facturar y la vieja deja de mandar mensajes.`);
    if (!APLICAR || !bandera('tarjeta-cargada')) { console.log('Vista previa. Para completar sumá --aplicar --tarjeta-cargada (confirma que ya cargaste el medio de pago en la cuenta nueva).'); process.exit(0); }
    const r = await meta(`${MIGRACION}/resume_migration`, { metodo: 'POST' });
    // Meta puede responder 200 con FAILED_TO_COMPLETE: solo COMPLETED confirma
    if (r.status !== 'COMPLETED') { console.error(`NO se completó: ${r.status}`, JSON.stringify(r.failure_reasons ?? {})); process.exit(1); }
    console.log(`COMPLETADA. Cuenta nueva: ${r.cloned_waba_id} (la vieja ${r.waba_id} queda para ver historial).`);
    console.log('\nAhora, para que el CRM siga encontrando las plantillas:');
    if (CUENTA === 'dario') console.log(`  - En Vercel (crm-asesor, Production) cambiá WHATSAPP_WABA_ID=${r.cloned_waba_id} y redeployá.`);
    else console.log(`  - En Supabase: update numeros_whatsapp set waba_id = '${r.cloned_waba_id}' where conexion = 'GABY';`);
    console.log('  - En Asesor IA → Plantillas tocá "Sincronizar" y revisá que estén las aprobadas.');
    console.log('  - Mandá un mensaje de prueba y mirá en Meta que el costo aparezca en la cuenta nueva (en dólares).');
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
