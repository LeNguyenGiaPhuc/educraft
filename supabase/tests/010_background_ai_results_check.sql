-- Run after migration 202612030002 on a disposable database.
do $$
begin
  if to_regclass('public.ai_jobs') is null
    or to_regclass('public.reference_analysis_pages') is null
    or to_regclass('public.submission_analysis_pages') is null
    or to_regclass('public.submission_results') is null
    or to_regclass('public.submission_result_history') is null then
    raise exception 'Background AI tables are missing';
  end if;
  if to_regprocedure('public.claim_ai_jobs(text,integer,integer)') is null
    or to_regprocedure('public.publish_ai_result(uuid,integer,jsonb)') is null
    or to_regprocedure('public.correct_submission_result(uuid,integer,text,numeric,text,text)') is null then
    raise exception 'Background AI RPCs are missing';
  end if;
  if has_function_privilege('authenticated', 'public.claim_ai_jobs(text,integer,integer)', 'EXECUTE')
    or has_function_privilege('anon', 'public.publish_ai_result(uuid,integer,jsonb)', 'EXECUTE') then
    raise exception 'AI worker RPC is public';
  end if;
  if has_table_privilege('authenticated', 'public.submission_results', 'UPDATE') then
    raise exception 'Published results must be updated through an RPC';
  end if;
  if exists (
    select 1 from pg_attribute
    where attrelid = 'public.ai_usage_logs'::regclass
      and attname = 'submission_id' and attnotnull
  ) then
    raise exception 'Reference AI calls must be loggable before a submission exists';
  end if;
end;
$$;

select 'Background AI contract is present' as result;
