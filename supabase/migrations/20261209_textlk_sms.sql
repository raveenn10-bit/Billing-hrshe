create table if not exists public.sms_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  gateway_enabled boolean not null default true,
  automatic_enabled boolean not null default false,
  sender_id text not null default 'TextLKDemo',
  sender_reference text not null default '6b12cfd4c6bc7',
  custom_sender_id text,
  api_token_ciphertext text,
  low_balance_threshold integer not null default 3 check (low_balance_threshold between 0 and 100000),
  daily_limit integer not null default 20 check (daily_limit between 1 and 10000),
  updated_at timestamptz not null default now()
);

create table if not exists public.sms_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  language text not null check (language in ('english','sinhala','singlish')),
  body text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  unique(user_id,event_type,language)
);

create table if not exists public.sms_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_number text,
  customer_name text,
  recipient text not null,
  event_type text not null,
  language text not null default 'english',
  message text not null,
  message_hash text not null,
  provider_message_id text,
  sender_id text not null,
  status text not null check (status in ('queued','sent','delivered','failed','rejected')),
  sms_units integer not null default 1,
  provider_response jsonb not null default '{}'::jsonb,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists sms_logs_user_created_idx on public.sms_logs(user_id,created_at desc);
create index if not exists sms_logs_dedupe_idx on public.sms_logs(user_id,message_hash,created_at desc);

alter table public.sms_settings enable row level security;
alter table public.sms_templates enable row level security;
alter table public.sms_logs enable row level security;

do $$ declare t text; begin
  foreach t in array array['sms_settings','sms_templates','sms_logs'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to authenticated;
