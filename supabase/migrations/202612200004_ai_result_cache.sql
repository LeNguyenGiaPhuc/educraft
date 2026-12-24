begin;

create table public.ai_result_cache (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.ai_result_cache enable row level security;
grant select, insert, update on public.ai_result_cache to service_role;

commit;
