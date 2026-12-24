begin;
create extension if not exists pg_net with schema extensions;
create table public.sms_campaigns (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(char_length(name) between 1 and 120), message text not null check(char_length(message) between 1 and 1000),
 language text not null check(language in ('english','sinhala','singlish')), scheduled_at timestamptz not null,
 units_per_recipient integer not null check(units_per_recipient > 0), created_at timestamptz not null default now()
);
create table public.sms_campaign_recipients (
 id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.sms_campaigns(id) on delete cascade,
 recipient text not null check(recipient ~ '^947[0-9]{8}$'), status text not null default 'pending'
 check(status in ('pending','processing','sent','failed','cancelled','unknown')),
 claimed_at timestamptz, finished_at timestamptz, error_message text, log_id uuid references public.sms_logs(id) on delete set null,
 unique(campaign_id,recipient)
);
create index sms_campaigns_owner_idx on public.sms_campaigns(user_id,created_at desc);
create index sms_campaigns_due_idx on public.sms_campaigns(scheduled_at);
create index sms_campaign_recipients_pending_idx on public.sms_campaign_recipients(campaign_id,status);
alter table public.sms_campaigns enable row level security;
alter table public.sms_campaign_recipients enable row level security;
revoke all on public.sms_campaigns,public.sms_campaign_recipients from public,anon,authenticated;
grant all on public.sms_campaigns,public.sms_campaign_recipients to service_role;

create function public.sms_create_campaign(p_user uuid,p_name text,p_message text,p_language text,p_at timestamptz,p_units integer,p_recipients text[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare cid uuid;
begin
 if cardinality(p_recipients)<1 or cardinality(p_recipients)>500 or p_at<=now() or p_at>now()+interval '365 days' then raise exception 'Invalid schedule or recipient count'; end if;
 insert into public.sms_campaigns(user_id,name,message,language,scheduled_at,units_per_recipient) values(p_user,p_name,p_message,p_language,p_at,p_units) returning id into cid;
 insert into public.sms_campaign_recipients(campaign_id,recipient) select cid,r from (select distinct unnest(p_recipients) r) s;
 return cid;
end $$;
create function public.sms_claim_campaign_recipients()
returns table(id uuid,campaign_id uuid,recipient text,user_id uuid,message text,language text,units_per_recipient integer)
language plpgsql security invoker set search_path='' as $$
begin
 update public.sms_campaign_recipients r set status='unknown',finished_at=now(),error_message='Interrupted dispatch; verify provider before retrying' where r.status='processing' and r.claimed_at<now()-interval '10 minutes';
 update public.sms_campaign_recipients r set status='failed',finished_at=now(),error_message='Schedule expired (over 24 hours late)' from public.sms_campaigns c where r.campaign_id=c.id and r.status='pending' and c.scheduled_at<now()-interval '24 hours';
 return query with picked as (
 select r.id from public.sms_campaign_recipients r join public.sms_campaigns c on c.id=r.campaign_id
 where r.status='pending' and c.scheduled_at<=now() order by c.scheduled_at,r.id limit 50 for update of r skip locked
 ), changed as (
 update public.sms_campaign_recipients r set status='processing',claimed_at=now() from picked where r.id=picked.id returning r.id,r.campaign_id,r.recipient
 ) select ch.id,ch.campaign_id,ch.recipient,c.user_id,c.message,c.language,c.units_per_recipient from changed ch join public.sms_campaigns c on c.id=ch.campaign_id;
end $$;
create function public.sms_reserve_scheduled_log(p_recipient_id uuid,p_hash text,p_sender text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare j record; daily integer; used integer; lid uuid;
begin
 select r.*,c.user_id,c.message,c.language,c.units_per_recipient into j from public.sms_campaign_recipients r join public.sms_campaigns c on c.id=r.campaign_id where r.id=p_recipient_id and r.status='processing' for update of r;
 if not found or j.log_id is not null then raise exception 'Recipient already processed'; end if;
 perform pg_advisory_xact_lock(hashtextextended(j.user_id::text,647219));
 select daily_limit into daily from public.sms_settings where user_id=j.user_id and gateway_enabled;
 if not found then raise exception 'SMS gateway disabled'; end if;
 if exists(select 1 from public.sms_logs where user_id=j.user_id and message_hash=p_hash and status in ('queued','sent','delivered') and created_at>=now()-interval '24 hours') then raise exception 'Duplicate SMS blocked'; end if;
 select coalesce(sum(sms_units),0) into used from public.sms_logs where user_id=j.user_id and status in ('queued','sent','delivered') and created_at>=now()-interval '24 hours';
 if used+j.units_per_recipient>daily then raise exception 'Daily SMS limit reached'; end if;
 insert into public.sms_logs(user_id,recipient,event_type,language,message,message_hash,sender_id,status,sms_units)
 values(j.user_id,j.recipient,'scheduled',j.language,j.message,p_hash,p_sender,'queued',j.units_per_recipient) returning id into lid;
 update public.sms_campaign_recipients set log_id=lid where id=p_recipient_id;
 return lid;
end $$;
revoke all on function public.sms_create_campaign(uuid,text,text,text,timestamptz,integer,text[]),public.sms_claim_campaign_recipients(),public.sms_reserve_scheduled_log(uuid,text,text) from public,anon,authenticated;
grant execute on function public.sms_create_campaign(uuid,text,text,text,timestamptz,integer,text[]),public.sms_claim_campaign_recipients(),public.sms_reserve_scheduled_log(uuid,text,text) to service_role;
-- Authorization lookup uses a digest kept in a private table, not access to Vault for API roles.
create table public.sms_scheduler_state(id integer primary key check(id=1),token_hash text not null,last_run_at timestamptz);
alter table public.sms_scheduler_state enable row level security;
revoke all on public.sms_scheduler_state from public,anon,authenticated;
grant select,update on public.sms_scheduler_state to service_role;
do $$
declare t text := encode(extensions.gen_random_bytes(32),'hex');
begin
 perform vault.create_secret(t,'harsh_apex_sms_scheduler_token');
 insert into public.sms_scheduler_state(id,token_hash) values(1,encode(extensions.digest(t,'sha256'),'hex'));
end $$;
-- The API reads only the hash and never reads Vault.
commit;