-- Independent commercial teacher CRM. Does not touch store orders or primary promotional deliveries.
create table if not exists public.sales_teachers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null default '',
  phone text,
  teacher_category text not null default '',
  is_active boolean not null default true,
  is_placeholder boolean not null default false,
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_teachers_name_state_check check (
    (is_placeholder and btrim(full_name) = '')
    or
    (not is_placeholder and char_length(btrim(full_name)) between 2 and 120)
  ),
  constraint sales_teachers_category_length_check check (char_length(teacher_category) <= 80),
  constraint sales_teachers_phone_length_check check (phone is null or char_length(phone) <= 40)
);

create table if not exists public.sales_teacher_subjects (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.sales_teachers(id) on delete cascade,
  subject_name text not null,
  grade_label text not null default '',
  quantity_total numeric(12,2) not null default 0 check (quantity_total >= 0),
  quantity_details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(quantity_details) in ('object','array')),
  notes text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_teacher_subject_name_check check (char_length(btrim(subject_name)) between 1 and 80),
  constraint sales_teacher_subject_grade_check check (char_length(grade_label) <= 80)
);

create index if not exists sales_teachers_name_idx
  on public.sales_teachers (lower(full_name));
create index if not exists sales_teachers_phone_idx
  on public.sales_teachers (phone);
create index if not exists sales_teacher_subjects_teacher_idx
  on public.sales_teacher_subjects (teacher_id, sort_order);

create table if not exists public.sales_teacher_activities (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.sales_teachers(id) on delete cascade,
  activity_type text not null default 'note'
    check (activity_type in ('visit','follow_up','note')),
  activity_at timestamptz not null default now(),
  summary text not null,
  details text not null default '',
  next_follow_up_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sales_teacher_activity_summary_check check (char_length(btrim(summary)) between 2 and 300)
);

create index if not exists sales_teacher_activities_teacher_date_idx
  on public.sales_teacher_activities (teacher_id, activity_at desc);

alter table public.sales_teachers enable row level security;
alter table public.sales_teacher_subjects enable row level security;
alter table public.sales_teacher_activities enable row level security;

drop policy if exists "Verified admins manage sales teachers" on public.sales_teachers;
create policy "Verified admins manage sales teachers" on public.sales_teachers
  for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

drop policy if exists "Verified admins manage sales teacher subjects" on public.sales_teacher_subjects;
create policy "Verified admins manage sales teacher subjects" on public.sales_teacher_subjects
  for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

drop policy if exists "Verified admins manage sales teacher activities" on public.sales_teacher_activities;
create policy "Verified admins manage sales teacher activities" on public.sales_teacher_activities
  for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

grant select, insert, update, delete on public.sales_teachers to authenticated;
grant select, insert, update, delete on public.sales_teacher_subjects to authenticated;
grant select, insert, update, delete on public.sales_teacher_activities to authenticated;

insert into public.sales_teachers (full_name, teacher_category, is_active, is_placeholder, notes)
select '', '', true, true, 'خانة اسم فارغة قابلة للتحرير'
where (select count(*) from public.sales_teachers where is_placeholder) < 2
  and (select count(*) from public.sales_teachers where is_placeholder) = 0;

insert into public.sales_teachers (full_name, teacher_category, is_active, is_placeholder, notes)
select '', '', true, true, 'خانة اسم فارغة قابلة للتحرير'
where (select count(*) from public.sales_teachers where is_placeholder) = 1;
