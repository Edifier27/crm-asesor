// Cuánto espacio de Supabase se usa y cuándo hay que ampliar.
// Plan Pro (contratado el 21-dic-2026): 8 GB de base de datos y 100 GB de archivos. Antes, en el plan Free: 500 MB y 1 GB.
// Se avisa al 70% (planificar) y al 90% (ampliar ya).
export const LIMITES_PLAN = { base: 8 * 1024 ** 3, archivos: 100 * 1024 ** 3 };

export function estadoUso(uso) {
  if (!uso?.medido_at) return { nivel: 'ok', pctBase: 0, pctArchivos: 0 };
  const pctBase = Math.round((uso.base_bytes / LIMITES_PLAN.base) * 100);
  const pctArchivos = Math.round((uso.archivos_bytes / LIMITES_PLAN.archivos) * 100);
  const max = Math.max(pctBase, pctArchivos);
  return { nivel: max >= 90 ? 'urgente' : max >= 70 ? 'atencion' : 'ok', pctBase, pctArchivos, max };
}

export const mb = (bytes) => `${Math.round((bytes ?? 0) / 1024 ** 2)} MB`;

/** Lo llama el cron: mide como mucho una vez por hora. */
export async function medirUso(supabase) {
  const { data } = await supabase.from('uso_sistema').select('medido_at').maybeSingle();
  if (data?.medido_at && Date.now() - new Date(data.medido_at).getTime() < 3_600_000) return false;
  const { error } = await supabase.rpc('medir_uso');
  if (error) throw new Error(error.message);
  return true;
}
