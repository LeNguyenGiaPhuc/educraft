begin;
create or replace function public.get_ai_usage_summary_filtered(from_day date default null,to_day date default null,target_model text default null,target_provider text default null)
returns table (total_calls bigint,failed_calls bigint,refused_calls bigint,avg_latency_ms numeric,avg_cost_usd numeric,priced_calls bigint,unpriced_calls bigint)
language sql stable set search_path = public as $$
select count(*), count(*) filter (where status = 'FAILED'), count(*) filter (where status = 'REFUSED'), round(avg(latency_ms), 2), round(avg(cost_usd), 6), count(*) filter (where cost_usd is not null), count(*) filter (where cost_usd is null)
from public.ai_usage_logs
where (from_day is null or (created_at at time zone 'Asia/Ho_Chi_Minh')::date >= from_day)
and (to_day is null or (created_at at time zone 'Asia/Ho_Chi_Minh')::date <= to_day)
-- Dropdowns send the original log values. Match exactly, including case.
and (target_model is null or model_name = target_model)
and (target_provider is null or provider = target_provider);
$$;
revoke all on function public.get_ai_usage_summary_filtered(date,date,text,text) from public, anon, authenticated;
grant execute on function public.get_ai_usage_summary_filtered(date,date,text,text) to service_role;
create or replace function public.get_ai_usage_filter_options()
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'models', coalesce((select jsonb_agg(v order by v) from (select distinct model_name as v from public.ai_usage_logs where model_name is not null and model_name <> '') m), '[]'::jsonb),
    'providers', coalesce((select jsonb_agg(v order by v) from (select distinct provider as v from public.ai_usage_logs where provider is not null and provider <> '') p), '[]'::jsonb)
  );
$$;
revoke all on function public.get_ai_usage_filter_options() from public, anon, authenticated;
grant execute on function public.get_ai_usage_filter_options() to service_role;
commit;
