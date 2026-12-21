# WhatsApp Business and admin Excel integration

## Current status

This is a branch-only implementation scaffold. No migration has been applied, no Edge Function has been deployed, no WhatsApp number has been registered with the Platform, and no production data or biometric code has been changed.

## WhatsApp number

The intended primary WhatsApp Business App number is the number the owner confirmed in chat: 01011887967. The other shared wa.me link remains an optional contact link, not the integration target.

The webhook endpoint is:

`https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/whatsapp-webhook`

The function supports Meta's GET verification challenge and verifies POST requests with `X-Hub-Signature-256` using the Meta App Secret. Inbound messages are inserted idempotently by WhatsApp message ID. Browser clients have read-only access, gated by both store-admin authorization and the existing admin MFA check.

## Required owner-side Meta setup

Before connecting the number, confirm that Meta Business Portfolio access is available and that the number is eligible for the official WhatsApp Business Platform Embedded Signup flow. If keeping the WhatsApp Business mobile app is important, use an approved provider that explicitly supports WhatsApp Business App Coexistence for this account and region. Do not deregister or migrate the number as a manual experiment.

After the approved onboarding flow supplies the account identifiers and webhook subscription, configure these Supabase Edge Function secrets (never put them in Git or browser code):

- `WHATSAPP_WEBHOOK_VERIFY_TOKEN` — a new random value created for this webhook.
- `WHATSAPP_APP_SECRET` — Meta App Secret.
- `SUPABASE_SERVICE_ROLE_KEY` — server-side only; never expose it to the browser.

The Meta webhook must subscribe to the `messages` field. The owner must complete Meta verification/consent steps in Meta's own Embedded Signup UI. The phone number alone is not enough to activate the API.

## WhatsApp costs

Using the WhatsApp Business app and wa.me links remains the no-API manual path. Cloud API/Platform access is not guaranteed to be free: Meta pricing, message category, recipient country, provider fees, and the active customer-service window may affect charges. Do not enable automated sends until pricing and account eligibility are reviewed. This first scaffold only receives inbound messages; it does not send messages.

## Three independent Excel sections

The database model reserves exactly three template types:
- `book_sales` — sales workbook only.
- `advertising_books` — advertising workbook only, using the same canonical `Subjects` book names as sales.
- `app_coupon_sales` — app coupon sales workbook only.

Each uploaded original is immutable: a replacement is a new version and a new unique private-storage path. Only a verified administrator can read or upload templates. No browser-side delete/update policy is provided.

The advertising ledger is separate from sales and coupon transactions. An advertising movement records the canonical `Subjects.id`, a snapshot of the book name, quantity, recipient, and follow-up status. It is not counted as a sale and does not deduct the book's sales stock.

## Remaining implementation and activation

1. Apply the new migration to a Supabase development branch first, inspect RLS and Storage policies, then test with a non-admin and an MFA-verified admin.
2. Finish the admin UI for uploading and mapping the three actual Excel templates after the owner supplies the three blank workbooks. The supplied workbook headers, formulas, formatting, and sheet names must be inspected before mapping; no sample file is fabricated.
3. Add a protected inbox UI and realtime refresh after the migration is verified.
4. Add an authenticated, MFA-gated outbound function only after Meta credentials, account eligibility, pricing, and approval workflow are confirmed.
5. Test the full webhook with Meta's test events before enabling the production webhook.

## Non-negotiable protections

- Do not alter WebAuthn/passkeys/PIN/device authentication.
- Do not commit Meta tokens, App Secrets, verify tokens, or Supabase secret keys.
- Do not merge, deploy, or run migrations against production without the owner's explicit approval.
- Do not send WhatsApp messages or create/update customer records without explicit admin approval.
