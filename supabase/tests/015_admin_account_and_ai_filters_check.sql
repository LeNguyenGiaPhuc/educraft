-- Read-only checks after the two 20261226 migrations.
do $$
declare
  options jsonb;
  sample_model text;
  sample_provider text;
  rpc regprocedure;
begin
  if not exists (
    select 1 from pg_index
    where indexrelid = to_regclass('public.profiles_username_case_insensitive_unique')
      and indrelid = 'public.profiles'::regclass and indisunique and indisvalid
      and indexprs is not null and indpred is null
  ) then
    raise exception 'Missing unique index for case-insensitive usernames';
  end if;

  foreach rpc in array array[
    'public.get_ai_usage_filter_options()'::regprocedure,
    'public.get_ai_usage_summary_filtered(date,date,text,text)'::regprocedure
  ] loop
    if has_function_privilege('anon', rpc, 'execute')
      or has_function_privilege('authenticated', rpc, 'execute')
      or not has_function_privilege('service_role', rpc, 'execute') then
      raise exception 'Check access to %', rpc;
    end if;
  end loop;

  options := public.get_ai_usage_filter_options();
  if jsonb_typeof(options->'models') is distinct from 'array'
    or jsonb_typeof(options->'providers') is distinct from 'array' then
    raise exception 'Expected arrays for model and provider options';
  end if;

  -- A shorter prefix must not count longer names, even if both are options.
  sample_model := left(options->'models'->>0, -1);
  sample_provider := left(options->'providers'->>0, -1);
  if sample_model is not null and
    (select total_calls from public.get_ai_usage_summary_filtered(target_model => sample_model))
    is distinct from (select count(*) from public.ai_usage_logs where model_name = sample_model) then
    raise exception 'Model filter is not exact';
  end if;
  if sample_provider is not null and
    (select total_calls from public.get_ai_usage_summary_filtered(target_provider => sample_provider))
    is distinct from (select count(*) from public.ai_usage_logs where provider = sample_provider) then
    raise exception 'Provider filter is not exact';
  end if;
end;
$$;

select 'Admin account and AI filter checks passed' as result;
