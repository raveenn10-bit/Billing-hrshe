# WhatsApp CRM Webhook Setup

This branch adds a webhook and a new lead table. It does not automatically connect your WhatsApp Business app. Existing invoices and customers are not modified.

## 1. Database

Run the SQL in supabase/migrations/20261202_whatsapp_leads.sql in your EXISTING Supabase project's SQL editor.

## 2. Required server-side environment variables

Configure in your deployment settings (Vercel recommended), then redeploy:

- WHATSAPP_VERIFY_TOKEN: generate your own long random secret and use exactly the same value in Meta's Verify token input.
- META_APP_SECRET: from Meta App Settings > Basic (different from API Access Token).
- WHATSAPP_PHONE_NUMBER_ID: test phone number ID for sandbox testing. Replace with the verified real phone number ID only after safe Cloud API / Coexistence onboarding.
- SUPABASE_SERVICE_ROLE_KEY: existing Supabase project's secret service role key.
- CRM_OWNER_USER_ID: Supabase Auth > Users > owner's UUID.
- NEXT_PUBLIC_SUPABASE_URL: already configured for Billing Studio.
- Optional GEMINI_API_KEY and GEMINI_MODEL: enable AI-based Sinhala / Singlish / English lead classification (default model: gemini-2.5-flash). Without working Gemini credentials the system only accepts clear keyword-based inquiries.

Never put META_APP_SECRET, service role key, verification token, AI key, or API Access Token into NEXT_PUBLIC_ variables, Git commits, or screenshots.

## 3. Meta Configure Webhooks

After deploying the feature to an HTTPS domain, set:

Callback URL: https://YOUR_DEPLOYED_DOMAIN/api/whatsapp/webhook
Verify token: the WHATSAPP_VERIFY_TOKEN value

Leave client certificate off unless mTLS is explicitly configured. Click Verify and save, subscribe to messages, and connect the WhatsApp Business Account to the app. Configure the app for production/publish if Meta requires it to deliver real webhooks.

The endpoint handles GET hub.challenge verification and validates the raw incoming POST body using X-Hub-Signature-256 HMAC and META_APP_SECRET. It only ingests text messages for WHATSAPP_PHONE_NUMBER_ID and only creates/updates leads for qualifying inquiries. It does not send replies or create invoices.

## 4. Existing WhatsApp Business App

The existing +94 number is shown Connected in Meta Business Suite, but that is not proof that Cloud API and the phone app are configured for Coexistence. Do NOT use the generic register / migration option on your current number without verifying eligibility. Use an official supported Embedded Signup Coexistence route / provider when you must retain the phone app. Test number data will not come from the real phone.

## 5. Verify

1. Deploy branch and run SQL migration.
2. Verify Meta webhook callback.
3. Subscribe to messages and test from an authorized WhatsApp testing recipient.
4. Check Supabase public.whatsapp_leads for a web-design service inquiry. Confirm unrelated personal messages are not saved.
5. Sign in to Billing Studio and open the new WhatsApp Leads tab to review, change statuses, open WhatsApp, and create quotations.

The new in-app CRM tab lists leads after the webhook and database are connected. You can also inspect them in the Supabase Table Editor. No real WhatsApp messages are accessible until Meta production access/Coexistence are configured.

---

# Option B: WhatsApp QR / linked device (Android Termux worker)

> **Risk warning:** this uses the unofficial WhatsApp Web protocol (Baileys). It is not approved by Meta, and the number can be restricted or banned — especially for bulk or unsolicited messages. Use it only for replying to customers who contact you. Every reply needs your approval in the dashboard. The official Meta Cloud API (Option A above) remains available and untouched.

Architecture: Tablet (Termux, Baileys) ⇄ HTTPS + HMAC-signed requests ⇄ Vercel `/api/worker/*` ⇄ Supabase (service key stays on Vercel only). Gemini runs on Vercel. Session files on the tablet are AES-256-GCM encrypted.

1. Supabase SQL editor: run `supabase/migrations/20261203_whatsapp_qr_worker.sql` (additive only).
2. Tablet: `cd ~/Billing-hrshe && git pull && cd worker && chmod +x wa.sh && ./wa.sh setup` — copy the printed `WA_WORKER_SECRET`.
3. Vercel → Environment Variables: add `WA_WORKER_SECRET` (and make sure `CRM_OWNER_USER_ID` or `WORKSPACE_OWNER_USER_ID`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` exist). Redeploy.
4. Tablet: `./wa.sh start`. Dashboard → AI Agent → **Connect with QR** (or **Pairing code**). Scan from WhatsApp → Linked devices.
5. Incoming text, voice notes and images (≤3 MB) → Gemini suggestion, transcript, customer extraction and WhatsApp Leads. Approve & send queues the reply; the worker delivers it.

Worker commands: `./wa.sh start | stop | restart | status | logs | qr | pair 94771234567 | update`.
Only live messages received after linking are stored (no chat history import, groups/status ignored). **Disconnect** unlinks the device and removes the local session; CRM data is kept.

---

# Silent AI CRM (Conversation Analysis, Quotations, Knowledge Base)

The existing Meta AI Agent keeps replying to customers. This system **never sends messages**: it analyses business chats in the background and updates the CRM.

1. Run `supabase/migrations/20261204_crm_conversation_intelligence.sql` (additive; also switches any old `auto` mode to `manual`).
2. Fill **Knowledge Base** (packages, approved prices, discounts, hosting/SEO offers, advance policy, timelines, terms). Quotation drafts only use these prices; anything else is flagged "confirm price".
3. **AI Control Center**: toggles, daily limit, extraction instructions, follow-ups, worker heartbeat, Gemini test.
4. **Conversation Analysis**: per-customer summary, extracted fields with confidence + source messages, requirements checklist, stage (financial stages need approval), quotation drafts with versions → Approve → Open A4/PDF → Share via WhatsApp (manual) → Convert to invoice.

Quotation accuracy: prices are taken from the exact chat words and computed in code (`src/lib/crm-money.ts`, `src/lib/quote-math.ts`); the latest mutually agreed price wins; unknown prices are never 0/FREE; amount paid stays 0 unless an admin verifies a payment. Run `20261205_quotation_accuracy.sql`. After pulling, run `./wa.sh update` on the tablet (session is kept) so the worker can send approved PDFs.

Cost control: messages are batched (≈90 s) and analysed incrementally from a cached summary; acknowledgements ("ok", "thanks") skip AI; media is transcribed/described once and discarded; per-day request limit; retry on 429/5xx.
No worker change or re-pairing is required. Test: `npx tsx scripts/test-crm.ts`.

**Limitations (Baileys):** only messages received while the device is linked are available (history sync is off to avoid importing personal chats; enabling it would require re-pairing). Replies typed in the WhatsApp Business app — including Meta AI Agent replies — appear as business (`fromMe`) messages only if WhatsApp mirrors them to linked devices; they cannot be distinguished from manual replies.

---

# Data retention (14 days)

Run `supabase/migrations/20261206_data_retention.sql`. It schedules `crm-retention-daily` with pg_cron (01:45 Sri Lanka time). If pg_cron is not enabled, enable it in Supabase → Database → Extensions and re-run the migration; meanwhile the worker heartbeat runs the same cleanup once a day.

Cleanup is **OFF** until you open AI Control Center → Data retention → **Preview cleanup**, review the list, then switch it on. Only this app's database is cleaned – never the WhatsApp app.
Kept: quotations, invoices/documents, payments, Won client contact + agreed details, active negotiations, pending quotations, unverified payment claims, pending follow-ups, protected leads.
Test: `scripts/test-retention.mjs` (real Postgres via PGlite, synthetic data).
