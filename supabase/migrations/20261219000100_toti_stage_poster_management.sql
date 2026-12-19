-- Toti-managed school subject posters.
-- Public files are immutable-by-path; publishing creates a new object and archives
-- the previous record. Only a failed, unpublished private draft can be cleaned up.

create or replace function public.has_store_admin_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select public.is_store_admin() and exists (
    select 1
      from public.store_admin_mfa_sessions as s
     where s.user_id = auth.uid()
       and s.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
       and s.expires_at > pg_catalog.now()
       and s.auth_method in ('pin', 'passkey')
  );
$function$;

revoke all on function public.has_store_admin_access() from public;
grant execute on function public.has_store_admin_access() to authenticated;

create table if not exists public.store_stage_posters (
  id uuid primary key default gen_random_uuid(),
  stage text not null check (stage in ('primary', 'preparatory', 'secondary')),
  subject text not null check (char_length(btrim(subject)) between 1 and 60),
  draft_image_path text not null check (
    draft_image_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$'
  ),
  published_image_path text check (
    published_image_path is null or
    published_image_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$'
  ),
  alt_text text not null check (char_length(btrim(alt_text)) between 3 and 240),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  published_at timestamptz,
  constraint store_stage_posters_published_fields_check check (
    (status = 'draft' and published_at is null and published_image_path is null)
    or (status = 'published' and published_at is not null and published_image_path is not null)
    or (status = 'archived' and (
      (published_at is null and published_image_path is null)
      or (published_at is not null and published_image_path is not null)
    ))
  )
);

alter table public.store_stage_posters
  drop constraint if exists store_stage_posters_published_fields_check;
alter table public.store_stage_posters
  add constraint store_stage_posters_published_fields_check check (
    (status = 'draft' and published_at is null and published_image_path is null)
    or (status = 'published' and published_at is not null and published_image_path is not null)
    or (status = 'archived' and (
      (published_at is null and published_image_path is null)
      or (published_at is not null and published_image_path is not null)
    ))
  );

create index if not exists store_stage_posters_public_idx
  on public.store_stage_posters (stage, subject, published_at desc)
  where status = 'published';
create index if not exists store_stage_posters_admin_idx
  on public.store_stage_posters (created_at desc);
create unique index if not exists store_stage_posters_one_published_per_subject_idx
  on public.store_stage_posters (stage, subject)
  where status = 'published';

alter table public.store_stage_posters enable row level security;
grant select on public.store_stage_posters to anon, authenticated;
grant insert, update on public.store_stage_posters to authenticated;

drop policy if exists "Public can read published stage posters" on public.store_stage_posters;
create policy "Public can read published stage posters"
  on public.store_stage_posters for select to anon, authenticated
  using (status = 'published');

drop policy if exists "Verified admins can read stage poster records" on public.store_stage_posters;
create policy "Verified admins can read stage poster records"
  on public.store_stage_posters for select to authenticated
  using (public.has_store_admin_access());

drop policy if exists "Verified admins can create own stage poster drafts" on public.store_stage_posters;
create policy "Verified admins can create own stage poster drafts"
  on public.store_stage_posters for insert to authenticated
  with check (
    public.has_store_admin_access()
    and status = 'draft'
    and char_length(btrim(subject)) between 1 and 60
    and created_by = auth.uid()
    and published_at is null
    and published_image_path is null
    and split_part(draft_image_path, '/', 1) = auth.uid()::text
  );

drop policy if exists "Verified admins can update own stage poster drafts" on public.store_stage_posters;
create policy "Verified admins can update own stage poster drafts"
  on public.store_stage_posters for update to authenticated
  using (public.has_store_admin_access() and status = 'draft' and created_by = auth.uid())
  with check (
    public.has_store_admin_access()
    and status = 'draft'
    and char_length(btrim(subject)) between 1 and 60
    and created_by = auth.uid()
    and published_at is null
    and published_image_path is null
    and split_part(draft_image_path, '/', 1) = auth.uid()::text
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('store-stage-poster-drafts', 'store-stage-poster-drafts', false, 2097152, array['image/png']::text[]),
  ('store-stage-posters', 'store-stage-posters', true, 2097152, array['image/png']::text[])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Verified admins can read own stage poster draft files" on storage.objects;
create policy "Verified admins can read own stage poster draft files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'store-stage-poster-drafts'
    and public.has_store_admin_access()
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "Verified admins can delete own stage poster draft files" on storage.objects;
create policy "Verified admins can delete own stage poster draft files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'store-stage-poster-drafts'
    and public.has_store_admin_access()
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "Verified admins can upload own stage poster draft files" on storage.objects;
create policy "Verified admins can upload own stage poster draft files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-stage-poster-drafts'
    and public.has_store_admin_access()
    and split_part(name, '/', 1) = auth.uid()::text
    and name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$'
  );

-- Never allow deleting published poster objects; replacement is archive-only.
drop policy if exists "Verified admins can remove own stage poster files" on storage.objects;
drop policy if exists "Verified admins can delete own stage poster files" on storage.objects;

drop policy if exists "Verified admins can publish own stage poster files" on storage.objects;
create policy "Verified admins can publish own stage poster files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-stage-posters'
    and public.has_store_admin_access()
    and split_part(name, '/', 1) = auth.uid()::text
    and name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$'
  );

create or replace function public.publish_store_stage_poster(
  p_poster_id uuid,
  p_expected_stage text,
  p_expected_subject text,
  p_expected_draft_image_path text,
  p_expected_published_image_path text,
  p_expected_alt_text text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  draft_stage text;
  draft_subject text;
  draft_image_path text;
  draft_alt_text text;
begin
  if not public.has_store_admin_access() then
    raise exception 'A verified administrator session is required.';
  end if;
  if p_poster_id is null
     or p_expected_stage is null
     or p_expected_stage not in ('primary', 'preparatory', 'secondary')
     or p_expected_subject is null
     or char_length(btrim(p_expected_subject)) not between 1 and 60
     or p_expected_draft_image_path is null
     or p_expected_published_image_path is null
     or p_expected_alt_text is null then
    raise exception 'A complete stage poster draft is required.';
  end if;

  select poster.stage, poster.subject, poster.draft_image_path, poster.alt_text
    into draft_stage, draft_subject, draft_image_path, draft_alt_text
    from public.store_stage_posters as poster
   where poster.id = p_poster_id
     and poster.status = 'draft'
     and poster.created_by = auth.uid()
   for update;

  if not found then return false; end if;

  if draft_stage is distinct from p_expected_stage
     or draft_subject is distinct from p_expected_subject
     or draft_image_path is distinct from p_expected_draft_image_path
     or draft_alt_text is distinct from p_expected_alt_text then
    raise exception 'The stage poster draft changed after review; review it again before publishing.';
  end if;

  if split_part(draft_image_path, '/', 1) <> auth.uid()::text
     or split_part(p_expected_published_image_path, '/', 1) <> auth.uid()::text
     or p_expected_published_image_path !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}\.png$' then
    raise exception 'The stage poster image path is invalid.';
  end if;

  if not exists (
    select 1 from storage.objects
     where bucket_id = 'store-stage-poster-drafts' and name = draft_image_path
  ) then
    raise exception 'The private stage poster draft image is missing.';
  end if;

  if not exists (
    select 1 from storage.objects
     where bucket_id = 'store-stage-posters' and name = p_expected_published_image_path
  ) then
    raise exception 'The public stage poster image is missing.';
  end if;

  update public.store_stage_posters
     set status = 'archived', updated_at = pg_catalog.now()
   where stage = draft_stage and subject = draft_subject and status = 'published';

  update public.store_stage_posters
     set status = 'published',
         published_image_path = p_expected_published_image_path,
         published_at = pg_catalog.now(),
         updated_at = pg_catalog.now()
   where id = p_poster_id and status = 'draft';

  return found;
end;
$function$;

revoke all on function public.publish_store_stage_poster(uuid, text, text, text, text, text) from public;
grant execute on function public.publish_store_stage_poster(uuid, text, text, text, text, text) to authenticated;
