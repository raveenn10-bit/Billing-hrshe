-- Additive knowledge-learning and zero-cost protection schema.
alter table public.ai_settings add column if not exists auto_learning boolean not null default false;
alter table public.ai_settings add column if not exists free_tier_protection boolean not null default true;
alter table public.ai_settings add column if not exists daily_token_limit integer not null default 100000;
alter table public.ai_settings add column if not exists background_request_limit integer not null default 20;
alter table public.ai_settings add column if not exists reply_reserve_percent integer not null default 40;
alter table public.ai_settings add column if not exists historical_learning_approved boolean not null default false;
alter table public.ai_settings add column if not exists learning_paused boolean not null default false;
alter table public.ai_settings add column if not exists last_learning_at timestamptz;
alter table public.ai_settings add column if not exists last_ai_error text;

alter table public.ai_usage add column if not exists request_kind text not null default 'customer_reply';
alter table public.ai_usage add column if not exists cache_hit boolean not null default false;
alter table public.ai_usage add column if not exists api_avoided boolean not null default false;

-- Safe implementation default: no automatic customer messages and no queued auto replies.
update public.ai_settings set mode = 'manual' where mode = 'auto';
update public.messages set status = 'cancelled' where status = 'queued' and metadata->>'source' = 'ai-auto';

create table if not exists public.knowledge_learning_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null default 'whatsapp' check (source_type in ('whatsapp','txt_import','continuous')),
  source_hash text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued','processing','paused','completed','failed','cancelled')),
  processed_count integer not null default 0, total_count integer not null default 0,
  last_error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(user_id, source_hash)
);

create table if not exists public.knowledge_candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  queue_id uuid references public.knowledge_learning_queue(id) on delete set null,
  category text not null default 'FAQ', title text not null, content text not null,
  approved_price numeric(12,2), knowledge_kind text not null default 'business_fact',
  offer_expires_at date, customer_specific boolean not null default false,
  source_message_ids jsonb not null default '[]'::jsonb,
  source_excerpt text, source_role text not null default 'owner_reply',
  confidence numeric(4,3) not null default 0.5,
  content_hash text not null,
  conflict_note text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(user_id, content_hash)
);

create table if not exists public.ai_response_cache (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  message_hash text not null, knowledge_hash text not null default '', response jsonb not null,
  hit_count integer not null default 0, created_at timestamptz not null default now(), last_used_at timestamptz not null default now(),
  unique(user_id, message_hash, knowledge_hash)
);

create table if not exists public.knowledge_learning_checkpoints (
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  last_message_at timestamptz, last_message_hash text, updated_at timestamptz not null default now(),
  primary key(user_id, conversation_id)
);

create index if not exists knowledge_candidates_review_idx on public.knowledge_candidates(user_id,status,created_at desc);
create index if not exists knowledge_queue_status_idx on public.knowledge_learning_queue(user_id,status,created_at);
create index if not exists ai_usage_daily_kind_idx on public.ai_usage(user_id,created_at,request_kind);

alter table public.knowledge_learning_queue enable row level security;
alter table public.knowledge_candidates enable row level security;
alter table public.ai_response_cache enable row level security;
alter table public.knowledge_learning_checkpoints enable row level security;
do $$ declare t text; begin
  foreach t in array array['knowledge_learning_queue','knowledge_candidates','ai_response_cache','knowledge_learning_checkpoints'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
