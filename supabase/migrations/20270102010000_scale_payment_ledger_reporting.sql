-- Aggregate confirmed electronic collections and completed refunds per invoice.
-- This keeps the admin browser from downloading the full payment history just to
-- calculate outstanding balances. The UI separately loads only the latest 100 rows.
create or replace function public.store_payment_receipt_order_totals()
returns table (
  order_id uuid,
  electronic_collections numeric,
  refunds numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  return query
  select
    receipt.order_id,
    coalesce(sum(receipt.amount) filter (
      where receipt.entry_type = 'collection'
        and receipt.status = 'confirmed'
        and receipt.payment_method in ('instapay', 'vodafone')
    ), 0)::numeric as electronic_collections,
    coalesce(sum(receipt.amount) filter (
      where receipt.entry_type = 'refund'
        and receipt.status = 'refunded'
    ), 0)::numeric as refunds
  from public.store_payment_receipts as receipt
  group by receipt.order_id;
end;
$$;

revoke all on function public.store_payment_receipt_order_totals() from public, anon;
grant execute on function public.store_payment_receipt_order_totals() to authenticated;
