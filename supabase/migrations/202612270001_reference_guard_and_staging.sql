-- Serialize deletion with reference changes and submission completion.
create or replace function public.guard_last_reference()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.assignments where id = old.assignment_id for update;
  if found and exists (
    select 1 from public.submissions where assignment_id = old.assignment_id
  ) and not exists (
    select 1 from public.reference_files
    where assignment_id = old.assignment_id and id <> old.id
  ) then
    raise exception 'LAST_REFERENCE_REQUIRED';
  end if;
  return old;
end;
$$;

revoke all on function public.guard_last_reference() from public, anon, authenticated;
drop trigger if exists reference_files_keep_last on public.reference_files;
create trigger reference_files_keep_last before delete on public.reference_files
for each row execute function public.guard_last_reference();

-- No client policies. Only signed uploads and server-side validation/cleanup.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('educraft-image-staging', 'educraft-image-staging', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
