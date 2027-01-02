grant select on table public."Subjects" to anon, authenticated;

drop policy if exists "السماح بالقراءة" on public."Subjects";
create policy "السماح بالقراءة"
on public."Subjects"
for select
to public
using (is_active is distinct from false);
