-- WhatsApp QR (Baileys linked-device) worker support. Additive only: no tables, accounts or rows are deleted.
create table if not exists public.whatsapp_worker (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'offline',
  qr_data_url text,
  pairing_code text,
  phone text,
  last_error text,
  command text check (command in ('connect','pair','logout','restart')),
  command_phone text,
  worker_info jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.whatsapp_worker enable row level security;
drop policy if exists owner_all on public.whatsapp_worker;
create policy owner_all on public.whatsapp_worker for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update on public.whatsapp_worker to authenticated;

alter table public.conversations add column if not exists channel text not null default 'meta';
alter table public.conversations add column if not exists wa_jid text;
alter table public.messages add column if not exists channel text not null default 'meta';
create index if not exists messages_outbox_idx on public.messages(user_id, channel, status) where status = 'queued';
