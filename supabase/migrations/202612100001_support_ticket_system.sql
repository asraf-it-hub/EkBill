-- Public support-ticket intake is handled by the submit-support-ticket Edge
-- Function. The tables intentionally have no anon/authenticated policies;
-- only the service-role client used by that function can write or read them.

create sequence if not exists public.support_ticket_number_seq;

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text not null unique default (
    'EKB-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' ||
    lpad(nextval('public.support_ticket_number_seq')::text, 4, '0')
  ),
  submission_key uuid not null unique,
  name text not null,
  email text not null,
  category text not null check (category in (
    'account_login',
    'app_issues_bugs',
    'data_sync',
    'invoice_billing',
    'feature_request',
    'security_privacy',
    'general_support',
    'other'
  )),
  subject text not null,
  description text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists support_tickets_created_at_idx
  on public.support_tickets (created_at desc);
create index if not exists support_tickets_email_created_at_idx
  on public.support_tickets (email, created_at desc);

alter table public.support_tickets enable row level security;
revoke all on table public.support_tickets from anon, authenticated;
revoke all on sequence public.support_ticket_number_seq from anon, authenticated;

create table if not exists public.support_ticket_rate_limits (
  rate_key text primary key,
  window_started_at timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0)
);

alter table public.support_ticket_rate_limits enable row level security;
revoke all on table public.support_ticket_rate_limits from anon, authenticated;

create or replace function public.consume_support_ticket_rate_limit(
  p_rate_key text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.support_ticket_rate_limits%rowtype;
begin
  if p_rate_key is null or length(p_rate_key) < 8
     or p_limit < 1 or p_window_seconds < 1 then
    return false;
  end if;

  -- Materialize the key before locking so two first-time requests cannot race
  -- into duplicate-key errors on the initial insert.
  insert into public.support_ticket_rate_limits(rate_key, window_started_at, request_count)
  values (p_rate_key, v_now, 0)
  on conflict (rate_key) do nothing;

  select * into v_row
  from public.support_ticket_rate_limits
  where rate_key = p_rate_key
  for update;

  if v_now >= v_row.window_started_at + make_interval(secs => p_window_seconds) then
    update public.support_ticket_rate_limits
    set window_started_at = v_now,
        request_count = 1
    where rate_key = p_rate_key;
    return true;
  end if;

  if v_row.request_count >= p_limit then
    return false;
  end if;

  update public.support_ticket_rate_limits
  set request_count = request_count + 1
  where rate_key = p_rate_key;
  return true;
end;
$$;

revoke all on function public.consume_support_ticket_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_support_ticket_rate_limit(text, integer, integer)
  to service_role;

create or replace function public.set_support_ticket_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists support_tickets_set_updated_at on public.support_tickets;
create trigger support_tickets_set_updated_at
before update on public.support_tickets
for each row execute function public.set_support_ticket_updated_at();
