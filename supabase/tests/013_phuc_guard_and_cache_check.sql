-- Run after migrations 202612200001 through 202612200004 on a disposable database.
do $$
declare
  archived_trigger text;
  reference_trigger text;
begin
  if to_regclass('public.ai_result_cache') is null
    or to_regprocedure('public.get_ai_usage_summary_filtered(date,date,text,text)') is null then
    raise exception 'AI result cache or filtered usage summary is missing';
  end if;
  if has_table_privilege('authenticated', 'public.ai_result_cache', 'SELECT')
    or has_function_privilege('authenticated', 'public.get_ai_usage_summary_filtered(date,date,text,text)', 'EXECUTE') then
    raise exception 'AI cache or usage summary is exposed to authenticated users';
  end if;

  select pg_get_triggerdef(oid) into archived_trigger from pg_trigger
  where tgrelid = 'public.submissions'::regclass and tgname = 'submissions_block_archived_class';
  select pg_get_triggerdef(oid) into reference_trigger from pg_trigger
  where tgrelid = 'public.reference_files'::regclass and tgname = 'reference_files_limit_per_assignment';
  if archived_trigger is null or reference_trigger is null then
    raise exception 'Archived submission or reference limit trigger is missing';
  end if;
  if lower(pg_get_functiondef('public.prevent_archived_submission_insert()'::regprocedure))
    not like '%class_archived%'
    or lower(pg_get_functiondef('public.limit_assignment_reference_files()'::regprocedure))
    not like '%existing_count >= 4%' then
    raise exception 'Submission or reference guard has the wrong rule';
  end if;
end;
$$;

select 'Guard and AI cache contracts are present' as result;
