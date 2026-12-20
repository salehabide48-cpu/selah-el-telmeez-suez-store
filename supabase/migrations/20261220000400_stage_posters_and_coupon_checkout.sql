-- Stage-specific promotional posters and coupon purchases through the normal invoice workflow.
alter table public.store_orders
  add column if not exists book_quantity integer not null default 0,
  add column if not exists coupon_quantity integer not null default 0;

-- Existing orders were book-only, so preserve their book quantities.
update public.store_orders
set book_quantity = total_quantity,
    coupon_quantity = 0
where book_quantity = 0 and coupon_quantity = 0;

-- Coupon units are distinct stock items from books in Subjects.
alter table public.store_inventory_movements
  alter column product_id drop not null,
  add column if not exists coupon_id text references public.store_app_coupons(id);

alter table public.store_inventory_movements
  drop constraint if exists store_inventory_movements_item_reference_check;
alter table public.store_inventory_movements
  add constraint store_inventory_movements_item_reference_check
  check (
    (product_id is not null and coupon_id is null)
    or (product_id is null and coupon_id is not null)
  );

create unique index if not exists store_inventory_movements_order_coupon_type_uidx
  on public.store_inventory_movements(order_id, coupon_id, movement_type)
  where coupon_id is not null;

create table if not exists public.store_stage_posters (
  slot_key text primary key check (slot_key in (
    'primary-english-before',
    'primary-before',
    'preparatory-before',
    'preparatory-after'
  )),
  title text not null default '',
  image_url text,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.store_stage_posters enable row level security;
revoke all on public.store_stage_posters from anon, authenticated;
grant select on public.store_stage_posters to anon, authenticated;
grant insert, update on public.store_stage_posters to authenticated;

drop policy if exists "Anyone can read active stage posters" on public.store_stage_posters;
create policy "Anyone can read active stage posters"
  on public.store_stage_posters for select to anon, authenticated
  using (active is true);

drop policy if exists "Verified admins can manage stage posters" on public.store_stage_posters;
create policy "Verified admins can manage stage posters"
  on public.store_stage_posters for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

create or replace function public.submit_store_order(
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
  v_total_quantity integer := 0;
  v_book_quantity integer := 0;
  v_coupon_quantity integer := 0;
  v_price_total numeric(12,2) := 0;
  v_item jsonb;
  v_item_type text;
  v_product_id bigint;
  v_coupon_id text;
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

  select * into v_existing from public.store_orders where client_request_id = p_request_id;
  if found then
    return jsonb_build_object(
      'id',v_existing.id,'status',v_existing.status,'total',v_existing.total,
      'total_quantity',v_existing.total_quantity,'book_quantity',coalesce(v_existing.book_quantity,v_existing.total_quantity),
      'coupon_quantity',coalesce(v_existing.coupon_quantity,0),'items',v_existing.items
    );
  end if;

  if not public.storefront_orders_enabled() then
    raise exception 'Store orders are temporarily disabled.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as x(value)
    where jsonb_typeof(value) <> 'object'
       or coalesce(value->>'item_type','book') not in ('book','coupon')
       or coalesce(value->>'quantity','') !~ '^[1-9][0-9]{0,2}$'
       or (
         coalesce(value->>'item_type','book') = 'book'
         and coalesce(value->>'product_id','') !~ '^[1-9][0-9]{0,17}$'
       )
       or (
         value->>'item_type' = 'coupon'
         and length(trim(coalesce(value->>'coupon_id',''))) not between 3 and 80
       )
  ) then
    raise exception 'Invalid order items.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as x(value)
    group by coalesce(value->>'item_type','book'),
      case when coalesce(value->>'item_type','book') = 'book'
        then value->>'product_id' else value->>'coupon_id' end
    having count(*) > 1
  ) then
    raise exception 'Duplicate order lines are not allowed.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_item_type := coalesce(v_item->>'item_type','book');
    v_item_quantity := (v_item->>'quantity')::integer;
    v_product_name := null;
    v_product_price := null;
    v_stock := null;

    if v_item_type = 'book' then
      v_product_id := (v_item->>'product_id')::bigint;
      select s."Name",s."Price",coalesce(s."Stock",0)
        into v_product_name,v_product_price,v_stock
      from public."Subjects" s
      where s.id=v_product_id and s.is_active is true;
      if not found or v_product_name is null or v_product_price is null or v_product_price <= 0 then
        raise exception 'A selected book is unavailable.';
      end if;
      v_book_quantity := v_book_quantity + v_item_quantity;
    else
      v_coupon_id := v_item->>'coupon_id';
      select c.title,c.price,coalesce(c.stock,0)
        into v_product_name,v_product_price,v_stock
      from public.store_app_coupons c
      where c.id=v_coupon_id and c.active is true;
      if not found or v_product_name is null or v_product_price is null or v_product_price <= 0 then
        raise exception 'هذا الكوبون غير جاهز للبيع بعد.';
      end if;
      v_coupon_quantity := v_coupon_quantity + v_item_quantity;
    end if;

    if v_stock < v_item_quantity then
      raise exception 'Insufficient stock for item: %.',v_product_name;
    end if;

    v_total_quantity := v_total_quantity + v_item_quantity;
    if v_total_quantity > 5000 then raise exception 'Invalid order totals.'; end if;
    v_price_total := v_price_total + (v_item_quantity * v_product_price);
    if v_price_total > 9999999999.99 then raise exception 'Invalid order totals.'; end if;

    if v_item_type = 'book' then
      v_canonical_items := v_canonical_items || jsonb_build_array(jsonb_build_object(
        'item_type','book','product_id',v_product_id::text,'product_name',v_product_name,
        'quantity',v_item_quantity,'unit_price',v_product_price
      ));
    else
      v_canonical_items := v_canonical_items || jsonb_build_array(jsonb_build_object(
        'item_type','coupon','coupon_id',v_coupon_id,'product_name',v_product_name,
        'quantity',v_item_quantity,'unit_price',v_product_price
      ));
    end if;
  end loop;

  if v_total_quantity < 1 or v_price_total <= 0 then raise exception 'Invalid order totals.'; end if;

  insert into public.store_orders(
    client_request_id,customer_name,customer_phone,delivery_address,payment_method,
    items,total_quantity,book_quantity,coupon_quantity,total,status,inventory_deducted
  ) values (
    p_request_id,trim(p_customer_name),trim(p_customer_phone),trim(p_delivery_address),p_payment_method,
    v_canonical_items,v_total_quantity,v_book_quantity,v_coupon_quantity,v_price_total,'pending_approval',false
  )
  on conflict (client_request_id) where client_request_id is not null do nothing
  returning id into v_order_id;

  if v_order_id is null then
    select * into v_existing from public.store_orders where client_request_id=p_request_id;
    if not found then raise exception 'The order could not be saved safely. Please retry.'; end if;
    return jsonb_build_object(
      'id',v_existing.id,'status',v_existing.status,'total',v_existing.total,
      'total_quantity',v_existing.total_quantity,'book_quantity',coalesce(v_existing.book_quantity,v_existing.total_quantity),
      'coupon_quantity',coalesce(v_existing.coupon_quantity,0),'items',v_existing.items
    );
  end if;

  return jsonb_build_object(
    'id',v_order_id,'status','pending_approval','total',v_price_total,
    'total_quantity',v_total_quantity,'book_quantity',v_book_quantity,
    'coupon_quantity',v_coupon_quantity,'items',v_canonical_items
  );
end;
$$;
revoke all on function public.submit_store_order(uuid,text,text,text,text,jsonb) from public, anon;
grant execute on function public.submit_store_order(uuid,text,text,text,text,jsonb) to anon, authenticated;

create or replace function public.approve_store_order(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_order public.store_orders%rowtype;
  v_line record;
  v_product_name text;
  v_stock_before bigint;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  select * into v_order from public.store_orders where id=p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status <> 'pending_approval' then raise exception 'Only pending invoices can be approved.'; end if;

  for v_line in
    select item_type,product_id,coupon_id,sum(quantity)::integer as quantity
    from (
      select coalesce(value->>'item_type','book') as item_type,
        case when coalesce(value->>'item_type','book')='book' then (value->>'product_id')::bigint end as product_id,
        case when value->>'item_type'='coupon' then value->>'coupon_id' end as coupon_id,
        (value->>'quantity')::integer as quantity
      from jsonb_array_elements(v_order.items)
    ) lines
    group by item_type,product_id,coupon_id
    order by item_type,coalesce(product_id::text,coupon_id)
  loop
    if v_line.item_type='book' then
      select s."Name",coalesce(s."Stock",0) into v_product_name,v_stock_before
      from public."Subjects" s where s.id=v_line.product_id and s.is_active is true for update;
      if not found then raise exception 'A book in this invoice is no longer available.'; end if;
      if v_stock_before < v_line.quantity then
        raise exception 'Insufficient current stock for % (available %, requested %).',v_product_name,v_stock_before,v_line.quantity;
      end if;
      update public."Subjects" set "Stock"=v_stock_before-v_line.quantity where id=v_line.product_id;
      insert into public.store_inventory_movements(order_id,product_id,coupon_id,product_name,movement_type,quantity_delta,stock_before,stock_after,created_by)
      values(v_order.id,v_line.product_id,null,v_product_name,'sale_approval',-v_line.quantity,v_stock_before,v_stock_before-v_line.quantity,auth.uid());
    else
      select c.title,coalesce(c.stock,0) into v_product_name,v_stock_before
      from public.store_app_coupons c where c.id=v_line.coupon_id and c.active is true for update;
      if not found then raise exception 'A coupon in this invoice is no longer available.'; end if;
      if v_stock_before < v_line.quantity then
        raise exception 'Insufficient coupon stock for % (available %, requested %).',v_product_name,v_stock_before,v_line.quantity;
      end if;
      update public.store_app_coupons set stock=v_stock_before-v_line.quantity,updated_at=now() where id=v_line.coupon_id;
      insert into public.store_inventory_movements(order_id,product_id,coupon_id,product_name,movement_type,quantity_delta,stock_before,stock_after,created_by)
      values(v_order.id,null,v_line.coupon_id,v_product_name,'sale_approval',-v_line.quantity,v_stock_before,v_stock_before-v_line.quantity,auth.uid());
    end if;
  end loop;

  update public.store_orders set status='approved',approved_at=now(),approved_by=auth.uid(),inventory_deducted=true,admin_note=null
  where id=v_order.id;
  return v_order.id;
end;
$$;
revoke all on function public.approve_store_order(uuid) from public,anon;
grant execute on function public.approve_store_order(uuid) to authenticated;

create or replace function public.update_store_order_status(p_order_id uuid,p_status text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_order public.store_orders%rowtype;
  v_line record;
  v_product_name text;
  v_stock_before bigint;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_status not in ('postponed','delivered','cancelled') then raise exception 'Invalid order status.'; end if;
  select * into v_order from public.store_orders where id=p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status not in ('approved','postponed') then raise exception 'Only approved orders can change delivery status.'; end if;

  if p_status='cancelled' and v_order.inventory_deducted then
    for v_line in
      select item_type,product_id,coupon_id,sum(quantity)::integer as quantity
      from (
        select coalesce(value->>'item_type','book') as item_type,
          case when coalesce(value->>'item_type','book')='book' then (value->>'product_id')::bigint end as product_id,
          case when value->>'item_type'='coupon' then value->>'coupon_id' end as coupon_id,
          (value->>'quantity')::integer as quantity
        from jsonb_array_elements(v_order.items)
      ) lines
      group by item_type,product_id,coupon_id
      order by item_type,coalesce(product_id::text,coupon_id)
    loop
      if v_line.item_type='book' then
        select s."Name",coalesce(s."Stock",0) into v_product_name,v_stock_before
        from public."Subjects" s where s.id=v_line.product_id for update;
        if not found then raise exception 'Cannot restore stock: a book record is missing.'; end if;
        update public."Subjects" set "Stock"=v_stock_before+v_line.quantity where id=v_line.product_id;
        insert into public.store_inventory_movements(order_id,product_id,coupon_id,product_name,movement_type,quantity_delta,stock_before,stock_after,created_by)
        values(v_order.id,v_line.product_id,null,v_product_name,'order_cancel_restock',v_line.quantity,v_stock_before,v_stock_before+v_line.quantity,auth.uid());
      else
        select c.title,coalesce(c.stock,0) into v_product_name,v_stock_before
        from public.store_app_coupons c where c.id=v_line.coupon_id for update;
        if not found then raise exception 'Cannot restore stock: a coupon record is missing.'; end if;
        update public.store_app_coupons set stock=v_stock_before+v_line.quantity,updated_at=now() where id=v_line.coupon_id;
        insert into public.store_inventory_movements(order_id,product_id,coupon_id,product_name,movement_type,quantity_delta,stock_before,stock_after,created_by)
        values(v_order.id,null,v_line.coupon_id,v_product_name,'order_cancel_restock',v_line.quantity,v_stock_before,v_stock_before+v_line.quantity,auth.uid());
      end if;
    end loop;
  end if;

  update public.store_orders set status=p_status,inventory_deducted=case when p_status='cancelled' then false else inventory_deducted end
  where id=v_order.id;
  return v_order.id;
end;
$$;
revoke all on function public.update_store_order_status(uuid,text) from public,anon;
grant execute on function public.update_store_order_status(uuid,text) to authenticated;

create or replace function public.store_sales_summary()
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  return (
    select coalesce(sum(book_quantity),0)::integer
    from public.store_orders
    where status in ('approved','postponed','delivered')
  );
end;
$$;
revoke all on function public.store_sales_summary() from public,anon;
grant execute on function public.store_sales_summary() to authenticated;
