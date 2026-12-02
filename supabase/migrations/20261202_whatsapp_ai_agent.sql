create extension if not exists pgcrypto;

create table if not exists public.ai_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null default 'approval' check (mode in ('manual','approval','auto')),
  emergency_stop boolean not null default false,
  provider text not null default 'gemini',
  model text,
  daily_limit_usd numeric(10,2) not null default 0,
  daily_request_limit integer not null default 100 check (daily_request_limit between 1 and 5000),
  system_instructions text not null default 'Be a professional Harsh Apex customer service and sales assistant. Reply in the customer language. Never invent prices, discounts, delivery dates, or commitments.',
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_number_id text,
  waba_id text,
  status text not null default 'test',
  last_webhook_at timestamptz,
  diagnostic jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  wa_id text not null, customer_name text, status text not null default 'open', lead_status text not null default 'new',
  ai_enabled boolean not null default true, human_takeover boolean not null default false, summary text,
  last_message_at timestamptz not null default now(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(user_id, wa_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade, external_message_id text unique,
  direction text not null check (direction in ('inbound','outbound')), message_type text not null default 'text',
  body text, media_id text, status text not null default 'received', ai_suggestion text,
  metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);

create table if not exists public.knowledge_base (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  category text not null default 'general', title text not null, content text not null, approved_price numeric(12,2),
  active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade, due_at timestamptz not null,
  status text not null default 'pending', note text, created_at timestamptz not null default now()
);

create table if not exists public.ai_usage (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null, model text, input_tokens integer not null default 0, output_tokens integer not null default 0,
  estimated_cost_usd numeric(12,6) not null default 0, created_at timestamptz not null default now()
);

create table if not exists public.activity_logs (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade,
  action text not null, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);

create index if not exists conversations_user_last_idx on public.conversations(user_id, last_message_at desc);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at);
create index if not exists follow_ups_user_due_idx on public.follow_ups(user_id, due_at);

alter table public.ai_settings enable row level security; alter table public.whatsapp_connections enable row level security;
alter table public.conversations enable row level security; alter table public.messages enable row level security;
alter table public.knowledge_base enable row level security; alter table public.follow_ups enable row level security;
alter table public.ai_usage enable row level security; alter table public.activity_logs enable row level security;

do $$
declare t text;
begin
  foreach t in array array['ai_settings','whatsapp_connections','conversations','messages','knowledge_base','follow_ups','ai_usage','activity_logs'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to authenticated;
