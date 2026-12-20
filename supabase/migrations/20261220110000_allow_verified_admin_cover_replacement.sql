drop policy if exists "Verified admins can update book covers" on public.store_book_covers;
create policy "Verified admins can update book covers"
  on public.store_book_covers for update
  to authenticated
  using (public.has_store_admin_mfa())
  with check (public.has_store_admin_mfa() and updated_by = auth.uid());
