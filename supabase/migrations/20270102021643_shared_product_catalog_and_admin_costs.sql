create table if not exists public.store_product_costs (
  product_id bigint primary key references public."Subjects"(id) on delete cascade,
  cost_price numeric not null check (cost_price >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.store_product_costs enable row level security;
revoke all on table public.store_product_costs from anon, authenticated;

create or replace function public.get_admin_product_costs()
returns table(product_id bigint, cost_price numeric)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  return query
    select c.product_id, c.cost_price
    from public.store_product_costs c
    order by c.product_id;
end;
$function$;

create or replace function public.save_store_product_admin(
  p_product_id bigint,
  p_original_price numeric,
  p_discount_rate numeric,
  p_stock bigint,
  p_cost_price numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text;
  v_stock_before bigint;
  v_price numeric(12,2);
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_product_id is null
     or p_original_price is null or p_original_price <= 0
     or p_discount_rate is null or p_discount_rate < 0 or p_discount_rate > 1
     or p_stock is null or p_stock < 0 or p_stock > 2147483647
     or p_cost_price is null or p_cost_price < 0 then
    raise exception 'Invalid product values.';
  end if;

  v_price := round(p_original_price * (1 - p_discount_rate), 2);

  select s."Name", coalesce(s."Stock", 0)
    into v_name, v_stock_before
  from public."Subjects" s
  where s.id = p_product_id
  for update;

  if not found then
    raise exception 'Product not found.';
  end if;

  update public."Subjects"
  set "OriginalPrice" = p_original_price,
      "DiscountRate" = p_discount_rate,
      "DiscountValue" = round(p_original_price * p_discount_rate, 2),
      "Price" = v_price,
      "Stock" = p_stock,
      stock = p_stock
  where id = p_product_id;

  if v_stock_before <> p_stock then
    insert into public.store_inventory_movements (
      product_id, product_name, movement_type, quantity_delta,
      stock_before, stock_after, created_by
    ) values (
      p_product_id, v_name, 'admin_adjustment',
      (p_stock - v_stock_before)::integer,
      v_stock_before, p_stock, auth.uid()
    );
  end if;

  insert into public.store_product_costs(product_id, cost_price, updated_at, updated_by)
  values (p_product_id, p_cost_price, now(), auth.uid())
  on conflict (product_id) do update
    set cost_price = excluded.cost_price,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  return jsonb_build_object(
    'product_id', p_product_id,
    'price', v_price,
    'stock', p_stock,
    'saved', true
  );
end;
$function$;
