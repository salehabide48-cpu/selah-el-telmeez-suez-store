-- Invoice-first order workflow and explicitly recorded cash-drawer receipts.
alter table public.store_orders
  add column if not exists client_request_id uuid,
  add column if not exists cash_received_total numeric(12,2) not null default 0;
create unique index if not exists store_orders_client_request_id_uidx
  on public.store_orders(client_request_id) where client_request_id is not null;

alter table public.store_orders
  add column if not exists status text not null default 'pending_approval',
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references auth.users(id),
  add column if not exists admin_note text,
  add column if not exists inventory_deducted boolean not null default false;

-- Preserve the two existing historical orders in the sales target without retroactively changing stock.
-- Remove the legacy status constraint before mapping its old values to the new workflow.
alter table public.store_orders
  drop constraint if exists store_orders_status_check;

-- Older staging/production order states represent orders already accepted by the former workflow.
-- Preserve them in sales history without retroactively changing inventory.
update public.store_orders
set status = case when status = 'pending' then 'pending_approval' else 'approved' end,
    approved_at = case when status = 'pending' then approved_at else coalesce(approved_at, created_at) end
where status in ('pending','invoice_sent','pending_approval')
  and rejected_at is null
  and created_at < now();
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
  using (public.is_store_admin() and public.has_store_admin_mfa());

-- The request is stored as a draft invoice. It does not decrement inventory or count toward the target.
-- Remove both the previous UUID-returning signature and the older legacy signature.
drop function if exists public.submit_store_order(text, text, text, text, jsonb);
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


-- Cash drawer: money is recorded only after an administrator confirms actual receipt.
create table if not exists public.store_cash_drawer_sessions (
  id uuid primary key default gen_random_uuid(),
  opened_by uuid not null references auth.users(id),
  opened_at timestamptz not null default now(),
  opening_balance numeric(12,2) not null check (opening_balance >= 0),
  closed_by uuid references auth.users(id),
  closed_at timestamptz,
  counted_balance numeric(12,2),
  status text not null default 'open' check (status in ('open','closed')),
  note text not null default ''
);
create unique index if not exists store_cash_drawer_one_open_session_uidx
  on public.store_cash_drawer_sessions(status) where status = 'open';

create table if not exists public.store_cash_drawer_movements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.store_cash_drawer_sessions(id),
  movement_type text not null check (movement_type in ('order_cash_receipt','expense')),
  direction text not null check (direction in ('in','out')),
  amount numeric(12,2) not null check (amount > 0),
  related_order_id uuid references public.store_orders(id),
  description text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  idempotency_key uuid
);
-- Staging may already contain the original drawer tables; extend them without dropping history.
alter table public.store_cash_drawer_movements
  add column if not exists related_order_id uuid references public.store_orders(id);
alter table public.store_cash_drawer_movements
  drop constraint if exists store_cash_drawer_movements_movement_type_check;
alter table public.store_cash_drawer_movements
  add constraint store_cash_drawer_movements_movement_type_check
  check (movement_type in ('cash_collection','expense','deposit','withdrawal','refund','adjustment','order_cash_receipt'));
create unique index if not exists store_cash_drawer_movement_idempotency_uidx
  on public.store_cash_drawer_movements(idempotency_key) where idempotency_key is not null;
create index if not exists store_cash_drawer_movements_session_created_idx
  on public.store_cash_drawer_movements(session_id, created_at desc);

alter table public.store_cash_drawer_sessions enable row level security;
alter table public.store_cash_drawer_movements enable row level security;
revoke all on public.store_cash_drawer_sessions, public.store_cash_drawer_movements from anon, authenticated;
grant select on public.store_cash_drawer_sessions, public.store_cash_drawer_movements to authenticated;
drop policy if exists "Verified admins can read cash drawer sessions" on public.store_cash_drawer_sessions;
drop policy if exists "Verified admins can read cash drawer movements" on public.store_cash_drawer_movements;
drop policy if exists "MFA admins can view cash drawer sessions" on public.store_cash_drawer_sessions;
create policy "MFA admins can view cash drawer sessions"
  on public.store_cash_drawer_sessions for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());
drop policy if exists "MFA admins can view cash drawer movements" on public.store_cash_drawer_movements;
create policy "MFA admins can view cash drawer movements"
  on public.store_cash_drawer_movements for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());

create or replace function public.admin_open_cash_drawer(p_opening_balance numeric, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_opening_balance is null or p_opening_balance < 0 then raise exception 'Opening balance must be zero or more.'; end if;
  insert into public.store_cash_drawer_sessions(opened_by, opening_balance, note)
  values (auth.uid(), p_opening_balance, left(trim(coalesce(p_note,'')),500))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'يوجد درج خزينة مفتوح بالفعل.';
end;
$$;
revoke all on function public.admin_open_cash_drawer(numeric,text) from public, anon;
grant execute on function public.admin_open_cash_drawer(numeric,text) to authenticated;

create or replace function public.admin_add_drawer_expense(p_amount numeric, p_description text, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_session uuid; v_id uuid;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then raise exception 'A verified administrator session is required.'; end if;
  if p_amount is null or p_amount <= 0 or length(trim(coalesce(p_description,''))) < 2 or p_idempotency_key is null then
    raise exception 'بيانات المصروف غير صحيحة.';
  end if;
  select id into v_session from public.store_cash_drawer_sessions where status='open' for update;
  if v_session is null then raise exception 'افتح درج الخزينة أولًا.'; end if;
  select id into v_id from public.store_cash_drawer_movements where idempotency_key=p_idempotency_key;
  if v_id is not null then return v_id; end if;
  insert into public.store_cash_drawer_movements(session_id,movement_type,direction,amount,description,created_by,idempotency_key)
  values(v_session,'expense','out',p_amount,left(trim(p_description),500),auth.uid(),p_idempotency_key)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_add_drawer_expense(numeric,text,uuid) from public, anon;
grant execute on function public.admin_add_drawer_expense(numeric,text,uuid) to authenticated;

create or replace function public.admin_record_order_cash_receipt(p_order_id uuid, p_amount numeric, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_order public.store_orders%rowtype; v_session uuid; v_id uuid; v_existing public.store_cash_drawer_movements%rowtype;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then raise exception 'A verified administrator session is required.'; end if;
  if p_order_id is null or p_amount is null or p_amount <= 0 or p_idempotency_key is null then raise exception 'بيانات المقبوض غير صحيحة.'; end if;
  select * into v_existing from public.store_cash_drawer_movements where idempotency_key=p_idempotency_key;
  if found then return v_existing.id; end if;
  select * into v_order from public.store_orders where id=p_order_id for update;
  if not found then raise exception 'الطلب غير موجود.'; end if;
  if v_order.status <> 'delivered' or v_order.payment_method <> 'cod' then
    raise exception 'يسجل الدرج فقط نقدية طلب تم تسليمه بالفعل.';
  end if;
  if coalesce(v_order.cash_received_total,0) + p_amount > v_order.total then
    raise exception 'المبلغ يتجاوز المتبقي من الفاتورة.';
  end if;
  select id into v_session from public.store_cash_drawer_sessions where status='open' for update;
  if v_session is null then raise exception 'افتح درج الخزينة أولًا.'; end if;
  insert into public.store_cash_drawer_movements(session_id,movement_type,direction,amount,related_order_id,description,created_by,idempotency_key)
  values(v_session,'order_cash_receipt','in',p_amount,v_order.id,'تحصيل نقدي للطلب '||left(v_order.id::text,8),auth.uid(),p_idempotency_key)
  returning id into v_id;
  update public.store_orders set cash_received_total=coalesce(cash_received_total,0)+p_amount where id=v_order.id;
  return v_id;
end;
$$;
revoke all on function public.admin_record_order_cash_receipt(uuid,numeric,uuid) from public, anon;
grant execute on function public.admin_record_order_cash_receipt(uuid,numeric,uuid) to authenticated;

create or replace function public.admin_close_cash_drawer(p_counted_balance numeric)
returns numeric language plpgsql security definer set search_path = '' as $$
declare v_session public.store_cash_drawer_sessions%rowtype; v_expected numeric(12,2);
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then raise exception 'A verified administrator session is required.'; end if;
  if p_counted_balance is null or p_counted_balance < 0 then raise exception 'رصيد الجرد غير صحيح.'; end if;
  select * into v_session from public.store_cash_drawer_sessions where status='open' for update;
  if not found then raise exception 'لا يوجد درج مفتوح.'; end if;
  select v_session.opening_balance + coalesce(sum(case when direction='in' then amount else -amount end),0)
    into v_expected from public.store_cash_drawer_movements where session_id=v_session.id;
  update public.store_cash_drawer_sessions set status='closed',closed_by=auth.uid(),closed_at=now(),counted_balance=p_counted_balance where id=v_session.id;
  return v_expected;
end;
$$;
revoke all on function public.admin_close_cash_drawer(numeric) from public, anon;
grant execute on function public.admin_close_cash_drawer(numeric) to authenticated;
