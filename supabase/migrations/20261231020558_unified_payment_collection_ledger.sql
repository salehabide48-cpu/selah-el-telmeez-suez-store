-- Unified payment collection ledger for the existing invoice and cash-drawer workflow.
-- This migration is additive. It does not rewrite historical receipts or apply itself to production.

alter table public.store_orders
  add column if not exists delivered_at timestamptz;

alter table public.store_cash_drawer_movements
  add column if not exists related_receipt_id uuid;

create index if not exists store_orders_delivered_at_idx
  on public.store_orders(delivered_at desc)
  where status = 'delivered';

-- Historical created_at is not proof of actual delivery. Keep delivered_at NULL for
-- orders that were already delivered before this migration; the trigger below records
-- timestamps only when an order transitions to delivered after this migration.

create table if not exists public.store_payment_receipts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.store_orders(id) on delete restrict,
  entry_type text not null default 'collection'
    check (entry_type in ('collection','refund')),
  payment_method text not null
    check (payment_method in ('cod','instapay','vodafone')),
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending_review'
    check (status in ('pending_review','confirmed','rejected','refunded')),
  transaction_reference text,
  proof_url text,
  note text not null default '',
  original_receipt_id uuid references public.store_payment_receipts(id) on delete restrict,
  idempotency_key uuid not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  reviewed_note text,
  constraint store_payment_receipts_reference_length
    check (transaction_reference is null or char_length(btrim(transaction_reference)) between 1 and 180),
  constraint store_payment_receipts_proof_url
    check (proof_url is null or (proof_url like 'https://%' and char_length(proof_url) <= 2000)),
  constraint store_payment_receipts_note_length
    check (char_length(note) <= 500 and char_length(coalesce(reviewed_note,'')) <= 500),
  constraint store_payment_receipts_entry_state
    check (
      (entry_type = 'collection' and status in ('pending_review','confirmed','rejected'))
      or (entry_type = 'refund' and status = 'refunded' and original_receipt_id is not null)
    )
);

create index if not exists store_payment_receipts_order_created_idx
  on public.store_payment_receipts(order_id, created_at desc);
create index if not exists store_payment_receipts_review_queue_idx
  on public.store_payment_receipts(created_at desc)
  where status = 'pending_review';
create index if not exists store_cash_drawer_movements_related_receipt_idx
  on public.store_cash_drawer_movements(related_receipt_id)
  where related_receipt_id is not null;

alter table public.store_cash_drawer_movements
  drop constraint if exists store_cash_drawer_movements_related_receipt_id_fkey;
alter table public.store_cash_drawer_movements
  add constraint store_cash_drawer_movements_related_receipt_id_fkey
  foreign key (related_receipt_id) references public.store_payment_receipts(id) on delete restrict;

alter table public.store_payment_receipts enable row level security;
revoke all on public.store_payment_receipts from anon, public, authenticated;
grant select on public.store_payment_receipts to authenticated;

drop policy if exists "MFA admins can view payment receipts" on public.store_payment_receipts;
create policy "MFA admins can view payment receipts"
  on public.store_payment_receipts for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());

create or replace function public.set_store_order_delivered_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    new.delivered_at := coalesce(new.delivered_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists set_store_order_delivered_at on public.store_orders;
create trigger set_store_order_delivered_at
before update of status on public.store_orders
for each row execute function public.set_store_order_delivered_at();

-- Register an electronic transfer claim. It remains pending until the manager reviews it.
create or replace function public.admin_create_payment_claim(
  p_order_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_transaction_reference text,
  p_proof_url text default null,
  p_note text default '',
  p_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
  v_id uuid;
  v_existing public.store_payment_receipts%rowtype;
  v_paid numeric(12,2);
  v_refund numeric(12,2);
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_order_id is null or p_amount is null or p_amount <= 0
     or p_payment_method not in ('instapay','vodafone')
     or length(btrim(coalesce(p_transaction_reference,''))) not between 1 and 180
     or p_idempotency_key is null
     or char_length(coalesce(p_note,'')) > 500 then
    raise exception 'بيانات التحويل غير صحيحة.';
  end if;
  if p_proof_url is not null and (p_proof_url not like 'https://%' or char_length(p_proof_url) > 2000) then
    raise exception 'رابط الإثبات يجب أن يبدأ بـ https://.';
  end if;

  select * into v_existing from public.store_payment_receipts
  where idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.order_id is distinct from p_order_id
       or v_existing.entry_type <> 'collection'
       or v_existing.payment_method <> p_payment_method
       or v_existing.amount <> p_amount
       or v_existing.transaction_reference is distinct from btrim(p_transaction_reference)
       or v_existing.proof_url is distinct from nullif(btrim(coalesce(p_proof_url,'')), '')
       or v_existing.note is distinct from btrim(coalesce(p_note,'')) then
      raise exception 'مفتاح العملية مستخدم ببيانات تحويل مختلفة.';
    end if;
    return v_existing.id;
  end if;

  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then raise exception 'الفاتورة غير موجودة.'; end if;
  if v_order.status <> 'delivered' then raise exception 'يسجل التحويل بعد تسليم الفاتورة فقط.'; end if;
  if v_order.payment_method <> p_payment_method then raise exception 'وسيلة التحويل لا تطابق وسيلة الدفع المسجلة بالفاتورة.'; end if;

  select coalesce(sum(amount),0) into v_paid
  from public.store_payment_receipts
  where order_id = p_order_id and entry_type = 'collection'
    and payment_method <> 'cod' and status = 'confirmed';
  select coalesce(sum(amount),0) into v_refund
  from public.store_payment_receipts
  where order_id = p_order_id and entry_type = 'refund' and status = 'refunded';
  if coalesce(v_order.cash_received_total,0) + v_paid - v_refund + p_amount > v_order.total then
    raise exception 'المبلغ يتجاوز المتبقي من الفاتورة.';
  end if;

  insert into public.store_payment_receipts(
    order_id, entry_type, payment_method, amount, status,
    transaction_reference, proof_url, note, idempotency_key, created_by
  ) values (
    p_order_id, 'collection', p_payment_method, p_amount, 'pending_review',
    btrim(p_transaction_reference), nullif(btrim(coalesce(p_proof_url,'')), ''),
    left(btrim(coalesce(p_note,'')),500), p_idempotency_key, auth.uid()
  ) on conflict (idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select * into v_existing from public.store_payment_receipts
    where idempotency_key = p_idempotency_key;
    if not found
       or v_existing.order_id is distinct from p_order_id
       or v_existing.entry_type <> 'collection'
       or v_existing.payment_method <> p_payment_method
       or v_existing.amount <> p_amount
       or v_existing.transaction_reference is distinct from btrim(p_transaction_reference)
       or v_existing.proof_url is distinct from nullif(btrim(coalesce(p_proof_url,'')), '')
       or v_existing.note is distinct from btrim(coalesce(p_note,'')) then
      raise exception 'مفتاح العملية مستخدم ببيانات تحويل مختلفة.';
    end if;
    return v_existing.id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.admin_create_payment_claim(uuid,numeric,text,text,text,text,uuid) from public, anon;
grant execute on function public.admin_create_payment_claim(uuid,numeric,text,text,text,text,uuid) to authenticated;

-- Confirm or reject a transfer claim. Confirmation is the only point at which it enters totals.
create or replace function public.admin_review_payment_receipt(
  p_receipt_id uuid,
  p_decision text,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt public.store_payment_receipts%rowtype;
  v_order public.store_orders%rowtype;
  v_paid numeric(12,2);
  v_refund numeric(12,2);
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_receipt_id is null or p_decision not in ('confirmed','rejected')
     or char_length(coalesce(p_note,'')) > 500 then
    raise exception 'قرار مراجعة التحويل غير صحيح.';
  end if;

  select * into v_receipt from public.store_payment_receipts
  where id = p_receipt_id for update;
  if not found then raise exception 'سجل التحصيل غير موجود.'; end if;
  if v_receipt.entry_type <> 'collection' or v_receipt.status <> 'pending_review' then
    raise exception 'تمت مراجعة سجل التحصيل من قبل.';
  end if;

  if p_decision = 'confirmed' then
    select * into v_order from public.store_orders where id = v_receipt.order_id for update;
    if not found or v_order.status <> 'delivered' then
      raise exception 'لا يمكن اعتماد تحويل لفاتورة غير مسلّمة.';
    end if;
    select coalesce(sum(amount),0) into v_paid
    from public.store_payment_receipts
    where order_id = v_order.id and entry_type = 'collection'
      and payment_method <> 'cod' and status = 'confirmed';
    select coalesce(sum(amount),0) into v_refund
    from public.store_payment_receipts
    where order_id = v_order.id and entry_type = 'refund' and status = 'refunded';
    if coalesce(v_order.cash_received_total,0) + v_paid - v_refund + v_receipt.amount > v_order.total then
      raise exception 'لا يمكن اعتماد التحويل؛ المبلغ يتجاوز المتبقي من الفاتورة.';
    end if;
  end if;

  update public.store_payment_receipts
  set status = p_decision,
      confirmed_by = case when p_decision = 'confirmed' then auth.uid() else null end,
      confirmed_at = case when p_decision = 'confirmed' then now() else null end,
      reviewed_note = nullif(left(btrim(coalesce(p_note,'')),500),'')
  where id = v_receipt.id;
  return v_receipt.id;
end;
$$;
revoke all on function public.admin_review_payment_receipt(uuid,text,text) from public, anon;
grant execute on function public.admin_review_payment_receipt(uuid,text,text) to authenticated;

-- Cash is recorded in both the existing drawer and the unified ledger atomically.
create or replace function public.admin_record_order_cash_receipt(
  p_order_id uuid,
  p_amount numeric,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
  v_session uuid;
  v_receipt_id uuid;
  v_movement_id uuid;
  v_existing uuid;
  v_existing_receipt public.store_payment_receipts%rowtype;
  v_existing_movement public.store_cash_drawer_movements%rowtype;
  v_electronic_paid numeric(12,2);
  v_refunds numeric(12,2);
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_order_id is null or p_amount is null or p_amount <= 0 or p_idempotency_key is null then
    raise exception 'بيانات المقبوض غير صحيحة.';
  end if;

  select * into v_existing_receipt from public.store_payment_receipts
  where idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing_receipt.order_id is distinct from p_order_id
       or v_existing_receipt.entry_type <> 'collection'
       or v_existing_receipt.payment_method <> 'cod'
       or v_existing_receipt.amount <> p_amount then
      raise exception 'مفتاح العملية مستخدم ببيانات تحصيل نقدي مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;

  -- Reconcile a retry from the legacy drawer RPC if it committed just before this migration.
  select * into v_existing_movement
  from public.store_cash_drawer_movements
  where idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing_movement.movement_type <> 'order_cash_receipt'
       or v_existing_movement.related_order_id is distinct from p_order_id
       or v_existing_movement.amount <> p_amount then
      raise exception 'مفتاح العملية مستخدم في حركة خزينة مختلفة.';
    end if;
    select * into v_order from public.store_orders where id = p_order_id for update;
    if not found or v_order.status <> 'delivered' or v_order.payment_method <> 'cod' then
      raise exception 'الطلب غير مطابق لعملية التحصيل النقدي السابقة.';
    end if;
    insert into public.store_payment_receipts(
      order_id, entry_type, payment_method, amount, status,
      transaction_reference, note, idempotency_key, created_by, confirmed_by, confirmed_at
    ) values (
      p_order_id, 'collection', 'cod', p_amount, 'confirmed',
      'تحصيل نقدي سابق تمت مطابقته', 'مطابقة إعادة محاولة بعد تحديث دفتر التحصيل',
      p_idempotency_key, auth.uid(), auth.uid(), now()
    ) returning id into v_receipt_id;
    update public.store_cash_drawer_movements
    set related_receipt_id = v_receipt_id
    where id = v_existing_movement.id;
    return v_receipt_id;
  end if;

  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then raise exception 'الطلب غير موجود.'; end if;
  -- Recheck after locking the invoice to serialize retries for the same order.
  select * into v_existing_receipt from public.store_payment_receipts
  where idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing_receipt.order_id is distinct from p_order_id
       or v_existing_receipt.entry_type <> 'collection'
       or v_existing_receipt.payment_method <> 'cod'
       or v_existing_receipt.amount <> p_amount then
      raise exception 'مفتاح العملية مستخدم ببيانات تحصيل نقدي مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;
  if v_order.status <> 'delivered' or v_order.payment_method <> 'cod' then
    raise exception 'يسجل النقد فقط لفاتورة نقدية تم تسليمها بالفعل.';
  end if;

  select coalesce(sum(amount),0) into v_electronic_paid
  from public.store_payment_receipts
  where order_id = p_order_id and entry_type = 'collection'
    and payment_method <> 'cod' and status = 'confirmed';
  select coalesce(sum(amount),0) into v_refunds
  from public.store_payment_receipts
  where order_id = p_order_id and entry_type = 'refund' and status = 'refunded';
  if coalesce(v_order.cash_received_total,0) + v_electronic_paid - v_refunds + p_amount > v_order.total then
    raise exception 'المبلغ يتجاوز المتبقي من الفاتورة.';
  end if;

  select id into v_session from public.store_cash_drawer_sessions where status = 'open' for update;
  if v_session is null then raise exception 'افتح درج الخزينة أولًا.'; end if;

  insert into public.store_payment_receipts(
    order_id, entry_type, payment_method, amount, status,
    transaction_reference, note, idempotency_key, created_by, confirmed_by, confirmed_at
  ) values (
    p_order_id, 'collection', 'cod', p_amount, 'confirmed',
    'تحصيل نقدي للفاتورة', 'سجل تلقائي متزامن مع درج الخزينة',
    p_idempotency_key, auth.uid(), auth.uid(), now()
  ) on conflict (idempotency_key) do nothing returning id into v_receipt_id;
  if v_receipt_id is null then
    select * into v_existing_receipt from public.store_payment_receipts
    where idempotency_key = p_idempotency_key;
    if not found
       or v_existing_receipt.order_id is distinct from p_order_id
       or v_existing_receipt.entry_type <> 'collection'
       or v_existing_receipt.payment_method <> 'cod'
       or v_existing_receipt.amount <> p_amount then
      raise exception 'مفتاح العملية مستخدم ببيانات تحصيل نقدي مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;

  insert into public.store_cash_drawer_movements(
    session_id, movement_type, direction, amount, related_order_id,
    related_receipt_id, description, created_by, idempotency_key
  ) values (
    v_session, 'order_cash_receipt', 'in', p_amount, v_order.id,
    v_receipt_id, 'تحصيل نقدي للفاتورة ' || left(v_order.id::text,8),
    auth.uid(), p_idempotency_key
  ) returning id into v_movement_id;

  update public.store_orders
  set cash_received_total = coalesce(cash_received_total,0) + p_amount
  where id = v_order.id;
  return v_receipt_id;
end;
$$;
revoke all on function public.admin_record_order_cash_receipt(uuid,numeric,uuid) from public, anon;
grant execute on function public.admin_record_order_cash_receipt(uuid,numeric,uuid) to authenticated;

-- Record a refund only after money has actually been returned to the customer.
create or replace function public.admin_record_payment_refund(
  p_original_receipt_id uuid,
  p_amount numeric,
  p_reference text default null,
  p_note text default '',
  p_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original public.store_payment_receipts%rowtype;
  v_order public.store_orders%rowtype;
  v_session uuid;
  v_refunded numeric(12,2);
  v_refund_id uuid;
  v_existing uuid;
  v_existing_receipt public.store_payment_receipts%rowtype;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_original_receipt_id is null or p_amount is null or p_amount <= 0
     or p_idempotency_key is null or char_length(coalesce(p_note,'')) > 500
     or char_length(coalesce(p_reference,'')) > 180 then
    raise exception 'بيانات المرتجع المالي غير صحيحة.';
  end if;
  select * into v_existing_receipt from public.store_payment_receipts
  where idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing_receipt.entry_type <> 'refund'
       or v_existing_receipt.original_receipt_id is distinct from p_original_receipt_id
       or v_existing_receipt.amount <> p_amount
       or v_existing_receipt.transaction_reference is distinct from nullif(btrim(coalesce(p_reference,'')),'')
       or v_existing_receipt.note is distinct from btrim(coalesce(p_note,'')) then
      raise exception 'مفتاح العملية مستخدم ببيانات استرداد مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;

  select * into v_original from public.store_payment_receipts
  where id = p_original_receipt_id for update;
  if not found or v_original.entry_type <> 'collection' or v_original.status <> 'confirmed' then
    raise exception 'لا يمكن رد مبلغ غير محصّل ومؤكد.';
  end if;
  -- Recheck after locking the source receipt so simultaneous retries cannot double-refund.
  select * into v_existing_receipt from public.store_payment_receipts
  where idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing_receipt.entry_type <> 'refund'
       or v_existing_receipt.original_receipt_id is distinct from p_original_receipt_id
       or v_existing_receipt.amount <> p_amount
       or v_existing_receipt.transaction_reference is distinct from nullif(btrim(coalesce(p_reference,'')),'')
       or v_existing_receipt.note is distinct from btrim(coalesce(p_note,'')) then
      raise exception 'مفتاح العملية مستخدم ببيانات استرداد مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;
  select * into v_order from public.store_orders where id = v_original.order_id for update;
  select coalesce(sum(amount),0) into v_refunded
  from public.store_payment_receipts
  where original_receipt_id = v_original.id and entry_type = 'refund' and status = 'refunded';
  if v_refunded + p_amount > v_original.amount then
    raise exception 'قيمة الاسترداد تتجاوز المبلغ المحصّل من هذه العملية.';
  end if;

  if v_original.payment_method = 'cod' then
    select id into v_session from public.store_cash_drawer_sessions where status = 'open' for update;
    if v_session is null then raise exception 'افتح درج الخزينة لتسجيل رد النقدية فعليًا.'; end if;
  end if;

  insert into public.store_payment_receipts(
    order_id, entry_type, payment_method, amount, status,
    transaction_reference, note, original_receipt_id, idempotency_key,
    created_by, confirmed_by, confirmed_at
  ) values (
    v_original.order_id, 'refund', v_original.payment_method, p_amount, 'refunded',
    nullif(btrim(coalesce(p_reference,'')),''), left(btrim(coalesce(p_note,'')),500),
    v_original.id, p_idempotency_key, auth.uid(), auth.uid(), now()
  ) on conflict (idempotency_key) do nothing returning id into v_refund_id;
  if v_refund_id is null then
    select * into v_existing_receipt from public.store_payment_receipts
    where idempotency_key = p_idempotency_key;
    if not found
       or v_existing_receipt.entry_type <> 'refund'
       or v_existing_receipt.original_receipt_id is distinct from p_original_receipt_id
       or v_existing_receipt.amount <> p_amount
       or v_existing_receipt.transaction_reference is distinct from nullif(btrim(coalesce(p_reference,'')),'')
       or v_existing_receipt.note is distinct from btrim(coalesce(p_note,'')) then
      raise exception 'مفتاح العملية مستخدم ببيانات استرداد مختلفة.';
    end if;
    return v_existing_receipt.id;
  end if;

  if v_original.payment_method = 'cod' then
    insert into public.store_cash_drawer_movements(
      session_id, movement_type, direction, amount, related_order_id,
      related_receipt_id, description, created_by, idempotency_key
    ) values (
      v_session, 'refund', 'out', p_amount, v_original.order_id,
      v_refund_id, 'رد نقدية للفاتورة ' || left(v_original.order_id::text,8),
      auth.uid(), p_idempotency_key
    );
  end if;
  return v_refund_id;
end;
$$;
revoke all on function public.admin_record_payment_refund(uuid,numeric,text,text,uuid) from public, anon;
grant execute on function public.admin_record_payment_refund(uuid,numeric,text,text,uuid) to authenticated;

-- Summary intentionally treats historical cash_received_total as the cash source of truth.
-- Historical rows are not copied into the new ledger, preventing duplicate counting.
create or replace function public.store_payment_ledger_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not public.is_store_admin() or not public.has_store_admin_mfa() then
    raise exception 'A verified administrator session is required.';
  end if;

  with delivered as (
    select id, total, coalesce(cash_received_total,0) as cash_gross
    from public.store_orders where status = 'delivered'
  ),
  collections as (
    select order_id,
      coalesce(sum(amount) filter (where payment_method = 'instapay' and entry_type = 'collection' and status = 'confirmed'),0) as instapay_gross,
      coalesce(sum(amount) filter (where payment_method = 'vodafone' and entry_type = 'collection' and status = 'confirmed'),0) as vodafone_gross
    from public.store_payment_receipts
    group by order_id
  ),
  refunds as (
    select order_id,
      coalesce(sum(amount) filter (where payment_method = 'cod' and entry_type = 'refund' and status = 'refunded'),0) as cod_refunds,
      coalesce(sum(amount) filter (where payment_method = 'instapay' and entry_type = 'refund' and status = 'refunded'),0) as instapay_refunds,
      coalesce(sum(amount) filter (where payment_method = 'vodafone' and entry_type = 'refund' and status = 'refunded'),0) as vodafone_refunds,
      coalesce(sum(amount) filter (where entry_type = 'refund' and status = 'refunded'),0) as all_refunds
    from public.store_payment_receipts group by order_id
  ),
  totals as (
    select
      coalesce(sum(d.total),0) as delivered_total,
      coalesce(sum(d.cash_gross),0) as cash_gross,
      coalesce(sum(coalesce(c.instapay_gross,0)),0) as instapay_gross,
      coalesce(sum(coalesce(c.vodafone_gross,0)),0) as vodafone_gross,
      coalesce(sum(coalesce(r.cod_refunds,0)),0) as cod_refunds,
      coalesce(sum(coalesce(r.instapay_refunds,0)),0) as instapay_refunds,
      coalesce(sum(coalesce(r.vodafone_refunds,0)),0) as vodafone_refunds,
      coalesce(sum(coalesce(r.all_refunds,0)),0) as refunds
    from delivered d
    left join collections c on c.order_id = d.id
    left join refunds r on r.order_id = d.id
  )
  select jsonb_build_object(
    'delivered_invoice_total', delivered_total,
    'cod_collected', cash_gross,
    'instapay_collected', instapay_gross,
    'vodafone_collected', vodafone_gross,
    'gross_collected', cash_gross + instapay_gross + vodafone_gross,
    'refund_total', refunds,
    'net_collected', greatest(cash_gross + instapay_gross + vodafone_gross - refunds,0),
    'remaining_total', greatest(delivered_total - (cash_gross + instapay_gross + vodafone_gross - refunds),0)
  ) into v_result from totals;
  return v_result;
end;
$$;
revoke all on function public.store_payment_ledger_summary() from public, anon;
grant execute on function public.store_payment_ledger_summary() to authenticated;
