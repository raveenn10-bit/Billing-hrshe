-- Conversation intelligence, CRM profiles, quotation drafts. ADDITIVE ONLY: nothing is dropped or deleted.
alter table public.ai_settings add column if not exists analysis_enabled boolean not null default true;
alter table public.ai_settings add column if not exists conversation_analysis boolean not null default true;
alter table public.ai_settings add column if not exists lead_detection boolean not null default true;
alter table public.ai_settings add column if not exists customer_updates boolean not null default true;
alter table public.ai_settings add column if not exists quotation_drafts boolean not null default true;
alter table public.ai_settings add column if not exists voice_analysis boolean not null default true;
alter table public.ai_settings add column if not exists image_analysis boolean not null default true;
alter table public.ai_settings add column if not exists history_analysis boolean not null default false;
alter table public.ai_settings add column if not exists extraction_instructions text not null default '';
-- Background analysis only: automatic replies are permanently disabled.
update public.ai_settings set mode = 'manual' where mode = 'auto';

alter table public.conversations add column if not exists analysis jsonb not null default '{}'::jsonb;
alter table public.conversations add column if not exists analyzed_until timestamptz;
alter table public.conversations add column if not exists analysis_pending boolean not null default false;
alter table public.conversations add column if not exists last_analysis_at timestamptz;
alter table public.conversations add column if not exists ignored boolean not null default false;

create table if not exists public.crm_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone text not null,
  conversation_id uuid references public.conversations(id) on delete set null,
  category text not null default 'Other Services',
  stage text not null default 'New inquiry',
  stage_suggestion text, stage_evidence text,
  lead_score integer not null default 0, interest text not null default 'unknown', intent text,
  quotation_readiness integer not null default 0,
  fields jsonb not null default '{}'::jsonb,        -- {key:{value,confidence,sources,source_type,verified,updated_at}}
  requirements jsonb not null default '[]'::jsonb,
  missing_info jsonb not null default '[]'::jsonb,
  open_questions jsonb not null default '[]'::jsonb,
  summary text, next_action text,
  change_log jsonb not null default '[]'::jsonb,
  last_message_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, phone)
);

create table if not exists public.quotation_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id uuid not null references public.crm_profiles(id) on delete cascade,
  project_key text not null default 'main',
  project_title text not null default 'Project',
  version integer not null default 1,
  status text not null default 'draft' check (status in ('draft','suggested_update','approved','sent','superseded','rejected')),
  data jsonb not null default '{}'::jsonb,
  requirements_hash text,
  created_by text not null default 'ai',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists quotation_drafts_profile_idx on public.quotation_drafts(profile_id, project_key, version desc);

alter table public.follow_ups add column if not exists profile_id uuid references public.crm_profiles(id) on delete cascade;
alter table public.follow_ups add column if not exists kind text not null default 'general';
alter table public.follow_ups add column if not exists recommended_action text;
alter table public.follow_ups add column if not exists source text not null default 'manual';
alter table public.follow_ups add column if not exists updated_at timestamptz not null default now();

alter table public.knowledge_base add column if not exists sort_order integer not null default 0;

alter table public.crm_profiles enable row level security;
alter table public.quotation_drafts enable row level security;
do $$ declare t text; begin
  foreach t in array array['crm_profiles','quotation_drafts'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop; end $$;
