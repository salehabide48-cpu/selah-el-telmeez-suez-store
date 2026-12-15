-- Order lifecycle, invoice references, and admin-only collection tracking.
-- Customer-facing order submission remains unchanged.

create sequence if not exists public.store_invoice_number_seq;

alter table public.store_orders
  add column if not exists order_status text not null default 'pending'
    check (order_status in ('pending','confirmed','preparing','ready','delivered','cancelled','returned')),
  add column if not exists amount_paid numeric(12,2) not null default 0
    check (amount_paid >= 0),
  add column if not exists invoice_number text;

update public.store_orders
   set invoice_number = 'ST-' || to_char(created_at at time zone 'Africa/Cairo','YYYYMMDD')
       || '-' || upper(right(replace(id::text,'-',''),8))
 where invoice_number is null;

alter table public.store_orders
  alter column invoice_number set not null;

create unique index if not exists store_orders_invoice_number_uidx
  on public.store_orders(invoice_number);

alter table public.store_orders
  add constraint store_orders_amount_paid_lte_total
  check (amount_paid <= total);

create index if not exists store_orders_status_created_idx
  on public.store_orders(order_status, created_at desc);

-- Updates are exposed only through this narrow, MFA-protected function.
create or replace function public.admin_update_store_order(
  p_order_id uuid,
  p_order_status text default null,
  p_amount_paid numeric default null
)
returns public.store_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_order public.store_orders%rowtype;
begin
  if not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  if p_order_status is null and p_amount_paid is null then
    raise exception 'No order changes were provided.';
  end if;

  if p_order_status is not null and p_order_status not in
    ('pending','confirmed','preparing','ready','delivered','cancelled','returned') then
    raise exception 'Invalid order status.';
  end if;

  if p_amount_paid is not null and (p_amount_paid < 0 or p_amount_paid > 9999999999.99) then
    raise exception 'Invalid payment amount.';
  end if;

  update public.store_orders
     set order_status = coalesce(p_order_status, order_status),
         amount_paid = coalesce(p_amount_paid, amount_paid)
   where id = p_order_id
   returning * into updated_order;

  if not found then
    raise exception 'Order not found.';
  end if;

  return updated_order;
end;
$$;

revoke all on function public.admin_update_store_order(uuid,text,numeric) from public, anon;
grant execute on function public.admin_update_store_order(uuid,text,numeric) to authenticated;

create or replace function public.admin_store_order_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  select jsonb_build_object(
    'orders_today', count(*) filter (where created_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo'),
    'orders_total', count(*),
    'sales_today', coalesce(sum(total) filter (where created_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and order_status not in ('cancelled','returned')),0),
    'sales_total', coalesce(sum(total) filter (where order_status not in ('cancelled','returned')),0),
    'collected_total', coalesce(sum(amount_paid) filter (where order_status not in ('cancelled','returned')),0),
    'collected_today', coalesce(sum(amount_paid) filter (where created_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and order_status not in ('cancelled','returned')),0),
    'receivables_total', coalesce(sum(total - amount_paid) filter (where order_status not in ('cancelled','returned')),0),
    'pending_orders', count(*) filter (where order_status = 'pending'),
    'confirmed_orders', count(*) filter (where order_status = 'confirmed'),
    'preparing_orders', count(*) filter (where order_status = 'preparing'),
    'ready_orders', count(*) filter (where order_status = 'ready'),
    'delivered_orders', count(*) filter (where order_status = 'delivered'),
    'cancelled_orders', count(*) filter (where order_status = 'cancelled'),
    'returned_orders', count(*) filter (where order_status = 'returned')
  )
  into result
  from public.store_orders;

  return result;
end;
$$;

revoke all on function public.admin_store_order_summary() from public, anon;
grant execute on function public.admin_store_order_summary() to authenticated;
