-- Keep a successful PIN + WebAuthn verification active for the lifetime
-- of the underlying Supabase Auth session. Supabase Auth remains responsible
-- for session/token expiry; deleting this row revokes the MFA grant immediately.
alter table public.store_admin_mfa_sessions
  alter column expires_at drop not null;

create or replace function public.has_store_admin_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_store_admin() and exists (
    select 1 from public.store_admin_mfa_sessions s
    where s.user_id = auth.uid()
      and s.session_id = (auth.jwt() ->> 'session_id')::uuid
      and (s.expires_at is null or s.expires_at > now())
  )
$$;

revoke all on function public.has_store_admin_mfa() from public, anon;
grant execute on function public.has_store_admin_mfa() to authenticated;
