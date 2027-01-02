-- Read-only cost access for the verified store administrator.
-- Cost rows remain protected by RLS; this function returns them only after
-- checking both store-admin membership and the current MFA session.

create or replace function public.get_store_product_costs_admin_v1()
returns table (
  product_id bigint,
  cost_price numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not public.is_store_admin()
     or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  return query
  select c.product_id, c.cost_price
  from public.store_product_costs c
  order by c.product_id;
end;
$$;

revoke all on function public.get_store_product_costs_admin_v1() from public;
revoke all on function public.get_store_product_costs_admin_v1() from anon;
grant execute on function public.get_store_product_costs_admin_v1() to authenticated;
