-- Enforce MFA for every direct read/update policy on sensitive admin tables.
-- This is a separate migration so it also repairs databases where the initial
-- WebAuthn migration was already applied before this hardening was added.

do $$
declare
  policy_row record;
begin
  for policy_row in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('store_orders', 'store_settings')
  loop
    execute format(
      'drop policy %I on %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  end loop;
end;
$$;

-- Remove any unexpected grants and restore only the privileges needed by
-- the storefront and MFA-verified administrators.
revoke all on table public.store_orders, public.store_settings from anon, authenticated;
grant select on table public.store_orders to authenticated;
grant select, update on table public.store_settings to authenticated;

create policy "MFA verified admins can view store orders"
  on public.store_orders for select to authenticated
  using (public.has_store_admin_mfa());

create policy "MFA verified admins can read store settings"
  on public.store_settings for select to authenticated
  using (public.has_store_admin_mfa());

create policy "MFA verified admins can update store settings"
  on public.store_settings for update to authenticated
  using (public.has_store_admin_mfa())
  with check (public.has_store_admin_mfa());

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
    select coalesce(sum(total_quantity), 0)::integer
    from public.store_orders
  );
end;
$$;

revoke all on function public.store_sales_summary() from public, anon;
grant execute on function public.store_sales_summary() to authenticated;
