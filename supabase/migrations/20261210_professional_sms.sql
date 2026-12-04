alter table public.sms_templates add column if not exists name text;
alter table public.sms_templates add column if not exists category text not null default 'Custom';
alter table public.sms_templates add column if not exists favorite boolean not null default false;
alter table public.sms_templates add column if not exists is_default boolean not null default false;
alter table public.sms_templates add column if not exists created_at timestamptz not null default now();
update public.sms_templates set name=initcap(replace(event_type,'_',' ')) where name is null;
