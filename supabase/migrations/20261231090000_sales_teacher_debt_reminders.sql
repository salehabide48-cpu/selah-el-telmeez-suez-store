-- Teacher-specific receivables and reminder tracking, separate from customer orders and the store cash ledger.
create table if not exists public.sales_teacher_debts (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.sales_teachers(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0 and paid_amount <= amount),
  due_date date not null,
  description text not null default '',
  status text not null default 'open' check (status in ('open','settled','cancelled')),
  reminder_count integer not null default 0 check (reminder_count >= 0),
  last_reminded_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_teacher_debt_description_length check (char_length(description) <= 500)
);

create index if not exists sales_teacher_debts_teacher_status_due_idx
  on public.sales_teacher_debts (teacher_id, status, due_date);
create index if not exists sales_teacher_debts_open_due_idx
  on public.sales_teacher_debts (due_date) where status = 'open';

alter table public.sales_teacher_debts enable row level security;
drop policy if exists "Verified admins manage sales teacher debts" on public.sales_teacher_debts;
create policy "Verified admins manage sales teacher debts" on public.sales_teacher_debts
  for all to authenticated
  using (public.is_store_admin() and public.has_store_admin_mfa())
  with check (public.is_store_admin() and public.has_store_admin_mfa());

revoke all on table public.sales_teacher_debts from anon, authenticated;
grant select, insert, update, delete on table public.sales_teacher_debts to authenticated;
