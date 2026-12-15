import { createClient } from 'npm:@supabase/supabase-js@2';

const allowedCategories = new Set([
  'account_login',
  'app_issues_bugs',
  'data_sync',
  'invoice_billing',
  'feature_request',
  'security_privacy',
  'general_support',
  'other',
]);

const categoryLabels: Record<string, string> = {
  account_login: 'Account & Login',
  app_issues_bugs: 'App Issues / Bugs',
  data_sync: 'Data Sync',
  invoice_billing: 'Invoice / Billing',
  feature_request: 'Feature Request',
  security_privacy: 'Security & Privacy',
  general_support: 'General Support',
  other: 'Other',
};

const allowedOrigins = new Set(
  (Deno.env.get('ALLOWED_ORIGINS') ?? 'https://ekbill.pages.dev,http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

const corsHeaders = (origin: string | null) => ({
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  ...(origin && allowedOrigins.has(origin)
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
    : {}),
});

const reply = (body: unknown, status = 200, origin: string | null = null) => new Response(
  status === 204 ? null : JSON.stringify(body),
  { status, headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' } },
);

const text = (value: unknown, maxLength: number) => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned && cleaned.length <= maxLength ? cleaned : null;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

function getClientIp(request: Request) {
  return request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
}

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin');
  if (origin && !allowedOrigins.has(origin)) {
    return reply({ error: 'Origin not allowed.' }, 403, origin);
  }
  if (request.method === 'OPTIONS') return reply({}, 204, origin);
  if (request.method !== 'POST') return reply({ error: 'Request method not allowed.' }, 405, origin);

  const url = Deno.env.get('SUPABASE_URL');
  // New Supabase projects expose named secret keys through
  // SUPABASE_SECRET_KEYS. Keep the legacy fallback for older projects.
  let serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) {
    try {
      serviceKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '').default;
    } catch (_) {
      serviceKey = undefined;
    }
  }
  if (!url || !serviceKey) {
    console.error('Support-ticket function secrets are incomplete.');
    return reply({ error: 'Support is temporarily unavailable. Please try again later.' }, 500, origin);
  }

  let body: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (rawBody.length > 100_000) return reply({ error: 'Your support request is too large.' }, 413, origin);
    body = JSON.parse(rawBody);
  } catch (_) {
    return reply({ error: 'Please send a valid support request.' }, 400, origin);
  }

  const name = text(body.name, 100);
  const email = text(body.email, 254)?.toLowerCase() ?? null;
  const category = text(body.category, 40);
  const subject = text(body.subject, 200);
  const description = text(body.description, 5000);
  const submissionKey = text(body.submissionKey, 36);

  if (!name || !email || !emailPattern.test(email) || !category || !allowedCategories.has(category)
      || !subject || !description || !submissionKey || !uuidPattern.test(submissionKey)) {
    return reply({ error: 'Please check the required fields and try again.' }, 400, origin);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const existing = await admin
    .from('support_tickets')
    .select('ticket_number')
    .eq('submission_key', submissionKey)
    .maybeSingle();
  if (existing.error) {
    console.error('Support-ticket idempotency lookup failed:', existing.error);
    return reply({ error: 'Support is temporarily unavailable. Please try again later.' }, 500, origin);
  }
  if (existing.data?.ticket_number) {
    return reply({ success: true, duplicate: true, ticketNumber: existing.data.ticket_number, notificationSent: false }, 200, origin);
  }

  const emailKey = await sha256(`email:${email}`);
  const ipKey = await sha256(`ip:${getClientIp(request)}`);
  const [emailLimit, ipLimit] = await Promise.all([
    admin.rpc('consume_support_ticket_rate_limit', { p_rate_key: emailKey, p_limit: 5, p_window_seconds: 3600 }),
    admin.rpc('consume_support_ticket_rate_limit', { p_rate_key: ipKey, p_limit: 20, p_window_seconds: 3600 }),
  ]);
  if (emailLimit.error || ipLimit.error) {
    console.error('Support-ticket rate-limit check failed:', emailLimit.error ?? ipLimit.error);
    return reply({ error: 'Support is temporarily unavailable. Please try again later.' }, 500, origin);
  }
  if (emailLimit.data !== true || ipLimit.data !== true) {
    return reply({ error: 'Too many support requests. Please try again later.' }, 429, origin);
  }

  const { data: ticket, error: insertError } = await admin
    .from('support_tickets')
    .insert({ submission_key: submissionKey, name, email, category, subject, description })
    .select('ticket_number, created_at')
    .single();
  if (insertError || !ticket) {
    if (insertError?.code === '23505') {
      const retry = await admin.from('support_tickets').select('ticket_number').eq('submission_key', submissionKey).maybeSingle();
      if (retry.data?.ticket_number) return reply({ success: true, duplicate: true, ticketNumber: retry.data.ticket_number, notificationSent: false }, 200, origin);
    }
    console.error('Support-ticket insert failed:', insertError);
    return reply({ error: 'We could not save your support request. Please try again later.' }, 500, origin);
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  const inbox = Deno.env.get('SUPPORT_INBOX_EMAIL');
  const from = Deno.env.get('RESEND_FROM_EMAIL');
  const supportPageUrl = Deno.env.get('SUPPORT_PAGE_URL') ?? 'https://ekbill.pages.dev/#contact';
  let notificationSent = false;

  if (resendApiKey && inbox && from) {
    const ticketNumber = escapeHtml(ticket.ticket_number);
    const createdAt = escapeHtml(new Date(ticket.created_at).toISOString());
    const emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [inbox],
        reply_to: [email],
        subject: `[EkBill support] ${ticket.ticket_number}: ${subject}`,
        text: `EkBill support ticket ${ticket.ticket_number}\n\nName: ${name}\nEmail: ${email}\nCategory: ${categoryLabels[category]}\nSubject: ${subject}\nSubmitted: ${createdAt}\n\n${description}`,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17231f"><h2 style="color:#0e9c7c">EkBill Support Ticket</h2><p><strong>Ticket:</strong> ${ticketNumber}</p><p><strong>Name:</strong> ${escapeHtml(name)}<br><strong>Email:</strong> ${escapeHtml(email)}<br><strong>Category:</strong> ${escapeHtml(categoryLabels[category])}<br><strong>Subject:</strong> ${escapeHtml(subject)}<br><strong>Submitted:</strong> ${createdAt}</p><hr><p style="white-space:pre-wrap">${escapeHtml(description)}</p><p><a href="${escapeHtml(supportPageUrl)}">Open EkBill support page</a></p></div>`,
      }),
    });
    if (emailResponse.ok) notificationSent = true;
    else console.error('Resend support notification failed:', emailResponse.status, await emailResponse.text());
  } else {
    console.warn('Resend support notification is not configured; ticket was saved.');
  }

  return reply({ success: true, ticketNumber: ticket.ticket_number, notificationSent }, 201, origin);
});
