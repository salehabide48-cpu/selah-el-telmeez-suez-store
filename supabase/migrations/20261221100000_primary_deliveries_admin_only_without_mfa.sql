-- Separate primary promotional-delivery access from the additional MFA check.
-- Admin authentication remains required; passkeys, PIN and MFA sessions are untouched.

drop policy if exists "MFA admins manage primary delivery imports" on public.primary_delivery_imports;
drop policy if exists "MFA admins manage primary delivery teachers" on public.primary_delivery_teachers;
drop policy if exists "MFA admins manage primary delivery items" on public.primary_delivery_items;

create policy "Store admins manage primary delivery imports" on public.primary_delivery_imports
for all to authenticated
using (public.is_store_admin())
with check (public.is_store_admin());

create policy "Store admins manage primary delivery teachers" on public.primary_delivery_teachers
for all to authenticated
using (public.is_store_admin())
with check (public.is_store_admin());

create policy "Store admins manage primary delivery items" on public.primary_delivery_items
for all to authenticated
using (public.is_store_admin())
with check (public.is_store_admin());

drop policy if exists "MFA admins read primary delivery files" on storage.objects;
drop policy if exists "MFA admins upload primary delivery files" on storage.objects;
drop policy if exists "MFA admins update primary delivery files" on storage.objects;
drop policy if exists "MFA admins delete primary delivery files" on storage.objects;

create policy "Store admins read primary delivery files" on storage.objects
for select to authenticated
using (
 bucket_id='primary-promotional-deliveries'
 and public.is_store_admin()
 and (storage.foldername(name))[1]=(select auth.uid())::text
);

create policy "Store admins upload primary delivery files" on storage.objects
for insert to authenticated
with check (
 bucket_id='primary-promotional-deliveries'
 and public.is_store_admin()
 and (storage.foldername(name))[1]=(select auth.uid())::text
);

create policy "Store admins update primary delivery files" on storage.objects
for update to authenticated
using (
 bucket_id='primary-promotional-deliveries'
 and public.is_store_admin()
 and (storage.foldername(name))[1]=(select auth.uid())::text
)
with check (
 bucket_id='primary-promotional-deliveries'
 and public.is_store_admin()
 and (storage.foldername(name))[1]=(select auth.uid())::text
);

create policy "Store admins delete primary delivery files" on storage.objects
for delete to authenticated
using (
 bucket_id='primary-promotional-deliveries'
 and public.is_store_admin()
 and (storage.foldername(name))[1]=(select auth.uid())::text
);
