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

## Store orders, sales, and target

The migration `20261214010000_create_store_orders.sql` adds the shared order ledger and target setting. The migration `20261215010000_harden_admin_and_order_confirmation.sql` adds a unique request token so a retry or double click returns the same order instead of creating a duplicate, and updates the checkout RPC signature. Store checkout calls the `submit_store_order` database function before opening WhatsApp. Each successfully submitted order is counted immediately in the sales total by number of book copies. If the order cannot be stored, checkout explains that it will not count and asks before continuing to WhatsApp.

The public storefront can submit an order and read only whether orders are enabled. It cannot read customer records. Admin access uses Supabase Auth and the private `store_admins` allowlist; order and target reads/updates are restricted by row-level security.

From the repository root, apply the migration:

```sh
supabase login
supabase link --project-ref ysqmjfwddmztwtpwfnma
supabase db push
```

In the Supabase Dashboard, create an Auth user for the store administrator and disable public sign-ups. Then add that user's Auth UUID to the allowlist from the SQL Editor:

```sql
insert into public.store_admins (user_id)
values ('AUTH_USER_UUID');
```

The frontend's project URL and publishable key are configured in `store-api.js`. The publishable key is intended for browser use; never place the Supabase service-role key in the repository. After applying the migration and adding the administrator, deploy the latest storefront commit. Sign in from the new **الطلبات والمبيعات المشتركة** panel in `admin.html`.
