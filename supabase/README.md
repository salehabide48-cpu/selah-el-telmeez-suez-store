# WhatsApp message storage

The `whatsapp-webhook` Supabase Edge Function receives inbound WhatsApp Business Cloud API messages, verifies Meta's webhook signature, and stores each message in `public.whatsapp_messages`. WhatsApp message IDs are unique so webhook retries do not create duplicate rows.

The database stores message text and the message payload, including media metadata/IDs. It does not download the media files, send replies, or automatically connect a WhatsApp message to a storefront order.

## Setup

You need a Supabase project and a Meta app with WhatsApp Business Cloud API configured. From the repository root:

```sh
supabase login
supabase link --project-ref YOUR_SUPABASE_PROJECT_REF
supabase db push
supabase secrets set WHATSAPP_VERIFY_TOKEN="YOUR_LONG_RANDOM_TOKEN" WHATSAPP_APP_SECRET="YOUR_META_APP_SECRET"
supabase functions deploy whatsapp-webhook
```

In the Meta app's Webhooks settings, set the callback URL below, use the same verify token, and subscribe to the `messages` field:

```text
https://YOUR_SUPABASE_PROJECT_REF.supabase.co/functions/v1/whatsapp-webhook
```

The function uses Supabase's server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment values. Keep those, the Meta app secret, and the verify token out of frontend files and source control.

Row-level security is enabled, and `anon` and `authenticated` roles have no access to the messages table. Review stored messages in the Supabase Dashboard; do not expose this personal data through a public storefront endpoint.

This repository only provides the webhook and schema. Message ingestion starts after the Supabase migration/function are deployed and the callback is verified in Meta.
