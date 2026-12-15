create table if not exists public.store_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  customer_name text not null,
  customer_phone text not null,
  delivery_address text not null,
  payment_method text not null check (payment_method in ('cod', 'instapay', 'vodafone')),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total_quantity integer not null check (total_quantity > 0),
  total numeric(12, 2) not null check (total > 0)
);

create index if not exists store_orders_created_at_idx
  on public.store_orders (created_at desc);

create table if not exists public.store_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.store_admins enable row level security;
revoke all on table public.store_admins from anon, authenticated;

create or replace function public.is_store_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.store_admins
    where user_id = auth.uid()
  )
$$;

revoke all on function public.is_store_admin() from public, anon;
grant execute on function public.is_store_admin() to authenticated;

alter table public.store_orders enable row level security;
revoke all on table public.store_orders from anon, authenticated;
grant select on table public.store_orders to authenticated;

create policy "authenticated admins can view store orders"
  on public.store_orders for select to authenticated
  using (public.is_store_admin());

create table if not exists public.store_settings (
  id boolean primary key default true check (id),
  target integer not null default 0 check (target >= 0),
  orders_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id, target)
values (true, 0)
on conflict (id) do nothing;

alter table public.store_settings enable row level security;
revoke all on table public.store_settings from anon, authenticated;
grant select, update on table public.store_settings to authenticated;

create policy "authenticated admins can read store settings"
  on public.store_settings for select to authenticated
  using (public.is_store_admin());

create policy "authenticated admins can update store settings"
  on public.store_settings for update to authenticated
  using (public.is_store_admin())
  with check (public.is_store_admin());

create or replace function public.store_sales_summary()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access is required.';
  end if;

  return (
    select coalesce(sum(total_quantity), 0)::integer
    from public.store_orders
  );
end;
$$;

revoke all on function public.store_sales_summary() from public;
grant execute on function public.store_sales_summary() to authenticated;

create or replace function public.storefront_orders_enabled()
returns boolean
language sql
security definer
set search_path = ''
as $$
  select orders_enabled
  from public.store_settings
  where id = true
$$;

revoke all on function public.storefront_orders_enabled() from public;
grant execute on function public.storefront_orders_enabled() to anon, authenticated;

create or replace function public.submit_store_order(
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_payment_method text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_id uuid;
  quantity_total integer;
  price_total numeric(12, 2);
begin
  if not public.storefront_orders_enabled() then
    raise exception 'Store orders are temporarily disabled.';
  end if;

  if length(trim(coalesce(p_customer_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_customer_phone, ''))) not between 7 and 30
     or length(trim(coalesce(p_delivery_address, ''))) not between 3 and 500
     or coalesce(p_payment_method, '') not in ('cod', 'instapay', 'vodafone')
     or coalesce(jsonb_typeof(p_items), '') <> 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Invalid order details.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as entry(value)
    where jsonb_typeof(value) <> 'object'
       or coalesce(value->>'product_id', '') = ''
       or length(coalesce(value->>'product_name', '')) not between 1 and 200
       or coalesce(value->>'quantity', '') !~ '^[1-9][0-9]{0,2}$'
       or coalesce(value->>'unit_price', '') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$'
  ) then
    raise exception 'Invalid order items.';
  end if;

  select
    sum((value->>'quantity')::integer)::integer,
    sum((value->>'quantity')::integer * (value->>'unit_price')::numeric)::numeric(12, 2)
  into quantity_total, price_total
  from jsonb_array_elements(p_items) as entry(value);

  if quantity_total not between 1 and 5000 or price_total <= 0 then
    raise exception 'Invalid order totals.';
  end if;

  insert into public.store_orders (
    customer_name,
    customer_phone,
    delivery_address,
    payment_method,
    items,
    total_quantity,
    total
  )
  values (
    trim(p_customer_name),
    trim(p_customer_phone),
    trim(p_delivery_address),
    p_payment_method,
    p_items,
    quantity_total,
    price_total
  )
  returning id into order_id;

  return order_id;
end;
$$;

revoke all on function public.submit_store_order(text, text, text, text, jsonb) from public;
grant execute on function public.submit_store_order(text, text, text, text, jsonb) to anon, authenticated;
