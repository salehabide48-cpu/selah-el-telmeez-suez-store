-- Teacher debt reminder queue. This migration does not change debt amounts or payments.
create extension if not exists pg_cron with schema pg_catalog;

create table if not exists public.sales_teacher_debt_reminders (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.sales_teacher_debts(id),
  teacher_id uuid not null references public.sales_teachers(id),
  reminder_number integer not null check (reminder_number > 0),
  scheduled_for timestamptz not null,
  status text not null default 'pending' check (status in ('pending','sent')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_by uuid,
  unique (debt_id, reminder_number)
);

create index if not exists sales_teacher_debt_reminders_pending_idx
  on public.sales_teacher_debt_reminders (scheduled_for, created_at)
  where status = 'pending';

alter table public.sales_teacher_debt_reminders enable row level security;
grant select on public.sales_teacher_debt_reminders to authenticated;

drop policy if exists "Verified admins read teacher debt reminders" on public.sales_teacher_debt_reminders;
create policy "Verified admins read teacher debt reminders"
  on public.sales_teacher_debt_reminders
  for select to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa());

drop policy if exists "Verified admins update teacher debt reminders" on public.sales_teacher_debt_reminders;
create policy "Verified admins update teacher debt reminders"
  on public.sales_teacher_debt_reminders
  for update to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

create or replace function public.refresh_sales_teacher_debt_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted_count integer := 0;
begin
  insert into public.sales_teacher_debt_reminders
    (debt_id, teacher_id, reminder_number, scheduled_for)
  select
    d.id,
    d.teacher_id,
    coalesce(d.reminder_count, 0) + 1,
    case
      when coalesce(d.reminder_count, 0) = 0
        then ((d.due_date + 7)::timestamp at time zone 'Africa/Cairo')
      else d.last_reminded_at + interval '10 days'
    end
  from public.sales_teacher_debts d
  join public.sales_teachers t on t.id = d.teacher_id
  where d.status = 'open'
    and greatest(0, d.amount - d.paid_amount) > 0.009
    and t.is_active is true
    and t.is_placeholder is false
    and (
      (coalesce(d.reminder_count, 0) = 0 and d.due_date <= current_date - 7)
      or
      (coalesce(d.reminder_count, 0) > 0
        and d.last_reminded_at is not null
        and d.last_reminded_at <= now() - interval '10 days')
    )
  on conflict (debt_id, reminder_number) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.refresh_sales_teacher_debt_reminders() from public, anon, authenticated;

create or replace function public.mark_sales_teacher_debt_reminder_sent(p_reminder_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.sales_teacher_debt_reminders%rowtype;
begin
  if auth.uid() is null
    or not public.is_store_admin()
    or not public.has_store_admin_mfa() then
    raise exception 'Verified store admin access required';
  end if;

  select * into r
  from public.sales_teacher_debt_reminders
  where id = p_reminder_id
  for update;

  if not found then
    raise exception 'Reminder not found';
  end if;

  if r.status = 'sent' then
    return jsonb_build_object('status', 'already_sent', 'reminder_id', r.id);
  end if;

  update public.sales_teacher_debt_reminders
  set status = 'sent', sent_at = now(), sent_by = auth.uid()
  where id = r.id;

  update public.sales_teacher_debts
  set reminder_count = greatest(coalesce(reminder_count, 0), r.reminder_number),
      last_reminded_at = now(),
      updated_at = now(),
      updated_by = auth.uid()
  where id = r.debt_id
    and status = 'open'
    and greatest(0, amount - paid_amount) > 0.009;

  return jsonb_build_object('status', 'sent', 'reminder_id', r.id, 'debt_id', r.debt_id);
end;
$$;

revoke all on function public.mark_sales_teacher_debt_reminder_sent(uuid) from public, anon;
grant execute on function public.mark_sales_teacher_debt_reminder_sent(uuid) to authenticated;

select cron.schedule(
  'refresh-sales-teacher-debt-reminders',
  '*/15 * * * *',
  $$select public.refresh_sales_teacher_debt_reminders();$$
);
