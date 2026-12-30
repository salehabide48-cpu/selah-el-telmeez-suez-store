create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create or replace function auth.uid()
returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function public.is_store_admin()
returns boolean language sql stable as $$
  select coalesce(current_setting('test.is_store_admin', true), 'false') = 'true'
$$;
create or replace function public.has_store_admin_mfa()
returns boolean language sql stable as $$
  select coalesce(current_setting('test.has_store_admin_mfa', true), 'false') = 'true'
$$;
create table public.store_orders (
  id uuid primary key, created_at timestamptz not null default now(), status text not null,
  payment_method text not null check (payment_method in ('cod','instapay','vodafone')),
  total numeric(12,2) not null check (total > 0),
  cash_received_total numeric(12,2) not null default 0,
  delivered_at timestamptz
);
insert into public.store_orders(id,created_at,status,payment_method,total,cash_received_total,delivered_at)
values ('00000000-0000-4000-8000-000000000099','2020-01-01 09:00:00+00','delivered','cod',10,0,null);
create table public.store_cash_drawer_sessions (
  id uuid primary key default gen_random_uuid(),
  status text not null check (status in ('open','closed'))
);
create table public.store_cash_drawer_movements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.store_cash_drawer_sessions(id),
  movement_type text not null check (movement_type in ('cash_collection','expense','deposit','withdrawal','refund','adjustment','order_cash_receipt')),
  direction text not null check (direction in ('in','out')),
  amount numeric(12,2) not null check (amount > 0),
  related_order_id uuid references public.store_orders(id),
  description text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  idempotency_key uuid unique
);
