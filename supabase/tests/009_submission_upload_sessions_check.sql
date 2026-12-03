-- Run after migration 202612030001 on a disposable Supabase database.
do $$
begin
  if to_regclass('public.submission_upload_sessions') is null
    or to_regclass('public.submission_upload_files') is null then
    raise exception 'Upload session tables are missing';
  end if;
  if to_regprocedure('public.start_submission_upload(uuid)') is null
    or to_regprocedure('public.complete_submission_upload(uuid,uuid[])') is null then
    raise exception 'Upload session RPC is missing';
  end if;
  if has_table_privilege('authenticated', 'public.submission_upload_sessions', 'INSERT') then
    raise exception 'Students must create sessions through the RPC';
  end if;
  if has_function_privilege('anon', 'public.complete_submission_upload(uuid,uuid[])', 'EXECUTE') then
    raise exception 'Anonymous users must not complete uploads';
  end if;
  if not has_function_privilege('authenticated', 'public.complete_submission_upload(uuid,uuid[])', 'EXECUTE') then
    raise exception 'Students cannot complete uploads';
  end if;
end;
$$;

do $$
declare
  definition text;
begin
  select lower(pg_get_functiondef('public.complete_submission_upload(uuid,uuid[])'::regprocedure)) into definition;
  if definition not like '%pg_advisory_xact_lock%'
    or definition not like '%clock_timestamp() >=%'
    or definition not like '%for update%'
    or definition not like '%submission_files%'
    or definition not like '%with ordinality%'
  then
    raise exception 'Completion RPC lacks an atomic allocation, deadline or page-order rule';
  end if;
end;
$$;

select 'Upload session contract is present' as result;
