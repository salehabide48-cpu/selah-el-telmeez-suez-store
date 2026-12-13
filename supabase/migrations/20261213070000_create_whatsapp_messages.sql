create table if not exists public.whatsapp_messages (
  id bigint generated always as identity primary key,
  whatsapp_message_id text not null unique,
  sender_wa_id text not null,
  sender_name text,
  business_phone_number_id text not null,
  message_type text not null,
  message_content jsonb not null,
  message_timestamp timestamptz not null,
  received_at timestamptz not null default now()
);

create index if not exists whatsapp_messages_sender_timestamp_idx
  on public.whatsapp_messages (sender_wa_id, message_timestamp desc);

alter table public.whatsapp_messages enable row level security;

revoke all on table public.whatsapp_messages from anon, authenticated;
grant all on table public.whatsapp_messages to service_role;
