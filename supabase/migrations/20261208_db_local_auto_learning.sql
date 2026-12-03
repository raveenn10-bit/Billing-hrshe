-- Zero-API fallback: learn deterministic business facts inside Postgres from owner replies.
create or replace function public.local_learn_owner_message(p_id uuid,p_user uuid,p_body text,p_metadata jsonb default '{}'::jsonb) returns void language plpgsql security definer set search_path=public as $$
declare v text:=trim(coalesce(p_body,'')); c text; k text; t text; h text; r text:=case when coalesce(p_metadata->>'source','') ~* '(ai|auto|gemini|meta)' then 'ai_reply' else 'owner_reply' end;
begin
 if length(v)<10 or v ~* '(password|passcode|otp|api[ _-]?key|secret|bank account|card number)' then return; end if;
 if v !~* '(website|e.?commerce|pos|erp|software|logo|design|hosting|seo|bot|automation|advance|payment|delivery|warranty|free|included|http)' then return; end if;
 c:=case when v ~* 'advance' then 'Advance payment policy' when v ~* 'hosting' then 'Hosting offer' when v ~* 'seo' then 'SEO offer' when v ~* '(delivery|warranty)' then 'Delivery timeline' when v ~* 'https?://' then 'Portfolio link' when v ~* '(rs\.?|lkr)[[:space:]]*[0-9]' then case when v ~* '(offer|discount|christmas|special)' then 'Discount' else 'Approved price' end else 'Service package' end;
 k:=case when c='Discount' then 'temporary_offer' when c='Approved price' then 'standard_price' when c='Portfolio link' then 'portfolio' else 'business_fact' end;
 t:=left(c||' learned from owner reply',160); h:=md5(c||'|'||lower(regexp_replace(v,'[[:space:]]+',' ','g')));
 insert into public.knowledge_candidates(user_id,category,title,content,knowledge_kind,customer_specific,source_message_ids,source_excerpt,source_role,confidence,content_hash,status)
 values(p_user,c,t,left(v,2000),k,v ~* '(for you|client)',jsonb_build_array(p_id),left(v,500),r,case when r='ai_reply' then .50 else .88 end,h,'pending') on conflict(user_id,content_hash) do nothing;
 update public.ai_settings set last_learning_at=now() where user_id=p_user;
end $$;
create or replace function public.trg_local_learn_owner_message() returns trigger language plpgsql security definer set search_path=public as $$ begin
 if new.direction='outbound' and exists(select 1 from public.ai_settings s where s.user_id=new.user_id and s.auto_learning and not s.learning_paused and not s.emergency_stop) then perform public.local_learn_owner_message(new.id,new.user_id,new.body,new.metadata);end if;return new;
end $$;
drop trigger if exists messages_local_auto_learning on public.messages;
create trigger messages_local_auto_learning after insert or update of body,metadata on public.messages for each row execute function public.trg_local_learn_owner_message();
-- Existing messages are backfilled during deployment/administration in small batches to avoid API use.