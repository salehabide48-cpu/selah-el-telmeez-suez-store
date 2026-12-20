-- Shared application coupons for the customer storefront and verified-admin editor.
create table if not exists public.store_app_coupons (
  id text primary key check (id in ('single-subject','primary-1-3','primary-4-6')),
  title text not null check (char_length(btrim(title)) between 2 and 120),
  description text not null check (char_length(btrim(description)) between 3 and 500),
  grade_scope text not null default '',
  price numeric(10,2) not null check (price >= 0),
  discount_percent numeric(5,2) check (discount_percent is null or discount_percent between 0 and 100),
  stock integer not null default 0 check (stock >= 0),
  image_url text,
  active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);


-- Dedicated public image bucket for customer-visible coupon artwork.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('store-book-covers','store-book-covers',true,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

drop policy if exists "Verified admins can upload coupon images" on storage.objects;
create policy "Verified admins can upload coupon images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-book-covers'
    and public.has_store_admin_mfa()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

alter table public.store_app_coupons enable row level security;
grant select on public.store_app_coupons to anon, authenticated;
grant insert, update, delete on public.store_app_coupons to authenticated;

drop policy if exists "Anyone can read active app coupons" on public.store_app_coupons;
create policy "Anyone can read active app coupons"
  on public.store_app_coupons for select to anon, authenticated
  using (active = true);

drop policy if exists "Verified admins can read all app coupons" on public.store_app_coupons;
create policy "Verified admins can read all app coupons"
  on public.store_app_coupons for select to authenticated
  using (public.has_store_admin_mfa());

drop policy if exists "Verified admins can insert app coupons" on public.store_app_coupons;
create policy "Verified admins can insert app coupons"
  on public.store_app_coupons for insert to authenticated
  with check (public.has_store_admin_mfa());

drop policy if exists "Verified admins can update app coupons" on public.store_app_coupons;
create policy "Verified admins can update app coupons"
  on public.store_app_coupons for update to authenticated
  using (public.has_store_admin_mfa())
  with check (public.has_store_admin_mfa());

drop policy if exists "Verified admins can delete app coupons" on public.store_app_coupons;
create policy "Verified admins can delete app coupons"
  on public.store_app_coupons for delete to authenticated
  using (public.has_store_admin_mfa());

insert into public.store_app_coupons
  (id,title,description,grade_scope,price,discount_percent,stock,active,sort_order)
values
  ('single-subject','كوبون المادة الواحدة','كوبون المادة الواحدة بـ20 جنيه فقط · خصم 60% · هدايا قيمة للطلاب','مادة واحدة فقط',20,60,0,true,1),
  ('primary-1-3','كوبون الصفوف الأول والثاني والثالث','يفتح مواد الصف الأول الابتدائي والثاني الابتدائي والثالث الابتدائي','الأول والثاني والثالث الابتدائي',0,null,0,true,2),
  ('primary-4-6','كوبون الصفوف الرابع والخامس والسادس','يفتح مواد الصف الرابع الابتدائي والخامس الابتدائي والسادس الابتدائي','الرابع والخامس والسادس الابتدائي',0,null,0,true,3)
on conflict (id) do update set
  title = excluded.title,
  description = excluded.description,
  grade_scope = excluded.grade_scope,
  price = excluded.price,
  discount_percent = excluded.discount_percent,
  sort_order = excluded.sort_order,
  updated_at = now();
