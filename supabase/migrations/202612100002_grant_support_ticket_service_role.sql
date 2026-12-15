-- The support Edge Function uses the service_role database role. Explicitly
-- grant only the operations required for idempotency, ticket creation, and
-- rate limiting; anonymous and authenticated roles remain blocked by RLS and
-- the existing revokes.

grant usage on schema public to service_role;

grant select, insert, update
  on table public.support_tickets
  to service_role;

grant select, insert, update
  on table public.support_ticket_rate_limits
  to service_role;

grant usage, select
  on sequence public.support_ticket_number_seq
  to service_role;

grant execute on function public.consume_support_ticket_rate_limit(text, integer, integer)
  to service_role;
