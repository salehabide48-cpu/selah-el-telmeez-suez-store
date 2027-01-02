create or replace function public.save_store_product_admin_v2(
  p_product_id bigint,
  p_education text,
  p_category text,
  p_grade text,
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
  if auth.uid() is null
     or not public.is_store_admin()
     or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  if p_product_id is null
     or nullif(btrim(p_education), '') is null
     or nullif(btrim(p_category), '') is null
     or nullif(btrim(p_grade), '') is null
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
  set education = btrim(p_education),
      category = btrim(p_category),
      grade = btrim(p_grade),
      "OriginalPrice" = p_original_price,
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
    'education', btrim(p_education),
    'category', btrim(p_category),
    'grade', btrim(p_grade),
    'saved', true
  );
end;
$function$;

revoke all on function public.save_store_product_admin_v2(bigint, text, text, text, numeric, numeric, bigint, numeric) from public, anon;
grant execute on function public.save_store_product_admin_v2(bigint, text, text, text, numeric, numeric, bigint, numeric) to authenticated;

revoke all on function public.get_admin_product_costs() from public, anon;
grant execute on function public.get_admin_product_costs() to authenticated;

revoke all on function public.save_store_product_admin(bigint, numeric, numeric, bigint, numeric) from public, anon;
grant execute on function public.save_store_product_admin(bigint, numeric, numeric, bigint, numeric) to authenticated;
