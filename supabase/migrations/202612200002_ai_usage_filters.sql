begin;

create function public.get_ai_usage_summary_filtered(
  from_day date default null,
  to_day date default null,
  target_model text default null,
  target_provider text default null
)
returns table (
  total_calls bigint,
  failed_calls bigint,
  refused_calls bigint,
  avg_latency_ms numeric,
  avg_cost_usd numeric,
  priced_calls bigint,
  unpriced_calls bigint
)
language sql
stable
set search_path = public
as $$
  select count(*),
    count(*) filter (where status = 'FAILED'),
    count(*) filter (where status = 'REFUSED'),
    round(avg(latency_ms), 2),
    round(avg(cost_usd), 6),
    count(*) filter (where cost_usd is not null),
    count(*) filter (where cost_usd is null)
  from public.ai_usage_logs
  where (from_day is null or (created_at at time zone 'Asia/Ho_Chi_Minh')::date >= from_day)
    and (to_day is null or (created_at at time zone 'Asia/Ho_Chi_Minh')::date <= to_day)
    and (target_model is null or model_name = target_model)
    and (target_provider is null or provider = target_provider);
$$;

revoke all on function public.get_ai_usage_summary_filtered(date,date,text,text) from public;
grant execute on function public.get_ai_usage_summary_filtered(date,date,text,text) to service_role;

commit;
