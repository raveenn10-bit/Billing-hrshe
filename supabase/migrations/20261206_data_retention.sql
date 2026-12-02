-- 14-day CRM data retention. Idempotent. Cleans ONLY this app's database rows (never the WhatsApp app).
-- Never deletes: quotation_drafts, documents (invoices/quotations/PDFs), customers, payment records,
-- or contact details of Won / Converted clients.

alter table public.ai_settings add column if not exists retention_enabled boolean not null default false; -- off until the admin reviews a preview
alter table public.ai_settings add column if not exists retention_days integer not null default 14;
alter table public.ai_settings add column if not exists retention_previewed_at timestamptz;
alter table public.ai_settings add column if not exists last_cleanup_at timestamptz;
alter table public.ai_settings add column if not exists last_cleanup jsonb not null default '{}'::jsonb;
do $$ begin
  alter table public.ai_settings add constraint ai_settings_retention_days_chk check (retention_days between 7 and 365);
exception when duplicate_object then null; end $$;

alter table public.crm_profiles add column if not exists is_won boolean not null default false;      -- explicit Won / Converted only
alter table public.crm_profiles add column if not exists won_at timestamptz;
alter table public.crm_profiles add column if not exists retention_protected boolean not null default false;
alter table public.crm_profiles add column if not exists archived_at timestamptz;                      -- chat + AI data removed, contact kept

create index if not exists conversations_retention_idx on public.conversations(user_id, last_message_at);

-- Why a conversation must be kept (null = may be cleaned).
create or replace function public.crm_retention_hold(p_profile public.crm_profiles)
returns text language sql stable set search_path = public as $$
  select case
    when p_profile.id is null then null
    when p_profile.retention_protected then 'protected by admin'
    when p_profile.stage in ('Quotation ready','Quotation sent','Negotiating') then 'active negotiation (' || p_profile.stage || ')'
    when exists (select 1 from public.quotation_drafts q where q.profile_id = p_profile.id and q.status in ('draft','suggested_update','approved')) then 'pending quotation'
    when exists (select 1 from jsonb_array_elements(coalesce(p_profile.payments,'[]'::jsonb)) e where coalesce((e->>'verified')::boolean,false) = false) then 'unresolved payment claim'
    when exists (select 1 from public.follow_ups f where f.profile_id = p_profile.id and f.status = 'pending' and f.due_at > now() - interval '1 day') then 'pending follow-up'
    when p_profile.stage in ('Confirmed','Advance paid','Project started') and not p_profile.is_won then 'confirmed project not marked Won'
    else null end
$$;

-- Core routine. p_dry_run = true returns the plan without changing anything.
create or replace function public.crm_run_retention(p_user uuid default null, p_dry_run boolean default false, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s record; c record; p public.crm_profiles; hold text; cutoff timestamptz;
  plan jsonb; results jsonb := '[]'::jsonb;
  n_conv int; n_msg int; n_prof int; n_arch int; n_lead int; n_kept int; n_media int; n_logs int; msgs int; has_quotes boolean;
begin
  for s in select a.* from public.ai_settings a
           where (p_user is null or a.user_id = p_user) and (a.retention_enabled or p_dry_run or p_force) loop
    cutoff := now() - make_interval(days => greatest(7, coalesce(s.retention_days, 14)));
    plan := '[]'::jsonb; n_conv := 0; n_msg := 0; n_prof := 0; n_arch := 0; n_lead := 0; n_kept := 0; n_media := 0; n_logs := 0;

    for c in select * from public.conversations where user_id = s.user_id and last_message_at < cutoff order by last_message_at loop
      select * into p from public.crm_profiles where user_id = s.user_id and phone = c.wa_id;
      hold := public.crm_retention_hold(p);
      select count(*) into msgs from public.messages where conversation_id = c.id;
      if hold is not null then
        n_kept := n_kept + 1;
        plan := plan || jsonb_build_object('phone', c.wa_id, 'name', coalesce(p.fields->'name'->>'value', c.customer_name), 'action', 'keep', 'reason', hold, 'messages', msgs, 'last_activity', c.last_message_at, 'profile_id', p.id);
        continue;
      end if;
      has_quotes := p.id is not null and exists (select 1 from public.quotation_drafts q where q.profile_id = p.id);
      plan := plan || jsonb_build_object('phone', c.wa_id, 'name', coalesce(p.fields->'name'->>'value', c.customer_name), 'messages', msgs, 'last_activity', c.last_message_at, 'profile_id', p.id,
        'action', case when p.id is null then 'delete chat' when p.is_won or has_quotes then 'archive: delete chat + AI data, keep contact & quotations' else 'delete lead + chat' end);
      if p_dry_run then continue; end if;

      n_msg := n_msg + msgs; n_conv := n_conv + 1;
      if p.id is not null and (p.is_won or has_quotes) then
        -- Keep only contact details + agreed project details.
        update public.crm_profiles set
          fields = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(fields) as e(k, v)
                    where k in ('name','business_name','email','address','website','requested_service','project_requirements','required_features','agreed_price','advance_percent','delivery_date','additional_services')),
          pricing = jsonb_strip_nulls(jsonb_build_object('final_agreed', pricing->'final_agreed', 'advance_percent', pricing->'advance_percent')),
          price_mentions = '[]'::jsonb, change_log = '[]'::jsonb, missing_info = '[]'::jsonb, open_questions = '[]'::jsonb,
          summary = null, intent = null, next_action = null, stage_suggestion = null, stage_evidence = null,
          requirements = (select coalesce(jsonb_agg(jsonb_build_object('item', r->>'item', 'status', r->>'status')), '[]'::jsonb) from jsonb_array_elements(requirements) r where r->>'status' <> 'removed'),
          services = (select coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'included_free', x->'included_free')), '[]'::jsonb) from jsonb_array_elements(services) x),
          payments = (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(payments) x where coalesce((x->>'verified')::boolean,false)),
          conversation_id = null, archived_at = now(), updated_at = now()
        where id = p.id;
        -- Also keep the contact in the Billing customers list (never overwrites an existing customer).
        if p.is_won and to_regclass('public.customers') is not null then
          begin
            execute 'insert into public.customers (user_id, name, business_name, phone, email, website, address, notes) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing'
              using s.user_id, coalesce(nullif(p.fields->'business_name'->>'value',''), nullif(p.fields->'name'->>'value',''), '+' || p.phone),
                    coalesce(p.fields->'business_name'->>'value',''), '+' || p.phone, coalesce(p.fields->'email'->>'value',''),
                    coalesce(p.fields->'website'->>'value',''), coalesce(p.fields->'address'->>'value',''), 'Won WhatsApp client (CRM archive)';
          exception when others then null; end;
        end if;
        n_arch := n_arch + 1;
      elsif p.id is not null then
        delete from public.crm_profiles where id = p.id;  -- no quotations exist (checked above)
        n_prof := n_prof + 1;
        delete from public.whatsapp_leads where owner_id = s.user_id and phone = c.wa_id and status not in ('confirmed');
        get diagnostics msgs = row_count; n_lead := n_lead + msgs;
      end if;
      -- messages, follow-ups cascade; quotation_drafts.conversation_id → null (quotations kept)
      delete from public.conversations where id = c.id;
    end loop;

    if not p_dry_run then
      -- temporary media: undelivered PDF attachments older than the retention window
      update public.messages set attachment = null where user_id = s.user_id and attachment is not null and created_at < cutoff;
      get diagnostics n_media = row_count;
      delete from public.activity_logs where user_id = s.user_id and created_at < cutoff - interval '76 days'; -- logs kept 90 days
      get diagnostics n_logs = row_count;
      update public.ai_settings set last_cleanup_at = now(), last_cleanup = jsonb_build_object(
        'ran_at', now(), 'retention_days', s.retention_days, 'conversations_deleted', n_conv, 'messages_deleted', n_msg,
        'leads_deleted', n_prof, 'lead_rows_deleted', n_lead, 'clients_archived', n_arch, 'kept_protected', n_kept, 'media_cleared', n_media, 'old_logs_deleted', n_logs)
      where user_id = s.user_id;
      insert into public.activity_logs(user_id, action, details) values (s.user_id, 'data_retention_cleanup', jsonb_build_object('conversations', n_conv, 'messages', n_msg, 'archived', n_arch, 'kept', n_kept));
    else
      update public.ai_settings set retention_previewed_at = now() where user_id = s.user_id;
    end if;
    results := results || jsonb_build_object('user_id', s.user_id, 'cutoff', cutoff, 'dry_run', p_dry_run, 'plan', plan,
      'summary', jsonb_build_object('conversations', n_conv, 'messages', n_msg, 'leads_deleted', n_prof, 'archived', n_arch, 'kept', n_kept));
  end loop;
  return results;
end $$;

create or replace function public.crm_storage_usage(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sched text;
begin
  if to_regclass('cron.job') is not null then
    execute 'select schedule from cron.job where jobname = $1 limit 1' into sched using 'crm-retention-daily';
  end if;
  return jsonb_build_object(
    'conversations', (select count(*) from public.conversations where user_id = p_user),
    'messages', (select count(*) from public.messages where user_id = p_user),
    'message_bytes', (select coalesce(sum(pg_column_size(m.*)), 0) from public.messages m where user_id = p_user),
    'profiles', (select count(*) from public.crm_profiles where user_id = p_user),
    'won_clients', (select count(*) from public.crm_profiles where user_id = p_user and is_won),
    'protected', (select count(*) from public.crm_profiles where user_id = p_user and retention_protected),
    'quotations', (select count(*) from public.quotation_drafts where user_id = p_user),
    'pending_media', (select count(*) from public.messages where user_id = p_user and attachment is not null),
    'oldest_activity', (select min(last_message_at) from public.conversations where user_id = p_user),
    'schedule', sched);
end $$;

-- Server-side only (called by Vercel with the service role, scoped to the signed-in owner, or by pg_cron).
revoke all on function public.crm_run_retention(uuid, boolean, boolean) from public;
revoke all on function public.crm_storage_usage(uuid) from public;
revoke all on function public.crm_retention_hold(public.crm_profiles) from public;
do $$ begin
  grant execute on function public.crm_run_retention(uuid, boolean, boolean) to service_role;
  grant execute on function public.crm_storage_usage(uuid) to service_role;
exception when undefined_object then null; end $$;

-- Daily schedule with pg_cron (free on Supabase). 20:15 UTC = 01:45 Sri Lanka time.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'crm-retention-daily';
  perform cron.schedule('crm-retention-daily', '15 20 * * *', 'select public.crm_run_retention(null, false)');
exception when others then
  raise notice 'pg_cron not available (%). Enable it in Supabase > Database > Extensions and re-run this migration; the worker heartbeat fallback will run cleanup daily meanwhile.', sqlerrm;
end $$;
