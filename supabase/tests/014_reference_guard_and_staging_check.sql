-- Read-only checks after 202612270001_reference_guard_and_staging.sql.
do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.reference_files'::regclass
      and tgname = 'reference_files_keep_last'
      and tgfoid = 'public.guard_last_reference()'::regprocedure
      and tgenabled in ('O', 'A')
  ) then
    raise exception 'Missing or disabled last reference guard';
  end if;
  if has_function_privilege('anon', 'public.guard_last_reference()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.guard_last_reference()', 'EXECUTE') then
    raise exception 'Guard must only run as a trigger';
  end if;
  if not exists (
    select 1 from storage.buckets where id = 'educraft-image-staging'
      and public is false and file_size_limit = 5242880
      and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
  ) then
    raise exception 'Check staging bucket privacy, size and MIME types';
  end if;
end;
$$;
select 'Reference guard and private staging bucket are configured' as result;
