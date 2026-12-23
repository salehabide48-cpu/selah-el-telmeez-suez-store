# Toti Office Manager — Development Plan

## Goal
Turn Toti from a read-only admin chat into a secure office assistant for the store owner. Keep the public storefront isolated from all manager-only capabilities.

## Current verified baseline
- Admin chat is in `toti-admin.js`; it calls the `toti-chat` Edge Function.
- `toti-chat` currently sends aggregate-only store and primary-delivery summaries to Gemini. It explicitly cannot look up individual teachers or perform writes.
- `primary-deliveries.js` can search teachers and record delivery rows, but its natural-language command parser is narrow and tied to the delivery panel's initialized state.
- The database currently contains 529 rows in `primary_delivery_teachers` and 6 rows in `primary_delivery_items`.
- `toti-voice` calls Shihab for each generated utterance; the browser handles Arabic speech recognition.
- `whatsapp-webhook` verifies Meta signatures and stores inbound messages. It does not send outbound WhatsApp messages.

## Delivery sequence

### Phase 1 — Reliability and observability
- Put a hard client timeout around chat requests and show an actionable error instead of an endless pending indicator.
- Add request IDs and structured stage timing to the chat Edge Function without logging message contents, names, phone numbers, PINs, or tokens.
- Bound database reads and use query-specific timeouts so one slow lookup cannot hold the entire assistant response indefinitely.
- Verify the voice path independently; never claim speech succeeded until audio playback starts.

### Phase 2 — Secure office tools
- Teacher lookup by name or teacher code, performed server-side.
- Teacher profile and delivery history for the authenticated manager.
- Delivery reports by date, subject, grade, administration, and teacher.
- Delivery preview followed by explicit manager confirmation before writing.
- Idempotency and audit records to prevent duplicate delivery entries.
- Read-only views for sales, inventory, orders, cash drawer, debts, feedback, and reminders, with explicit source and freshness labels.

### Phase 3 — WhatsApp
- Keep the existing inbound webhook and add a separate authenticated outbound sender using Meta WhatsApp Cloud API.
- Store outbound message status and provider message IDs.
- Support individual and approved group/broadcast workflows only for opted-in recipients.
- Enforce Meta's conversation-window and approved-template rules; preview recipients and content before sending.
- Never expose Meta access tokens or app secrets in browser code or Gemini prompts.

### Phase 4 — Voice and proactive assistant
- Preserve the current Norhan/Shihab voice path while improving failure reporting and playback recovery.
- Keep speech recognition separate from speech synthesis.
- Add spoken confirmations for completed actions and concise voice alerts for important store events.
- Add scheduled reminders only after the owner chooses the schedule and delivery channel.

## Safety rules
- Admin PIN, passkey/MFA, and server-side authorization remain mandatory.
- Gemini may interpret requests, but deterministic server-side tools validate and execute them.
- No price, inventory, order, cash, delivery, or message action is committed without a preview and explicit approval.
- Do not send teacher/customer personal data to Gemini unless strictly necessary; retrieve it inside a protected server-side tool and return only the minimum needed.
- No production database migration or Edge Function deployment is part of this branch-only first pass.

## Acceptance tests
- Every chat request resolves with a reply or a visible error within the configured timeout.
- Unknown or unavailable data produces a clear answer, never an indefinite spinner.
- Teacher lookup returns only records from the latest imported workbook and handles ambiguous matches safely.
- A delivery is written exactly once, only after confirmation.
- WhatsApp inbound webhook verifies signatures; outbound send requires valid configuration and an approved preview.
- Voice success is reported only after audio playback begins; failures never silently fall back to a different voice.
