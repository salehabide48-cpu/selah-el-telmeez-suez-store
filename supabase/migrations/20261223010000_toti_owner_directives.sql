-- Owner-controlled persistent instructions for Toti.
-- Access requires both store-admin authorization and a valid admin MFA session.
create table if not exists public.toti_owner_directives (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  instruction text not null check (char_length(btrim(instruction)) between 3 and 500),
  category text not null default 'general' check (category in ('general','style','workflow','safety')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists toti_owner_directives_owner_active_created_idx
  on public.toti_owner_directives (created_by, active, created_at desc);

alter table public.toti_owner_directives enable row level security;

revoke all on public.toti_owner_directives from anon, public;
grant select, insert, update on public.toti_owner_directives to authenticated;

drop policy if exists "Store admins with MFA read Toti directives" on public.toti_owner_directives;
create policy "Store admins with MFA read Toti directives"
  on public.toti_owner_directives for select to authenticated
  using (
    created_by = (select auth.uid())
    and (select public.is_store_admin())
    and (select public.has_store_admin_mfa())
  );

drop policy if exists "Store admins with MFA add Toti directives" on public.toti_owner_directives;
create policy "Store admins with MFA add Toti directives"
  on public.toti_owner_directives for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select public.is_store_admin())
    and (select public.has_store_admin_mfa())
  );

drop policy if exists "Store admins with MFA update Toti directives" on public.toti_owner_directives;
create policy "Store admins with MFA update Toti directives"
  on public.toti_owner_directives for update to authenticated
  using (
    created_by = (select auth.uid())
    and (select public.is_store_admin())
    and (select public.has_store_admin_mfa())
  )
  with check (
    created_by = (select auth.uid())
    and (select public.is_store_admin())
    and (select public.has_store_admin_mfa())
  );

create or replace function public.set_toti_owner_directive_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_toti_owner_directive_updated_at on public.toti_owner_directives;
create trigger set_toti_owner_directive_updated_at
before update on public.toti_owner_directives
for each row execute function public.set_toti_owner_directive_updated_at();
