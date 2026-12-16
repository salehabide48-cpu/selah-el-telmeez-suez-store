-- Rate-limit PIN login attempts. Only the Edge Function service role may access this table.
create table if not exists public.store_admin_pin_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  attempted_at timestamptz not null default now()
);
create index if not exists store_admin_pin_attempts_ip_time_idx
  on public.store_admin_pin_attempts (ip_hash, attempted_at desc);
alter table public.store_admin_pin_attempts enable row level security;
revoke all on public.store_admin_pin_attempts from anon, authenticated;
