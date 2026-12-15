-- Harden order confirmation with a server-enforced idempotency key.
-- Admin authentication continues to use Supabase Auth + the store_admins allowlist.

alter table public.store_orders
  add column if not exists client_request_id uuid;

create unique index if not exists store_orders_client_request_id_uidx
  on public.store_orders (client_request_id)
  where client_request_id is not null;

drop function if exists public.submit_store_order(text, text, text, text, jsonb);

create function public.submit_store_order(
  p_request_id uuid,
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
  existing_order public.store_orders%rowtype;
begin
  if p_request_id is null then
    raise exception 'A request identifier is required.';
  end if;

  if length(trim(coalesce(p_customer_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_customer_phone, ''))) not between 7 and 30
     or length(trim(coalesce(p_delivery_address, ''))) not between 3 and 500
     or coalesce(p_payment_method, '') not in ('cod', 'instapay', 'vodafone')
     or coalesce(jsonb_typeof(p_items), '') <> 'array' then
    raise exception 'Invalid order details.';
  end if;

  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Invalid order items count.';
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

  select *
    into existing_order
    from public.store_orders
   where client_request_id = p_request_id;

  if found then
    if existing_order.customer_name = trim(p_customer_name)
       and existing_order.customer_phone = trim(p_customer_phone)
       and existing_order.delivery_address = trim(p_delivery_address)
       and existing_order.payment_method = p_payment_method
       and existing_order.items = p_items then
      return existing_order.id;
    end if;
    raise exception 'This request identifier was already used for a different order.';
  end if;

  if not public.storefront_orders_enabled() then
    raise exception 'Store orders are temporarily disabled.';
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
    client_request_id,
    customer_name,
    customer_phone,
    delivery_address,
    payment_method,
    items,
    total_quantity,
    total
  )
  values (
    p_request_id,
    trim(p_customer_name),
    trim(p_customer_phone),
    trim(p_delivery_address),
    p_payment_method,
    p_items,
    quantity_total,
    price_total
  )
  on conflict (client_request_id) where client_request_id is not null
  do nothing
  returning id into order_id;

  if order_id is not null then
    return order_id;
  end if;

  -- A concurrent retry may have inserted the same request first.
  select *
    into existing_order
    from public.store_orders
   where client_request_id = p_request_id;

  if found
     and existing_order.customer_name = trim(p_customer_name)
     and existing_order.customer_phone = trim(p_customer_phone)
     and existing_order.delivery_address = trim(p_delivery_address)
     and existing_order.payment_method = p_payment_method
     and existing_order.items = p_items then
    return existing_order.id;
  end if;

  raise exception 'The order could not be confirmed safely. Please retry.';
end;
$$;

revoke all on function public.submit_store_order(uuid, text, text, text, text, jsonb) from public;
grant execute on function public.submit_store_order(uuid, text, text, text, text, jsonb) to anon, authenticated;
