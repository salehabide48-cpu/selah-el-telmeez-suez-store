-- Admin-only operational templates, advertising ledger, and WhatsApp inbound inbox.
-- This migration is committed to a feature branch only; it has NOT been applied to Supabase.

create table if not exists public.store_admin_excel_templates (
  id uuid primary key default gen_random_uuid(),
  report_type text not null check (report_type in ('book_sales','advertising_books','app_coupon_sales')),
  version integer not null check (version > 0),
  original_file_name text not null,
  storage_path text not null unique,
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  column_map jsonb not null default '{}'::jsonb,
  uploaded_by uuid not null references auth.users(id),
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (report_type, version)
);
alter table public.store_admin_excel_templates enable row level security;
revoke all on public.store_admin_excel_templates from anon, authenticated;
grant select, insert on public.store_admin_excel_templates to authenticated;
create policy "MFA admins can read Excel templates"
  on public.store_admin_excel_templates for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());
create policy "MFA admins can register immutable Excel templates"
  on public.store_admin_excel_templates for insert to authenticated
  with check (public.is_store_admin() and public.has_store_admin_mfa() and uploaded_by = auth.uid());
-- Intentionally no UPDATE or DELETE policy: replace a template by creating a new version.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'store-admin-excel-templates',
  'store-admin-excel-templates',
  false,
  10485760,
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel'
  ]
)
on conflict (id) do nothing;

create policy "MFA admins can read private Excel templates"
  on storage.objects for select to authenticated
  using (bucket_id = 'store-admin-excel-templates' and public.is_store_admin() and public.has_store_admin_mfa());
create policy "MFA admins can upload immutable Excel templates"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'store-admin-excel-templates' and public.is_store_admin() and public.has_store_admin_mfa());
-- No UPDATE/DELETE storage policies: uploads use unique versioned paths and originals remain intact.

create table if not exists public.store_advertising_book_movements (
  id uuid primary key default gen_random_uuid(),
  subject_id bigint not null references public."Subjects"(id) on delete restrict,
  book_name_snapshot text not null,
  quantity integer not null check (quantity > 0 and quantity <= 5000),
  recipient_name text not null check (length(trim(recipient_name)) between 2 and 160),
  recipient_phone text,
  movement_date date not null default current_date,
  follow_up_status text not null default 'pending' check (follow_up_status in ('pending','contacted','completed','postponed')),
  notes text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists store_advertising_book_movements_date_idx
  on public.store_advertising_book_movements(movement_date desc);
alter table public.store_advertising_book_movements enable row level security;
revoke all on public.store_advertising_book_movements from anon, authenticated;
grant select on public.store_advertising_book_movements to authenticated;
create policy "MFA admins can read advertising movements"
  on public.store_advertising_book_movements for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());

create or replace function public.admin_record_advertising_book_movement(
  p_subject_id bigint,
  p_quantity integer,
  p_recipient_name text,
  p_recipient_phone text default null,
  p_movement_date date default current_date,
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_id uuid;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_quantity is null or p_quantity not between 1 and 5000
     or length(trim(coalesce(p_recipient_name,''))) not between 2 and 160
     or p_movement_date is null
     or length(coalesce(p_notes,'')) > 2000 then
    raise exception 'Invalid advertising movement details.';
  end if;
  select s."Name" into v_name
  from public."Subjects" s
  where s.id = p_subject_id and s.is_active is true;
  if not found or v_name is null then raise exception 'The selected book is unavailable.'; end if;

  insert into public.store_advertising_book_movements(
    subject_id,book_name_snapshot,quantity,recipient_name,recipient_phone,movement_date,notes,created_by
  ) values (
    p_subject_id,v_name,p_quantity,trim(p_recipient_name),nullif(trim(coalesce(p_recipient_phone,'')), ''),
    p_movement_date,coalesce(p_notes,''),auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_record_advertising_book_movement(bigint,integer,text,text,date,text) from public,anon;
grant execute on function public.admin_record_advertising_book_movement(bigint,integer,text,text,date,text) to authenticated;

create table if not exists public.store_whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  wa_message_id text not null unique,
  direction text not null check (direction in ('inbound','outbound')),
  customer_wa_id text not null,
  customer_name text,
  message_type text not null default 'text',
  message_text text not null default '',
  message_timestamp timestamptz,
  delivery_status text not null default 'received',
  raw_payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);
create index if not exists store_whatsapp_messages_received_idx
  on public.store_whatsapp_messages(received_at desc);
alter table public.store_whatsapp_messages enable row level security;
revoke all on public.store_whatsapp_messages from anon, authenticated;
grant select on public.store_whatsapp_messages to authenticated;
create policy "MFA admins can read WhatsApp inbox"
  on public.store_whatsapp_messages for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());
-- Only the signed Meta webhook service can insert messages; no browser write policy.
