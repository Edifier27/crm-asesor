-- 0086: "Gestión" (Darío, 14-dic-2026): un CRM liviano para trabajar al lado de WhatsApp Web, sin IA. Cada asesor
-- guarda sus contactos, los agrupa, programa a quién escribirle (y con qué mensaje) y hace campañas manuales de a 30
-- por día. NADA se manda solo: el mensaje queda preparado y el asesor lo envía con un clic.
-- Son tablas nuevas y separadas del CRM (contactos, conversaciones, etc.): no toca nada de lo que ya anda.
-- Cada cuenta ve solo lo suyo (RLS). Se puede correr más de una vez.

-- ---------- Contactos ----------
create table if not exists public.gestion_contactos (
  id uuid primary key default gen_random_uuid(),
  cuenta uuid not null references public.perfiles (id),
  telefono text not null,                 -- normalizado (549…): sale de lib/telefono.js
  nombre text,
  integrantes jsonb not null default '[]', -- [{ parentesco: 'titular'|'conyuge'|'hijo', edad: 34 }]
  zona text,
  situacion text,
  etapa text not null default 'nuevo' check (etapa in ('nuevo', 'en_conversacion', 'cotizado', 'por_cerrar', 'ganado', 'perdido')),
  notas text,
  contesto boolean,                        -- null = sin dato; lo marca el asesor
  no_escribir boolean not null default false,
  ultimo_contacto timestamptz,
  origen text,
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now(),
  unique (cuenta, telefono)
);
create index if not exists gestion_contactos_cuenta_idx on public.gestion_contactos (cuenta, etapa);

-- ---------- Agenda: a quién escribirle y cuándo (con o sin mensaje preparado) ----------
create table if not exists public.gestion_agenda (
  id uuid primary key default gen_random_uuid(),
  cuenta uuid not null references public.perfiles (id),
  contacto_id uuid not null references public.gestion_contactos (id) on delete cascade,
  cuando timestamptz not null,
  mensaje text,                            -- si tiene, queda listo para enviar con un clic (puede llevar {nombre})
  estado text not null default 'pendiente' check (estado in ('pendiente', 'hecho', 'cancelado')),
  creado_at timestamptz not null default now(),
  hecho_at timestamptz
);
create index if not exists gestion_agenda_cuenta_idx on public.gestion_agenda (cuenta, estado, cuando);

-- ---------- Campaña manual: textos y tope diario (una por cuenta) y registro de lo enviado ----------
create table if not exists public.gestion_config (
  cuenta uuid primary key references public.perfiles (id),
  variantes text[] not null default '{}',
  tope_diario int not null default 30 check (tope_diario between 1 and 200),
  pausa_seg int not null default 45 check (pausa_seg between 0 and 600)
);

create table if not exists public.gestion_envios (
  id uuid primary key default gen_random_uuid(),
  cuenta uuid not null references public.perfiles (id),
  contacto_id uuid not null references public.gestion_contactos (id) on delete cascade,
  grupo text,
  variante int,
  enviado_at timestamptz not null default now()
);
create index if not exists gestion_envios_cuenta_idx on public.gestion_envios (cuenta, enviado_at);

-- ---------- Cada uno lo suyo ----------
do $$
declare t text;
begin
  foreach t in array array['gestion_contactos', 'gestion_agenda', 'gestion_config', 'gestion_envios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "cada uno lo suyo" on public.%I', t);
    execute format('create policy "cada uno lo suyo" on public.%I for all to authenticated using (public.es_miembro() and cuenta = auth.uid()) with check (public.es_miembro() and cuenta = auth.uid())', t);
    execute format('drop trigger if exists fijar_cuenta on public.%I', t);
    execute format('create trigger fijar_cuenta before insert on public.%I for each row execute function public.fijar_cuenta_propia()', t);
  end loop;
end $$;
