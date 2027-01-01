-- Per-book low-stock thresholds, isolated from the product and inventory quantities.
create table if not exists public.store_inventory_alert_thresholds (
  product_id bigint primary key references public."Subjects"(id) on delete cascade,
  threshold integer not null default 5 check (threshold between 0 and 100000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id)
);

create index if not exists store_inventory_alert_thresholds_updated_at_idx
  on public.store_inventory_alert_thresholds (updated_at desc);

alter table public.store_inventory_alert_thresholds enable row level security;

drop policy if exists "Verified admins manage inventory alert thresholds"
  on public.store_inventory_alert_thresholds;

create policy "Verified admins manage inventory alert thresholds"
  on public.store_inventory_alert_thresholds
  for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

revoke all on table public.store_inventory_alert_thresholds from anon, authenticated;
grant select, insert, update, delete on table public.store_inventory_alert_thresholds to authenticated;

comment on table public.store_inventory_alert_thresholds is
  'Per-book low-stock alert threshold. Missing rows use the application default of 5 copies; Subjects.Stock remains the inventory source.';
