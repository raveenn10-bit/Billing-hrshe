-- Quotation accuracy fix. ADDITIVE ONLY.
alter table public.ai_settings add column if not exists default_advance_pct numeric(5,2) not null default 50 check (default_advance_pct between 0 and 100);
alter table public.crm_profiles add column if not exists pricing jsonb not null default '{}'::jsonb;   -- resolved prices + verbatim mentions
alter table public.crm_profiles add column if not exists price_mentions jsonb not null default '[]'::jsonb;
alter table public.crm_profiles add column if not exists payments jsonb not null default '[]'::jsonb;  -- [{amount,source,verified,verified_at,note}]
alter table public.crm_profiles add column if not exists services jsonb not null default '[]'::jsonb;
alter table public.quotation_drafts add column if not exists idempotency_key text;
alter table public.quotation_drafts add column if not exists conversation_id uuid references public.conversations(id) on delete set null;
alter table public.quotation_drafts add column if not exists price_status text not null default 'needs_confirmation';
create unique index if not exists quotation_drafts_idem_uidx on public.quotation_drafts(profile_id, idempotency_key) where idempotency_key is not null;
-- Outgoing PDF attachments wait here only until the worker delivers them (cleared on ack).
alter table public.messages add column if not exists attachment text;
alter table public.messages add column if not exists attachment_name text;
