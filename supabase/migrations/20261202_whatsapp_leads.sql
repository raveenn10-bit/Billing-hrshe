-- Run once in the same Supabase project used by Billing Studio.
create table if not exists public.whatsapp_leads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  phone text not null,
  contact_name text not null default 'WhatsApp Lead',
  business_name text not null default '',
  service text not null default '',
  budget_lkr numeric,
  summary text not null default '',
  status text not null default 'new'
    check (status in ('new','contacted','quoted','confirmed','closed')),
  last_message_id text,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, phone)
);
create index if not exists whatsapp_leads_owner_recent_idx
  on public.whatsapp_leads(owner_id, last_message_at desc);
alter table public.whatsapp_leads enable row level security;
drop policy if exists "Leads visible to their owner" on public.whatsapp_leads;
create policy "Leads visible to their owner" on public.whatsapp_leads
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists "Owner may update lead status" on public.whatsapp_leads;
create policy "Owner may update lead status" on public.whatsapp_leads
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
-- Server uses secret service role. Do not expose it to the browser.
