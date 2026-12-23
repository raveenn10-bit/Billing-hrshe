begin;
create table public.apex_workspace_items (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('task','bug','installment','commission','agreement','handover','support')),
 title text not null check(char_length(title) between 1 and 200), customer text not null default '', document_number text not null default '', project_id uuid,
 assignee text not null default '', due_date date, amount numeric(14,2) check(amount is null or amount>=0),
 status text not null default 'Open' check(status in ('Open','In progress','Completed')),
 notes text not null default '' check(char_length(notes)<=4000), created_at timestamptz not null default now()
);
create index apex_workspace_items_owner_due on public.apex_workspace_items(user_id,due_date);
alter table public.apex_workspace_items enable row level security;
revoke all on public.apex_workspace_items from anon,authenticated;
grant select,insert,update,delete on public.apex_workspace_items to authenticated;
create policy workspace_select on public.apex_workspace_items for select to authenticated using ((select auth.uid())=user_id);
create policy workspace_insert on public.apex_workspace_items for insert to authenticated with check ((select auth.uid())=user_id);
create policy workspace_update on public.apex_workspace_items for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy workspace_delete on public.apex_workspace_items for delete to authenticated using ((select auth.uid())=user_id);

create table public.apex_customer_portals (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 document_number text not null, token_hash text not null unique, expires_at timestamptz not null,
 revoked_at timestamptz, demo_url text, payment_url text, created_at timestamptz not null default now()
);
create index apex_customer_portals_owner on public.apex_customer_portals(user_id,created_at desc);
alter table public.apex_customer_portals enable row level security;
revoke all on public.apex_customer_portals from anon,authenticated;
grant select(id,user_id,document_number,expires_at,revoked_at,demo_url,payment_url,created_at) on public.apex_customer_portals to authenticated;
create policy portal_owner_select on public.apex_customer_portals for select to authenticated using ((select auth.uid())=user_id);

create table public.apex_customer_requests (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 portal_id uuid not null references public.apex_customer_portals(id) on delete cascade,
 document_number text not null, kind text not null check(kind in ('approval','feedback','support','payment_slip')),
 message text not null check(char_length(message) between 1 and 2000),
 attachment text check(attachment is null or char_length(attachment)<=850000),
 status text not null default 'New' check(status in ('New','Reviewed')),
 created_at timestamptz not null default now()
);
create index apex_customer_requests_owner on public.apex_customer_requests(user_id,created_at desc);
alter table public.apex_customer_requests enable row level security;
revoke all on public.apex_customer_requests from anon,authenticated;
grant select,update(status) on public.apex_customer_requests to authenticated;
create policy request_owner_select on public.apex_customer_requests for select to authenticated using ((select auth.uid())=user_id);
create policy request_owner_update on public.apex_customer_requests for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
grant all on public.apex_customer_portals,public.apex_customer_requests to service_role;
create function public.apex_limit_portal_request() returns trigger language plpgsql security invoker set search_path='' as $portal$
declare p record;
begin
 select user_id,document_number,expires_at,revoked_at into p from public.apex_customer_portals where id=new.portal_id for update;
 if not found or p.revoked_at is not null or p.expires_at<=now() or p.user_id<>new.user_id or p.document_number<>new.document_number then raise exception 'Invalid portal'; end if;
 if (select count(*) from public.apex_customer_requests where portal_id=new.portal_id)>=20 then raise exception 'Request limit reached'; end if;
 return new;
end $portal$;
revoke all on function public.apex_limit_portal_request() from public,anon,authenticated;
create trigger apex_portal_request_limit before insert on public.apex_customer_requests for each row execute function public.apex_limit_portal_request();
commit;