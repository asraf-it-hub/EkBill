# Submit Support Ticket

This public Edge Function accepts the website Customer Care form, validates and rate-limits submissions, stores the ticket in `public.support_tickets`, and optionally sends a notification through Resend.

## Deploy

Apply the migration first:

```bash
supabase db push
```

Because this endpoint is intentionally public, deploy it without the Supabase gateway JWT requirement. The function performs its own validation, origin checks, idempotency handling, and rate limiting:

```bash
supabase functions deploy submit-support-ticket --no-verify-jwt
```

Configure secrets in the Supabase project. Replace the placeholder values with the verified support address and the real Resend API key; never commit those values:

```bash
supabase secrets set \
  ALLOWED_ORIGINS=https://ekbill.pages.dev,http://localhost:5173,http://127.0.0.1:5173 \
  RESEND_API_KEY=re_xxxxxxxxx \
  SUPPORT_INBOX_EMAIL=ekbill.support@gmail.com \
  RESEND_FROM_EMAIL="EkBill Support <verified-sender@your-domain.example>" \
  SUPPORT_PAGE_URL=https://ekbill.pages.dev/#contact
```

The sender domain used by `RESEND_FROM_EMAIL` must be verified in Resend. `SUPPORT_INBOX_EMAIL` is the address that receives ticket notifications.

## Security notes

- The website uses only the Supabase URL and publishable/anonymous key. The service-role key and Resend key stay in Edge Function secrets.
- RLS is enabled and no public table policies are created. Tickets can be written only by the Edge Function's service-role client.
- The request has strict field-size and category validation, origin filtering, email/IP rate limits, and a submission UUID for safe retries.
- A ticket is saved before notification delivery is attempted. A Resend failure therefore does not lose the customer's ticket.
- Attachments are intentionally not accepted in this first version; this avoids unsafe file handling while preserving the ticket workflow.
