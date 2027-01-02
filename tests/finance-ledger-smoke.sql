insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
select set_config('test.is_store_admin','true',false);
select set_config('test.has_store_admin_mfa','true',false);
insert into public.store_cash_drawer_sessions(id,status)
values ('00000000-0000-4000-8000-000000000010','open');
insert into public.store_orders(id,status,payment_method,total,cash_received_total)
values
 ('00000000-0000-4000-8000-000000000101','delivered','cod',100,0),
 ('00000000-0000-4000-8000-000000000102','delivered','instapay',200,0),
 ('00000000-0000-4000-8000-000000000103','delivered','cod',50,15);
-- Historical delivered orders must remain undated when the source has no delivery date.
DO 'BEGIN
  IF (SELECT delivered_at FROM public.store_orders WHERE id = ''00000000-0000-4000-8000-000000000099'') IS NOT NULL THEN
    RAISE EXCEPTION ''historical delivered_at was fabricated'';
  END IF;
  UPDATE public.store_orders SET status = ''approved'' WHERE id = ''00000000-0000-4000-8000-000000000101'';
  UPDATE public.store_orders SET status = ''delivered'' WHERE id = ''00000000-0000-4000-8000-000000000101'';
  IF (SELECT delivered_at FROM public.store_orders WHERE id = ''00000000-0000-4000-8000-000000000101'') IS NULL THEN
    RAISE EXCEPTION ''new delivery transition did not receive delivered_at'';
  END IF;
END';

insert into public.store_cash_drawer_movements(session_id,movement_type,direction,amount,related_order_id,description,created_by,idempotency_key)
values ('00000000-0000-4000-8000-000000000010','order_cash_receipt','in',15,'00000000-0000-4000-8000-000000000103','legacy receipt before migration','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000206');
do $$
declare
  v_cash uuid; v_cash_retry uuid; v_claim uuid; v_rejected uuid; v_legacy_reconciled uuid; v_refund uuid; v_summary jsonb;
begin
  v_cash := public.admin_record_order_cash_receipt('00000000-0000-4000-8000-000000000101',30,'00000000-0000-4000-8000-000000000201');
  v_cash_retry := public.admin_record_order_cash_receipt('00000000-0000-4000-8000-000000000101',30,'00000000-0000-4000-8000-000000000201');
  if v_cash <> v_cash_retry then raise exception 'cash idempotency failed'; end if;
  begin
    perform public.admin_record_order_cash_receipt('00000000-0000-4000-8000-000000000101',31,'00000000-0000-4000-8000-000000000201');
    raise exception 'cash idempotency payload mismatch was accepted';
  exception when others then
    if sqlerrm = 'cash idempotency payload mismatch was accepted' then raise; end if;
  end;
  v_legacy_reconciled := public.admin_record_order_cash_receipt('00000000-0000-4000-8000-000000000103',15,'00000000-0000-4000-8000-000000000206');
  if (select cash_received_total from public.store_orders where id='00000000-0000-4000-8000-000000000103') <> 15 then raise exception 'legacy retry double-counted cash_received_total'; end if;
  if (select related_receipt_id from public.store_cash_drawer_movements where idempotency_key='00000000-0000-4000-8000-000000000206') is distinct from v_legacy_reconciled then raise exception 'legacy cash movement was not linked to ledger receipt'; end if;
  v_claim := public.admin_create_payment_claim('00000000-0000-4000-8000-000000000102',80,'instapay','TEST-INSTA-001',null,'pending transfer','00000000-0000-4000-8000-000000000202');
  if public.admin_create_payment_claim('00000000-0000-4000-8000-000000000102',80,'instapay','TEST-INSTA-001',null,'pending transfer','00000000-0000-4000-8000-000000000202') <> v_claim then raise exception 'matching claim retry returned a different receipt'; end if;
  begin
    perform public.admin_create_payment_claim('00000000-0000-4000-8000-000000000102',81,'instapay','TEST-INSTA-001',null,'pending transfer','00000000-0000-4000-8000-000000000202');
    raise exception 'claim idempotency payload mismatch was accepted';
  exception when others then
    if sqlerrm = 'claim idempotency payload mismatch was accepted' then raise; end if;
  end;
  v_summary := public.store_payment_ledger_summary();
  if (v_summary->>'gross_collected')::numeric <> 45 then raise exception 'pending electronic transfer was included: %',v_summary; end if;
  perform public.admin_review_payment_receipt(v_claim,'confirmed','verified in test');
  v_summary := public.store_payment_ledger_summary();
  if (v_summary->>'gross_collected')::numeric <> 125 then raise exception 'confirmed electronic transfer missing: %',v_summary; end if;
  v_refund := public.admin_record_payment_refund(v_claim,20,'TEST-REFUND-001','partial electronic refund','00000000-0000-4000-8000-000000000203');
  if public.admin_record_payment_refund(v_claim,20,'TEST-REFUND-001','partial electronic refund','00000000-0000-4000-8000-000000000203') <> v_refund then raise exception 'matching refund retry returned a different receipt'; end if;
  begin
    perform public.admin_record_payment_refund(v_claim,21,'TEST-REFUND-001','partial electronic refund','00000000-0000-4000-8000-000000000203');
    raise exception 'refund idempotency payload mismatch was accepted';
  exception when others then
    if sqlerrm = 'refund idempotency payload mismatch was accepted' then raise; end if;
  end;
  v_summary := public.store_payment_ledger_summary();
  if (v_summary->>'net_collected')::numeric <> 105 or (v_summary->>'refund_total')::numeric <> 20 then raise exception 'electronic refund calculation failed: %',v_summary; end if;
  if not exists (
    select 1 from public.store_payment_receipt_order_totals() totals
    where totals.order_id = '00000000-0000-4000-8000-000000000102'
      and totals.electronic_collections = 80
      and totals.refunds = 20
  ) then raise exception 'per-order receipt aggregate did not reflect confirmed collection and refund'; end if;
  if exists (
    select 1 from public.store_payment_receipt_order_totals() totals
    where totals.order_id = '00000000-0000-4000-8000-000000000101'
      and totals.electronic_collections <> 0
  ) then raise exception 'cash-only receipt was incorrectly counted as electronic'; end if;
  perform public.admin_record_payment_refund(v_cash,10,'TEST-CASH-REFUND','partial cash refund','00000000-0000-4000-8000-000000000204');
  v_summary := public.store_payment_ledger_summary();
  if (v_summary->>'cod_collected')::numeric <> 45 or (v_summary->>'net_collected')::numeric <> 95 or (v_summary->>'remaining_total')::numeric <> 265 then raise exception 'cash refund or remaining balance calculation failed: %',v_summary; end if;
  v_rejected := public.admin_create_payment_claim('00000000-0000-4000-8000-000000000102',10,'instapay','TEST-INSTA-REJECT',null,'rejection test','00000000-0000-4000-8000-000000000205');
  perform public.admin_review_payment_receipt(v_rejected,'rejected','not found at bank');
  v_summary := public.store_payment_ledger_summary();
  if (v_summary->>'net_collected')::numeric <> 95 then raise exception 'rejected transfer changed collected total: %',v_summary; end if;
  if (select count(*) from public.store_cash_drawer_movements) <> 3 then raise exception 'expected three cash drawer movements'; end if;
  if not (select relrowsecurity from pg_class where oid='public.store_payment_receipts'::regclass) then raise exception 'RLS is not enabled'; end if;
  if has_table_privilege('authenticated','public.store_payment_receipts','INSERT') then raise exception 'authenticated must not write directly to receipts'; end if;
  if not has_table_privilege('authenticated','public.store_payment_receipts','SELECT') then raise exception 'authenticated should have SELECT subject to MFA RLS'; end if;
  if (select coalesce(sum(case when direction='in' then amount else -amount end),0) from public.store_cash_drawer_movements ) <> 35 then raise exception 'cash drawer net movement should be 35'; end if;
  perform set_config('test.is_store_admin','false',true);
  begin
    perform public.store_payment_ledger_summary();
    raise exception 'non-admin was allowed to read the ledger summary';
  exception when others then
    if sqlerrm = 'non-admin was allowed to read the ledger summary' then raise; end if;
  end;
end $$;
