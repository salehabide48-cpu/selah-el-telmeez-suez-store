# Toti — production read-only assistant

## Current production deployment
- Edge Function: `toti-chat` (JWT required).
- The function verifies the Supabase user, store-admin membership, and the current MFA session before reading anything.
- Gemini is fail-closed unless `GEMINI_FREE_TIER_CONFIRMED=true` and a clean `GEMINI_API_KEY` are configured. A quota or provider error does not fall back to a paid model or another provider.
- Arabic speech recognition is browser-local only: `processLocally=true` is required, and the UI refuses to start if the browser cannot confirm local recognition. Text-to-speech uses the device's local SpeechSynthesis voices. No audio is uploaded to Gemini.

## Read-only production context sent to Gemini
Only aggregate data is included:
- Total books sold and the target, via the protected `store_sales_summary` RPC and `store_settings`.
- Order count, aggregate order value, and total book quantity, without order IDs or customer fields.
- Active book-title count and total `Stock` by education stage, without student or teacher records.
- Active coupon titles, price, discount and stock.
- Positive survey counter and count of complaints, without names, phone numbers, or complaint text.

The function never reads customer names, phone numbers, addresses, order item details, teacher contact details, or complaint comments for Gemini. User prompts containing personal data, credentials, PINs or API keys are rejected.

## Deliberate limitations
- This deployment is read-only. It cannot change prices, inventory, coupons, orders, send WhatsApp messages, or make financial transactions.
- Complaint notifications with teacher contact details are handled locally in the authenticated admin dashboard, not sent to Gemini.
- No due-date or overdue classification is claimed unless those source fields exist and are verified.
- Production financial collection tables were not found during the schema review; reports are limited to fields available in the current production schema.

## Device test
1. Open the admin page and complete PIN plus biometric verification.
2. Open Toti and ask: `اختبار توتي`.
3. Ask: `قولي ملخص المتجر والمخزون والتارجت`.
4. Tap the microphone and say a short Arabic sentence. The recognized text should appear in the input and be sent after final recognition.
5. If local Arabic recognition is unavailable, Toti must show an error without falling back to remote speech recognition.


## Egyptian Arabic text-to-speech (optional)
- Edge Function: `toti-voice` (JWT required); it verifies the signed-in store admin and current MFA session before calling Shihab Voice.
- Provider key is server-side only as `SHIHAB_API_KEY`; never place it in browser code, GitHub, or chat.
- Supported Egyptian female voices: Nourhan (`eg-f3`) and Habiba (`eg-f4`). The user can keep the device's local voice as a fallback.
- The function checks the prepaid provider balance before each synthesis request and refuses requests if the estimated cost plus a safety reserve is not covered. It also atomically enforces a private database usage guard of 5,000 characters per UTC day and 100,000 characters per UTC month. It never creates a top-up or enables auto-recharge. The account owner must leave auto-recharge OFF in the Shihab console.
- TTS sends only Toti's generated reply text to Shihab. Microphone audio remains outside this function and is not sent to Shihab or Gemini by it.
- New Shihab accounts currently advertise $5 starter credit without a payment card; the provider documents prepaid billing and a possible small negative balance for a request already in flight. The preflight balance check reduces that risk but is not a mathematical guarantee against concurrent requests or provider-side billing changes. Keep auto-recharge disabled and do not add a payment method for the trial.
- Setup: create a Shihab account, ensure auto-recharge is OFF and no payment method is attached, create an API key with `speak` and `usage:read` scopes, then add it in Supabase Function Secrets as `SHIHAB_API_KEY`. Until then, selecting an Egyptian voice safely falls back to the device voice.
