-- Invoice-first order workflow: new customer orders stay pending until an MFA-verified admin approves them.
alter table public.store_orders
  add column if not exists status text not null default 'pending_approval',
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references auth.users(id),
  add column if not exists admin_note text,
  add column if not exists inventory_deducted boolean not null default false;

-- Preserve the two existing historical orders in the sales target without retroactively changing stock.
update public.store_orders
set status = 'approved',
    approved_at = coalesce(approved_at, created_at)
where status = 'pending_approval'
  and approved_at is null
  and rejected_at is null
  and created_at < now();

alter table public.store_orders
  drop constraint if exists store_orders_status_check;
alter table public.store_orders
  add constraint store_orders_status_check
  check (status in ('pending_approval','approved','postponed','delivered','rejected','cancelled'));

create index if not exists store_orders_status_created_idx
  on public.store_orders(status, created_at desc);

create table if not exists public.store_inventory_movements (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.store_orders(id) on delete restrict,
  product_id bigint not null references public."Subjects"(id) on delete restrict,
  product_name text not null,
  movement_type text not null check (movement_type in ('sale_approval','order_cancel_restock')),
  quantity_delta integer not null check (quantity_delta <> 0),
  stock_before bigint not null,
  stock_after bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
create unique index if not exists store_inventory_movements_order_product_type_uidx
  on public.store_inventory_movements(order_id, product_id, movement_type);
create index if not exists store_inventory_movements_created_idx
  on public.store_inventory_movements(created_at desc);

alter table public.store_inventory_movements enable row level security;
revoke all on table public.store_inventory_movements from anon, authenticated;
grant select on table public.store_inventory_movements to authenticated;
drop policy if exists "MFA verified admins can view inventory movements" on public.store_inventory_movements;
create policy "MFA verified admins can view inventory movements"
  on public.store_inventory_movements for select to authenticated
  using (public.has_store_admin_mfa());

-- The request is stored as a draft invoice. It does not decrement inventory or count toward the target.
drop function if exists public.submit_store_order(uuid, text, text, text, text, jsonb);
create function public.submit_store_order(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_payment_method text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_quantity_total integer := 0;
  v_price_total numeric(12,2) := 0;
  v_item jsonb;
  v_product_id bigint;
  v_item_quantity integer;
  v_product_name text;
  v_product_price numeric(12,2);
  v_stock bigint;
  v_canonical_items jsonb := '[]'::jsonb;
  v_existing public.store_orders%rowtype;
begin
  if p_request_id is null then
    raise exception 'A request identifier is required.';
  end if;
  if length(trim(coalesce(p_customer_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_customer_phone, ''))) not between 7 and 30
     or length(trim(coalesce(p_delivery_address, ''))) not between 3 and 500
     or coalesce(p_payment_method, '') not in ('cod','instapay','vodafone')
     or coalesce(jsonb_typeof(p_items), '') <> 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Invalid order details.';
  end if;

  select * into v_existing
  from public.store_orders
  where client_request_id = p_request_id;
  if found then
    return jsonb_build_object(
      'id', v_existing.id,
      'status', v_existing.status,
      'total', v_existing.total,
      'total_quantity', v_existing.total_quantity,
      'items', v_existing.items
    );
  end if;

  if not public.storefront_orders_enabled() then
    raise exception 'Store orders are temporarily disabled.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    where jsonb_typeof(value) <> 'object'
       or coalesce(value->>'product_id','') !~ '^[1-9][0-9]{0,17}$'
       or coalesce(value->>'quantity','') !~ '^[1-9][0-9]{0,2}$'
  ) then
    raise exception 'Invalid order items.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as x(value)
    group by (value->>'product_id')
    having count(*) > 1
  ) then
    raise exception 'Duplicate product lines are not allowed.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_product_id := (v_item->>'product_id')::bigint;
    v_item_quantity := (v_item->>'quantity')::integer;
    select s."Name", s."Price", coalesce(s."Stock",0)
      into v_product_name, v_product_price, v_stock
    from public."Subjects" s
    where s.id = v_product_id and s.is_active is true;

    if not found or v_product_name is null or v_product_price is null or v_product_price <= 0 then
      raise exception 'A selected product is unavailable.';
    end if;
    if v_stock < v_item_quantity then
      raise exception 'Insufficient stock for product: %.', v_product_name;
    end if;

    v_quantity_total := v_quantity_total + v_item_quantity;
    if v_quantity_total > 5000 then raise exception 'Invalid order totals.'; end if;
    v_price_total := v_price_total + (v_item_quantity * v_product_price);
    if v_price_total > 9999999999.99 then raise exception 'Invalid order totals.'; end if;

    v_canonical_items := v_canonical_items || jsonb_build_array(
      jsonb_build_object(
        'product_id', v_product_id::text,
        'product_name', v_product_name,
        'quantity', v_item_quantity,
        'unit_price', v_product_price
      )
    );
  end loop;

  if v_quantity_total < 1 or v_price_total <= 0 then raise exception 'Invalid order totals.'; end if;

  insert into public.store_orders (
    client_request_id, customer_name, customer_phone, delivery_address,
    payment_method, items, total_quantity, total, status, inventory_deducted
  ) values (
    p_request_id, trim(p_customer_name), trim(p_customer_phone), trim(p_delivery_address),
    p_payment_method, v_canonical_items, v_quantity_total, v_price_total,
    'pending_approval', false
  )
  on conflict (client_request_id) where client_request_id is not null do nothing
  returning id into v_order_id;

  if v_order_id is null then
    select * into v_existing from public.store_orders where client_request_id = p_request_id;
    if not found then raise exception 'The order could not be saved safely. Please retry.'; end if;
    return jsonb_build_object(
      'id', v_existing.id, 'status', v_existing.status, 'total', v_existing.total,
      'total_quantity', v_existing.total_quantity, 'items', v_existing.items
    );
  end if;

  return jsonb_build_object(
    'id', v_order_id, 'status', 'pending_approval',
    'total', v_price_total, 'total_quantity', v_quantity_total,
    'items', v_canonical_items
  );
end;
$$;
revoke all on function public.submit_store_order(uuid,text,text,text,text,jsonb) from public;
grant execute on function public.submit_store_order(uuid,text,text,text,text,jsonb) to anon, authenticated;

create or replace function public.approve_store_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
  v_line record;
  v_product_name text;
  v_stock_before bigint;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status <> 'pending_approval' then raise exception 'Only pending invoices can be approved.'; end if;

  for v_line in
    select (value->>'product_id')::bigint as product_id,
           sum((value->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(v_order.items)
    group by (value->>'product_id')::bigint
    order by (value->>'product_id')::bigint
  loop
    select s."Name", coalesce(s."Stock",0)
      into v_product_name, v_stock_before
    from public."Subjects" s
    where s.id = v_line.product_id and s.is_active is true
    for update;
    if not found then raise exception 'A book in this invoice is no longer available.'; end if;
    if v_stock_before < v_line.quantity then
      raise exception 'Insufficient current stock for % (available %, requested %).',
        v_product_name, v_stock_before, v_line.quantity;
    end if;
    update public."Subjects"
      set "Stock" = v_stock_before - v_line.quantity
      where id = v_line.product_id;
    insert into public.store_inventory_movements(
      order_id, product_id, product_name, movement_type,
      quantity_delta, stock_before, stock_after, created_by
    ) values (
      v_order.id, v_line.product_id, v_product_name, 'sale_approval',
      -v_line.quantity, v_stock_before, v_stock_before - v_line.quantity, auth.uid()
    );
  end loop;

  update public.store_orders
  set status = 'approved', approved_at = now(), approved_by = auth.uid(),
      inventory_deducted = true, admin_note = null
  where id = v_order.id;
  return v_order.id;
end;
$$;
revoke all on function public.approve_store_order(uuid) from public, anon;
grant execute on function public.approve_store_order(uuid) to authenticated;

create or replace function public.reject_store_order(p_order_id uuid, p_admin_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status <> 'pending_approval' then raise exception 'Only pending invoices can be rejected.'; end if;
  update public.store_orders
  set status = 'rejected', rejected_at = now(), rejected_by = auth.uid(),
      admin_note = nullif(left(trim(coalesce(p_admin_note,'')),500),'')
  where id = v_order.id;
  return v_order.id;
end;
$$;
revoke all on function public.reject_store_order(uuid,text) from public, anon;
grant execute on function public.reject_store_order(uuid,text) to authenticated;

create or replace function public.update_store_order_status(p_order_id uuid, p_status text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
  v_line record;
  v_product_name text;
  v_stock_before bigint;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_status not in ('postponed','delivered','cancelled') then
    raise exception 'Invalid order status.';
  end if;
  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status not in ('approved','postponed') then
    raise exception 'Only approved orders can change delivery status.';
  end if;

  if p_status = 'cancelled' and v_order.inventory_deducted then
    for v_line in
      select (value->>'product_id')::bigint as product_id,
             sum((value->>'quantity')::integer)::integer as quantity
      from jsonb_array_elements(v_order.items)
      group by (value->>'product_id')::bigint
      order by (value->>'product_id')::bigint
    loop
      select s."Name", coalesce(s."Stock",0)
        into v_product_name, v_stock_before
      from public."Subjects" s
      where s.id = v_line.product_id
      for update;
      if not found then raise exception 'Cannot restore stock: a book record is missing.'; end if;
      update public."Subjects"
        set "Stock" = v_stock_before + v_line.quantity
        where id = v_line.product_id;
      insert into public.store_inventory_movements(
        order_id, product_id, product_name, movement_type,
        quantity_delta, stock_before, stock_after, created_by
      ) values (
        v_order.id, v_line.product_id, v_product_name, 'order_cancel_restock',
        v_line.quantity, v_stock_before, v_stock_before + v_line.quantity, auth.uid()
      );
    end loop;
  end if;

  update public.store_orders
  set status = p_status,
      inventory_deducted = case when p_status = 'cancelled' then false else inventory_deducted end
  where id = v_order.id;
  return v_order.id;
end;
$$;
revoke all on function public.update_store_order_status(uuid,text) from public, anon;
grant execute on function public.update_store_order_status(uuid,text) to authenticated;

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
    select coalesce(sum(total_quantity),0)::integer
    from public.store_orders
    where status in ('approved','postponed','delivered')
  );
end;
$$;
revoke all on function public.store_sales_summary() from public, anon;
grant execute on function public.store_sales_summary() to authenticated;
