-- Exercise payment receipt RLS as the authenticated role, not as the table owner.
-- The fixture's test flags simulate the admin/MFA RPC results for each request.
insert into auth.users(id)
values ('00000000-0000-4000-8000-000000000002')
on conflict (id) do nothing;

-- A verified administrator can read receipts.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
select set_config('test.is_store_admin','true',false);
select set_config('test.has_store_admin_mfa','true',false);
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.store_payment_receipts;
  if v_count < 1 then raise exception 'MFA-verified admin could not read payment receipts'; end if;
end $$;

-- An admin without a current MFA session must see no rows.
select set_config('test.has_store_admin_mfa','false',false);
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.store_payment_receipts;
  if v_count <> 0 then raise exception 'Admin without MFA read payment receipts'; end if;
end $$;

-- A normal authenticated user must see no rows, even if the MFA test flag is true.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
select set_config('test.is_store_admin','false',false);
select set_config('test.has_store_admin_mfa','true',false);
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.store_payment_receipts;
  if v_count <> 0 then raise exception 'Non-admin authenticated user read payment receipts'; end if;
end $$;

-- Authenticated users cannot insert directly; all writes must pass through guarded RPCs.
do $$
begin
  begin
    insert into public.store_payment_receipts(
      order_id, entry_type, payment_method, amount, status, idempotency_key
    ) values (
      '00000000-0000-4000-8000-000000000101',
      'collection','cod',1,'confirmed','00000000-0000-4000-8000-000000000299'
    );
    raise exception 'Authenticated user inserted a payment receipt directly';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
