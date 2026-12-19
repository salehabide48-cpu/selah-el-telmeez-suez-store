-- Keep product-development survey separate from ordinary product reviews.
create table if not exists public.store_product_surveys (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null unique,
 rating smallint not null check (rating between 1 and 5),
 teacher_name text not null check (char_length(btrim(teacher_name)) between 2 and 120),
 teacher_phone text not null check (teacher_phone ~ '^[0-9]{10,15}$'),
 comment text not null check (char_length(btrim(comment)) between 3 and 1000),
 created_at timestamptz not null default now()
);
alter table public.store_product_surveys enable row level security;
revoke all on table public.store_product_surveys from anon, authenticated;
grant select on table public.store_product_surveys to authenticated;
drop policy if exists "Verified admins can read product survey complaints" on public.store_product_surveys;
create policy "Verified admins can read product survey complaints" on public.store_product_surveys
 for select to authenticated using (public.has_store_admin_access() and rating <= 3);

create or replace function public.get_store_product_survey_positive_count()
returns integer language sql stable security definer set search_path=''
as $function$ select 4 + count(*)::integer from public.store_product_surveys where rating >= 4; $function$;
revoke all on function public.get_store_product_survey_positive_count() from public;
grant execute on function public.get_store_product_survey_positive_count() to anon, authenticated;

create or replace function public.submit_store_product_survey(p_submission_id uuid,p_rating integer,p_comment text,p_teacher_phone text,p_teacher_name text)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_id uuid; v_existing public.store_product_surveys%rowtype; v_count integer;
begin
 if p_submission_id is null or p_rating is null or p_rating not between 1 and 5
 or p_teacher_name is null or char_length(btrim(p_teacher_name)) not between 2 and 120
 or p_teacher_phone is null or p_teacher_phone !~ '^[0-9]{10,15}$'
 or p_comment is null or char_length(btrim(p_comment)) not between 3 and 1000 then
 raise exception 'Invalid product survey submission.'; end if;
 insert into public.store_product_surveys(submission_id,rating,comment,teacher_phone,teacher_name)
 values(p_submission_id,p_rating::smallint,btrim(p_comment),p_teacher_phone,btrim(p_teacher_name))
 on conflict(submission_id) do nothing returning id into v_id;
 if v_id is null then
  select * into v_existing from public.store_product_surveys where submission_id=p_submission_id;
  if v_existing.id is null or v_existing.rating is distinct from p_rating::smallint
  or v_existing.comment is distinct from btrim(p_comment) or v_existing.teacher_phone is distinct from p_teacher_phone
  or v_existing.teacher_name is distinct from btrim(p_teacher_name) then return pg_catalog.jsonb_build_object('conflict',true); end if;
 end if;
 if p_rating>=4 then select 4+count(*)::integer into v_count from public.store_product_surveys where rating>=4;
  return pg_catalog.jsonb_build_object('submitted',true,'positive',true,'positive_count',v_count); end if;
 return pg_catalog.jsonb_build_object('submitted',true,'positive',false);
end; $function$;
revoke all on function public.submit_store_product_survey(uuid,integer,text,text,text) from public;
grant execute on function public.submit_store_product_survey(uuid,integer,text,text,text) to anon, authenticated;

create or replace function public.enqueue_store_product_survey_complaint()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
 if new.rating<=3 then perform public.store_push_enqueue_event('product_survey_complaint','store_product_surveys',new.id,pg_catalog.jsonb_build_object('complaint_id',new.id,'rating',new.rating)); end if;
 return new;
end; $function$;
revoke all on function public.enqueue_store_product_survey_complaint() from public, anon, authenticated;

drop trigger if exists store_product_survey_complaint_push on public.store_product_surveys;
create trigger store_product_survey_complaint_push after insert on public.store_product_surveys
 for each row execute function public.enqueue_store_product_survey_complaint();
