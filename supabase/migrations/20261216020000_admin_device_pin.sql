-- Four-digit fallback PIN for the admin passkey flow.
-- PIN verifiers are server-derived with PBKDF2 + a server-only pepper.
create table if not exists public.store_admin_device_pin (
  user_id uuid primary key references auth.users(id) on delete cascade,
  device_id text not null,
  pin_salt text not null,
  pin_hash text not null,
  pin_iterations integer not null default 600000,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_admin_pin_attempt_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  locked_until timestamptz
);

alter table public.store_admin_device_pin enable row level security;
alter table public.store_admin_pin_attempt_state enable row level security;
revoke all on public.store_admin_device_pin from public, anon, authenticated;
revoke all on public.store_admin_pin_attempt_state from public, anon, authenticated;
grant all on public.store_admin_device_pin, public.store_admin_pin_attempt_state to service_role;

create or replace function public.record_store_admin_pin_attempt(p_user_id uuid, p_success boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.store_admin_pin_attempt_state;
  v_now timestamptz := now();
begin
  if p_success then
    insert into public.store_admin_pin_attempt_state(user_id, window_started_at, attempt_count, locked_until)
    values (p_user_id, v_now, 0, null)
    on conflict (user_id) do update
      set window_started_at = excluded.window_started_at,
          attempt_count = 0,
          locked_until = null;
    return jsonb_build_object('allowed', true, 'attempts_remaining', 5);
  end if;

  insert into public.store_admin_pin_attempt_state(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into v_state
  from public.store_admin_pin_attempt_state
  where user_id = p_user_id
  for update;

  if v_state.locked_until is not null and v_state.locked_until > v_now then
    return jsonb_build_object('allowed', false, 'locked_until', v_state.locked_until);
  end if;

  if v_state.window_started_at < v_now - interval '15 minutes' then
    update public.store_admin_pin_attempt_state
    set window_started_at = v_now, attempt_count = 1, locked_until = null
    where user_id = p_user_id;
    return jsonb_build_object('allowed', true, 'attempts_remaining', 4);
  end if;

  update public.store_admin_pin_attempt_state
  set attempt_count = attempt_count + 1,
      locked_until = case when attempt_count + 1 >= 5 then v_now + interval '15 minutes' else null end
  where user_id = p_user_id
  returning * into v_state;

  return jsonb_build_object(
    'allowed', true,
    'attempts_remaining', greatest(0, 5 - v_state.attempt_count),
    'locked_until', v_state.locked_until
  );
end;
$$;

revoke all on function public.record_store_admin_pin_attempt(uuid, boolean) from public, anon, authenticated;
grant execute on function public.record_store_admin_pin_attempt(uuid, boolean) to service_role;
