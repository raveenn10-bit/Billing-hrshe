-- Production scheduler: wakes only for due SMS or a periodic heartbeat.
select cron.schedule('harsh-apex-scheduled-sms','* * * * *',$job$
  select net.http_post(
    url:='https://harsh-apex-billing.vercel.app/api/sms-schedule/run',
    headers:=jsonb_build_object('Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='harsh_apex_sms_scheduler_token'),'Content-Type','application/json'),
    body:='{}'::jsonb,
    timeout_milliseconds:=240000
  )
  where exists(select 1 from public.sms_campaigns c join public.sms_campaign_recipients r on r.campaign_id=c.id where c.scheduled_at<=now() and r.status='pending')
     or exists(select 1 from public.sms_campaign_recipients where status='processing' and claimed_at<now()-interval '10 minutes')
     or exists(select 1 from public.sms_scheduler_state where id=1 and (last_run_at is null or last_run_at<now()-interval '15 minutes'));
$job$);
