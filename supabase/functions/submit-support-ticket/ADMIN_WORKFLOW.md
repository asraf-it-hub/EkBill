# EkBill support-ticket admin workflow

The public website can submit tickets, but it cannot read or modify them. The
`support_tickets` table has RLS enabled and access is revoked from `anon` and
`authenticated`; only the server-side service-role function can write tickets.
This prevents ticket records from being exposed to website visitors or app
users.

For the current owner-only workflow, open the Supabase Dashboard for the EkBill
project and use **Table Editor → public → support_tickets**. The Dashboard is
already protected by the project owner's Supabase login. From there you can:

- view and search tickets by ticket number, email, category, or date;
- update `status` to `open`, `in_progress`, `resolved`, or `closed`;
- copy the customer's email and ticket number for a response from your normal
  support mailbox.

For a controlled status update in the SQL Editor, use a specific ticket number:

```sql
update public.support_tickets
set status = 'in_progress'
where ticket_number = 'EKB-YYYYMMDD-0001';
```

Do not grant `select`, `update`, or `delete` on this table to `anon` or
`authenticated`, and do not expose the service-role key in the website or app.

This workflow is sufficient for the current support volume. A separate private
admin dashboard is only needed later if you require assignment, threaded
replies, internal notes, or a customer-facing ticket-status portal.
