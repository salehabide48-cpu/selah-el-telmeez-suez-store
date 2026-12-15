-- Passwordless, pre-authentication passkey flow for the single enrolled admin device.
-- Existing email/password + WebAuthn flow remains enabled as a recovery path.

create table if not exists public.store_admin_device_auth_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists store_admin_device_auth_challenges_user_created_idx
  on public.store_admin_device_auth_challenges (user_id, created_at desc);

create table if not exists public.store_admin_device_auth_proofs (
  proof_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.store_admin_device_auth_challenges enable row level security;
alter table public.store_admin_device_auth_proofs enable row level security;
revoke all on public.store_admin_device_auth_challenges from anon, authenticated, public;
revoke all on public.store_admin_device_auth_proofs from anon, authenticated, public;

