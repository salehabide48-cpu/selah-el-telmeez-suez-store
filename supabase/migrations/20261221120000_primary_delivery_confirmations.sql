-- Separate teacher/student context from the single promotional sample and from actual book quantities.
create table if not exists public.primary_delivery_confirmations(
 id uuid primary key default gen_random_uuid(),
 import_id uuid not null references public.primary_delivery_imports(id) on delete restrict,
 teacher_id uuid not null references public.primary_delivery_teachers(id) on delete restrict,
 delivery_date date not null default current_date,
 student_count_snapshot integer check(student_count_snapshot is null or student_count_snapshot>=0),
 promotional_copy_count smallint not null default 1 check(promotional_copy_count=1),
 actual_book_quantity integer not null default 0 check(actual_book_quantity>=0),
 recorded_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint primary_delivery_confirmation_once_per_teacher_day unique(teacher_id,delivery_date)
);
alter table public.primary_delivery_confirmations enable row level security;
revoke all on public.primary_delivery_confirmations from anon,authenticated;
grant select,insert,update on public.primary_delivery_confirmations to authenticated;
create policy "Store admins manage primary delivery confirmations"
on public.primary_delivery_confirmations for all to authenticated
using(public.is_store_admin()) with check(public.is_store_admin());
create index if not exists primary_delivery_confirmations_date_idx
on public.primary_delivery_confirmations(delivery_date);
