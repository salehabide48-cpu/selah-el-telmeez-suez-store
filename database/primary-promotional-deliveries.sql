-- Review and apply only after approval; this script is not executed here.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('primary-promotional-deliveries','primary-promotional-deliveries',false,5242880,
array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create table if not exists public.primary_delivery_imports(
 id uuid primary key default gen_random_uuid(), source_filename text not null,
 storage_path text not null unique, worksheet_name text not null,
 row_count integer not null check(row_count>=0),
 imported_by uuid not null references auth.users(id), imported_at timestamptz not null default now()
);
create table if not exists public.primary_delivery_teachers(
 id uuid primary key default gen_random_uuid(),
 import_id uuid not null references public.primary_delivery_imports(id) on delete cascade,
 source_row integer not null check(source_row>=7), representative_day text,
 representative_name text, representative_code text, teacher_code text,
 teacher_name text not null, phone text, specialty text, grade_group text,
 stage text not null default 'الابتدائية' check(stage='الابتدائية'),
 student_count integer, administration text, area text, center text, governorate text, tier text,
 created_at timestamptz not null default now(), unique(import_id,source_row)
);
create index if not exists primary_delivery_teachers_import_name_idx on public.primary_delivery_teachers(import_id,teacher_name);
create index if not exists primary_delivery_teachers_code_idx on public.primary_delivery_teachers(import_id,teacher_code) where teacher_code is not null and teacher_code<>'';
create table if not exists public.primary_delivery_items(
 id uuid primary key default gen_random_uuid(),
 import_id uuid not null references public.primary_delivery_imports(id) on delete restrict,
 teacher_id uuid not null references public.primary_delivery_teachers(id) on delete restrict,
 delivery_date date not null default current_date,
 subject text not null check(subject in('عربي','رياضة','لغة إنجليزية','علوم','دراسات')),
 grade smallint not null check(grade between 1 and 6),
 specialty_updated boolean not null default false, notes text,
 recorded_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 constraint primary_delivery_subject_grade_check check(subject not in('علوم','دراسات') or grade between 4 and 6),
 constraint primary_delivery_one_item_per_day unique(teacher_id,delivery_date,subject,grade)
);
create index if not exists primary_delivery_items_date_idx on public.primary_delivery_items(delivery_date,subject,grade);
create index if not exists primary_delivery_items_teacher_idx on public.primary_delivery_items(teacher_id,delivery_date desc);

alter table public.primary_delivery_imports enable row level security;
alter table public.primary_delivery_teachers enable row level security;
alter table public.primary_delivery_items enable row level security;
revoke all on public.primary_delivery_imports from anon,authenticated;
revoke all on public.primary_delivery_teachers from anon,authenticated;
revoke all on public.primary_delivery_items from anon,authenticated;
grant select,insert,delete on public.primary_delivery_imports to authenticated;
grant select,insert,update,delete on public.primary_delivery_teachers to authenticated;
grant select,insert,update,delete on public.primary_delivery_items to authenticated;

drop policy if exists "MFA admins manage primary delivery imports" on public.primary_delivery_imports;
create policy "MFA admins manage primary delivery imports" on public.primary_delivery_imports for all to authenticated
using(public.is_store_admin() and public.has_store_admin_mfa()) with check(public.is_store_admin() and public.has_store_admin_mfa());
drop policy if exists "MFA admins manage primary delivery teachers" on public.primary_delivery_teachers;
create policy "MFA admins manage primary delivery teachers" on public.primary_delivery_teachers for all to authenticated
using(public.is_store_admin() and public.has_store_admin_mfa()) with check(public.is_store_admin() and public.has_store_admin_mfa());
drop policy if exists "MFA admins manage primary delivery items" on public.primary_delivery_items;
create policy "MFA admins manage primary delivery items" on public.primary_delivery_items for all to authenticated
using(public.is_store_admin() and public.has_store_admin_mfa()) with check(public.is_store_admin() and public.has_store_admin_mfa());

drop policy if exists "MFA admins read primary delivery files" on storage.objects;
create policy "MFA admins read primary delivery files" on storage.objects for select to authenticated
using(bucket_id='primary-promotional-deliveries' and public.is_store_admin() and public.has_store_admin_mfa() and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "MFA admins upload primary delivery files" on storage.objects;
create policy "MFA admins upload primary delivery files" on storage.objects for insert to authenticated
with check(bucket_id='primary-promotional-deliveries' and public.is_store_admin() and public.has_store_admin_mfa() and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "MFA admins update primary delivery files" on storage.objects;
create policy "MFA admins update primary delivery files" on storage.objects for update to authenticated
using(bucket_id='primary-promotional-deliveries' and public.is_store_admin() and public.has_store_admin_mfa() and (storage.foldername(name))[1]=(select auth.uid())::text)
with check(bucket_id='primary-promotional-deliveries' and public.is_store_admin() and public.has_store_admin_mfa() and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "MFA admins delete primary delivery files" on storage.objects;
create policy "MFA admins delete primary delivery files" on storage.objects for delete to authenticated
using(bucket_id='primary-promotional-deliveries' and public.is_store_admin() and public.has_store_admin_mfa() and (storage.foldername(name))[1]=(select auth.uid())::text);

create index if not exists primary_delivery_imports_imported_by_idx on public.primary_delivery_imports(imported_by);
create index if not exists primary_delivery_items_import_id_idx on public.primary_delivery_items(import_id);
create index if not exists primary_delivery_items_recorded_by_idx on public.primary_delivery_items(recorded_by);
