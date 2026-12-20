create table if not exists public.store_book_covers (
  product_id bigint primary key references public."Subjects"(id) on delete cascade,
  image_url text not null,
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.store_book_covers enable row level security;
grant select on public.store_book_covers to anon, authenticated;
grant insert, update, delete on public.store_book_covers to authenticated;

drop policy if exists "Public can read book covers" on public.store_book_covers;
create policy "Public can read book covers"
  on public.store_book_covers for select
  to anon, authenticated
  using (true);

drop policy if exists "Verified admins can insert book covers" on public.store_book_covers;
create policy "Verified admins can insert book covers"
  on public.store_book_covers for insert
  to authenticated
  with check (public.has_store_admin_mfa() and updated_by = auth.uid());

drop policy if exists "Verified admins can update book covers" on public.store_book_covers;
create policy "Verified admins can update book covers"
  on public.store_book_covers for update
  to authenticated
  using (public.has_store_admin_mfa() and updated_by = auth.uid())
  with check (public.has_store_admin_mfa() and updated_by = auth.uid());

drop policy if exists "Verified admins can delete book covers" on public.store_book_covers;
create policy "Verified admins can delete book covers"
  on public.store_book_covers for delete
  to authenticated
  using (public.has_store_admin_mfa());
