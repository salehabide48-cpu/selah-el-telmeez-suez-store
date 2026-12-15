-- WebAuthn second factor for the store administration panel.
create table if not exists public.store_admin_passkeys (
  credential_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_type text,
  backed_up boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists store_admin_passkeys_user_idx
  on public.store_admin_passkeys(user_id);

create table if not exists public.store_admin_webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('registration','authentication')),
  challenge text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists store_admin_webauthn_challenges_user_idx
  on public.store_admin_webauthn_challenges(user_id, purpose, expires_at);

create table if not exists public.store_admin_mfa_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  verified_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (user_id, session_id)
);

alter table public.store_admin_passkeys enable row level security;
alter table public.store_admin_webauthn_challenges enable row level security;
alter table public.store_admin_mfa_sessions enable row level security;
revoke all on public.store_admin_passkeys, public.store_admin_webauthn_challenges,
  public.store_admin_mfa_sessions from anon, authenticated;

create or replace function public.has_store_admin_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_store_admin() and exists (
    select 1 from public.store_admin_mfa_sessions s
    where s.user_id = auth.uid()
      and s.session_id = (auth.jwt() ->> 'session_id')::uuid
      and s.expires_at > now()
  )
$$;
revoke all on function public.has_store_admin_mfa() from public, anon;
grant execute on function public.has_store_admin_mfa() to authenticated;

-- Remove every existing policy on these sensitive tables, not only policies
-- created by this repository. PostgreSQL combines permissive policies with OR,
-- so an older permissive policy could otherwise bypass the MFA requirement.
do $
declare
  policy_row record;
begin
  for policy_row in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('store_orders', 'store_settings')
  loop
    execute format(
      'drop policy %I on %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  end loop;
end;
$;

-- Re-establish the minimum table privileges after clearing the policies.
revoke all on table public.store_orders, public.store_settings from anon, authenticated;
grant select on table public.store_orders to authenticated;
grant select, update on table public.store_settings to authenticated;

create policy "MFA verified admins can view store orders"
  on public.store_orders for select to authenticated
  using (public.has_store_admin_mfa());

create policy "MFA verified admins can read store settings"
  on public.store_settings for select to authenticated
  using (public.has_store_admin_mfa());

create policy "MFA verified admins can update store settings"
  on public.store_settings for update to authenticated
  using (public.has_store_admin_mfa())
  with check (public.has_store_admin_mfa());

create or replace function public.store_sales_summary()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  return (
    select coalesce(sum(total_quantity), 0)::integer
    from public.store_orders
  );
end;
$$;
revoke all on function public.store_sales_summary() from public;
grant execute on function public.store_sales_summary() to authenticated;
