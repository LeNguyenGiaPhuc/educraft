begin;

alter table public.assignments add column reference_revision integer not null default 0;

-- Preparing a teacher's reference pages consumes AI calls before a student submission exists.
alter table public.ai_usage_logs alter column submission_id drop not null;

create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('PREPARE_REFERENCE', 'EVALUATE_SUBMISSION')),
  target_id uuid not null,
  reference_revision integer not null,
  status text not null check (status in ('WAITING_REFERENCE', 'READY', 'RUNNING', 'DONE', 'FAILED')),
  attempts integer not null default 0,
  run_after timestamptz not null default now(),
  lease_owner text,
  lease_until timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, target_id, reference_revision)
);
create index ai_jobs_claim_index on public.ai_jobs (status, run_after, lease_until);

create table public.reference_analysis_pages (
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  reference_revision integer not null,
  reference_file_id uuid not null,
  page_order integer not null,
  transcription text not null,
  uncertain_content jsonb not null default '[]'::jsonb,
  status text not null default 'READY',
  model_name text,
  created_at timestamptz not null default now(),
  primary key (assignment_id, reference_revision, reference_file_id)
);

create table public.submission_analysis_pages (
  submission_id uuid not null references public.submissions(id) on delete cascade,
  submission_file_id uuid not null references public.submission_files(id) on delete cascade,
  page_order integer not null,
  transcription text not null,
  uncertain_content jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (submission_id, submission_file_id)
);

create table public.submission_results (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  reference_revision integer not null,
  source text not null check (source in ('AI', 'TEACHER')),
  coverage_score numeric(5,2) not null check (coverage_score between 0 and 100),
  final_status text not null check (final_status in ('COMPLETED', 'NEEDS_COMPLETION')),
  feedback text not null check (length(trim(feedback)) > 0),
  note text,
  published_at timestamptz not null default now(),
  edited_by uuid references public.profiles(id) on delete set null,
  version integer not null default 1 check (version > 0)
);
create table public.submission_result_history (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions(id) on delete cascade,
  reference_revision integer not null,
  source text not null,
  coverage_score numeric(5,2) not null,
  final_status text not null,
  feedback text not null,
  note text,
  edited_by uuid,
  version integer not null,
  recorded_at timestamptz not null default now()
);
create index submission_result_history_submission_index
  on public.submission_result_history (submission_id, version);

alter table public.ai_jobs enable row level security;
alter table public.reference_analysis_pages enable row level security;
alter table public.submission_analysis_pages enable row level security;
alter table public.submission_results enable row level security;
alter table public.submission_result_history enable row level security;
revoke all on public.ai_jobs, public.reference_analysis_pages, public.submission_analysis_pages,
  public.submission_results, public.submission_result_history from anon, authenticated;
grant all on public.ai_jobs, public.reference_analysis_pages, public.submission_analysis_pages,
  public.submission_results, public.submission_result_history to service_role;
grant select on public.submission_results to authenticated;
create policy submission_results_read on public.submission_results for select to authenticated
using (exists (
  select 1 from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  join public.classes as class on class.id = assignment.class_id
  where submission.id = submission_id and (
    (public.current_user_role() = 'STUDENT'::public.user_role
      and submission.student_id = (select auth.uid()))
    or (public.current_user_role() = 'TEACHER'::public.user_role
      and class.teacher_id = (select auth.uid()))
  )
));

create function public.record_submission_result_history()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.submission_result_history
    (submission_id, reference_revision, source, coverage_score, final_status,
     feedback, note, edited_by, version)
  values (new.submission_id, new.reference_revision, new.source, new.coverage_score,
    new.final_status, new.feedback, new.note, new.edited_by, new.version);
  return new;
end;
$$;
create trigger submission_result_history_write after insert or update on public.submission_results
for each row execute function public.record_submission_result_history();

create function public.is_submission_upload_complete(target_submission_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.submission_files as file
    join public.submission_upload_files as uploaded on uploaded.storage_path = file.storage_path
    join public.submission_upload_sessions as session on session.id = uploaded.upload_id
    where file.submission_id = target_submission_id and session.status <> 'COMPLETED'
  );
$$;
revoke all on function public.is_submission_upload_complete(uuid) from public, anon, authenticated;
grant execute on function public.is_submission_upload_complete(uuid) to service_role;

create function public.enqueue_submission_ai_job()
returns trigger language plpgsql security definer set search_path = '' as $$
declare revision integer;
declare initial_status text;
begin
  select reference_revision into revision from public.assignments
  where id = (select assignment_id from public.submissions where id = new.submission_id);
  select case when public.is_submission_upload_complete(new.submission_id) and exists (
    select 1 from public.ai_jobs as job
    where job.kind = 'PREPARE_REFERENCE'
      and job.target_id = (select assignment_id from public.submissions where id = new.submission_id)
      and job.reference_revision = revision and job.status = 'DONE'
  ) then 'READY' else 'WAITING_REFERENCE' end into initial_status;
  insert into public.ai_jobs (kind, target_id, reference_revision, status)
  values ('EVALUATE_SUBMISSION', new.submission_id, revision, initial_status)
  on conflict (kind, target_id, reference_revision) do nothing;
  return new;
end;
$$;
create trigger submission_file_ai_enqueue after insert on public.submission_files
for each row execute function public.enqueue_submission_ai_job();

create function public.wake_completed_upload_ai()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'COMPLETED' and old.status <> 'COMPLETED' then
    update public.ai_jobs as job set status = 'READY', updated_at = now()
    from public.submissions as submission
    where submission.id = new.submission_id and job.target_id = submission.id
      and job.kind = 'EVALUATE_SUBMISSION' and job.status = 'WAITING_REFERENCE'
      and exists (select 1 from public.ai_jobs as reference_job
        where reference_job.kind = 'PREPARE_REFERENCE'
          and reference_job.target_id = submission.assignment_id
          and reference_job.reference_revision = job.reference_revision
          and reference_job.status = 'DONE');
  end if;
  return new;
end;
$$;
create trigger upload_session_ai_wake after update of status on public.submission_upload_sessions
for each row execute function public.wake_completed_upload_ai();

create function public.enqueue_reference_ai_job()
returns trigger language plpgsql security definer set search_path = '' as $$
declare changed_assignment_id uuid;
declare next_revision integer;
begin
  if tg_op = 'DELETE' then changed_assignment_id := old.assignment_id;
  else changed_assignment_id := new.assignment_id; end if;
  update public.assignments set reference_revision = reference_revision + 1
  where id = changed_assignment_id returning reference_revision into next_revision;
  if next_revision is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  insert into public.ai_jobs (kind, target_id, reference_revision, status, run_after)
  values ('PREPARE_REFERENCE', changed_assignment_id, next_revision, 'READY', now() + interval '15 seconds');
  insert into public.ai_jobs (kind, target_id, reference_revision, status)
  select 'EVALUATE_SUBMISSION', submission.id, next_revision, 'WAITING_REFERENCE'
  from public.submissions as submission where submission.assignment_id = changed_assignment_id
  on conflict (kind, target_id, reference_revision) do nothing;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;
create trigger reference_ai_enqueue after insert or update or delete on public.reference_files
for each row execute function public.enqueue_reference_ai_job();

-- Claim and retry jobs within one row-locked database transaction.
create function public.claim_ai_jobs(worker_id text, batch_size integer, lease_seconds integer)
returns setof public.ai_jobs language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  -- A process may die without calling fail_ai_job; expired leases still obey the retry limit.
  update public.ai_jobs set status = 'FAILED', last_error_code = 'AI_WORKER_INTERRUPTED',
    lease_owner = null, lease_until = null, updated_at = now()
  where status = 'RUNNING' and lease_until < now() and attempts >= 3;
  return query
  with claim as (
    select id from public.ai_jobs
    where (status = 'READY' and run_after <= now())
      or (status = 'RUNNING' and lease_until < now() and attempts < 3)
    order by run_after, created_at
    for update skip locked limit least(greatest(batch_size, 1), 10)
  )
  update public.ai_jobs as job set status = 'RUNNING', attempts = attempts + 1,
    lease_owner = worker_id, lease_until = now() + make_interval(secs => lease_seconds),
    updated_at = now()
  from claim where job.id = claim.id returning job.*;
end;
$$;

create function public.heartbeat_ai_job(job_id uuid, worker_id text, lease_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  update public.ai_jobs set lease_until = now() + make_interval(secs => lease_seconds), updated_at = now()
  where id = job_id and status = 'RUNNING' and lease_owner = worker_id;
  return found;
end;
$$;

create function public.finish_ai_job(job_id uuid, worker_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare finished public.ai_jobs%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  update public.ai_jobs set status = 'DONE', lease_owner = null, lease_until = null, updated_at = now()
  where id = job_id and status = 'RUNNING' and lease_owner = worker_id
  returning * into finished;
  if not found then return false; end if;
  if finished.kind = 'PREPARE_REFERENCE' then
    update public.ai_jobs as job set status = 'READY', updated_at = now()
    from public.submissions as submission
    where job.kind = 'EVALUATE_SUBMISSION' and job.target_id = submission.id
      and submission.assignment_id = finished.target_id
      and job.reference_revision = finished.reference_revision
      and job.status = 'WAITING_REFERENCE'
      and public.is_submission_upload_complete(submission.id);
  end if;
  return true;
end;
$$;

create function public.fail_ai_job(job_id uuid, worker_id text, error_code text, retry_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  update public.ai_jobs set status = case when retry_at is null then 'FAILED' else 'READY' end,
    run_after = coalesce(retry_at, run_after), last_error_code = left(error_code, 100),
    lease_owner = null, lease_until = null, updated_at = now()
  where id = job_id and status = 'RUNNING' and lease_owner = worker_id;
  return found;
end;
$$;

create function public.publish_ai_result(target_submission_id uuid, target_revision integer, result jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_result public.submission_results%rowtype;
declare assignment_revision integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  select assignment.reference_revision into assignment_revision
  from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  where submission.id = target_submission_id for update of assignment;
  if assignment_revision is distinct from target_revision then return false; end if;
  select * into current_result from public.submission_results
  where submission_id = target_submission_id for update;
  if found and current_result.reference_revision >= target_revision then return false; end if;
  if (result->>'coverage_score')::numeric not between 0 and 100
    or result->>'final_status' not in ('COMPLETED', 'NEEDS_COMPLETION')
    or length(trim(result->>'feedback')) = 0 then raise exception 'INVALID_AI_RESULT'; end if;
  insert into public.submission_results
    (submission_id, reference_revision, source, coverage_score, final_status, feedback, note, version)
  values (target_submission_id, target_revision, 'AI', (result->>'coverage_score')::numeric,
    result->>'final_status', result->>'feedback', result->>'note',
    coalesce(current_result.version, 0) + 1)
  on conflict (submission_id) do update set
    reference_revision = excluded.reference_revision, source = 'AI',
    coverage_score = excluded.coverage_score, final_status = excluded.final_status,
    feedback = excluded.feedback, note = excluded.note, version = excluded.version,
    edited_by = null, published_at = now();
  return true;
end;
$$;

create function public.correct_submission_result(target_submission_id uuid, expected_version integer,
  target_final_status text, target_coverage_score numeric, target_feedback text, correction_reason text)
returns public.submission_results language plpgsql security definer set search_path = '' as $$
declare current_result public.submission_results%rowtype;
begin
  if not exists (
    select 1 from public.profiles as profile
    join public.classes as class on class.teacher_id = profile.id
    join public.assignments as assignment on assignment.class_id = class.id
    join public.submissions as submission on submission.assignment_id = assignment.id
    where profile.id = auth.uid() and profile.role = 'TEACHER'::public.user_role
      and profile.status = 'ACTIVE'::public.account_status
      and submission.id = target_submission_id
  ) then raise exception 'FORBIDDEN'; end if;
  if target_final_status not in ('COMPLETED', 'NEEDS_COMPLETION')
    or target_coverage_score not between 0 and 100
    or length(trim(target_feedback)) = 0
    or length(trim(correction_reason)) = 0 then raise exception 'INVALID_CORRECTION'; end if;
  update public.submission_results set source = 'TEACHER',
    final_status = target_final_status, coverage_score = target_coverage_score,
    feedback = target_feedback, note = correction_reason, edited_by = auth.uid(),
    version = version + 1, published_at = now()
  where submission_id = target_submission_id and version = expected_version
  returning * into current_result;
  if not found then raise exception 'RESULT_VERSION_CONFLICT'; end if;
  return current_result;
end;
$$;

revoke all on function public.claim_ai_jobs(text,integer,integer),
  public.heartbeat_ai_job(uuid,text,integer), public.finish_ai_job(uuid,text),
  public.fail_ai_job(uuid,text,text,timestamptz), public.publish_ai_result(uuid,integer,jsonb)
  from public, anon, authenticated;
grant execute on function public.claim_ai_jobs(text,integer,integer),
  public.heartbeat_ai_job(uuid,text,integer), public.finish_ai_job(uuid,text),
  public.fail_ai_job(uuid,text,text,timestamptz), public.publish_ai_result(uuid,integer,jsonb)
  to service_role;
revoke all on function public.correct_submission_result(uuid,integer,text,numeric,text,text)
  from public, anon, authenticated;
grant execute on function public.correct_submission_result(uuid,integer,text,numeric,text,text)
  to authenticated;

-- Keep already finalized teacher decisions visible in the new result model.
insert into public.submission_results
  (submission_id, reference_revision, source, coverage_score, final_status, feedback, edited_by)
select review.submission_id, assignment.reference_revision, 'TEACHER',
  coalesce(review.final_score, 0), review.final_status, review.feedback, review.teacher_id
from public.teacher_reviews as review
join public.submissions as submission on submission.id = review.submission_id
join public.assignments as assignment on assignment.id = submission.assignment_id
where review.is_finalized and review.final_status is not null and trim(review.feedback) <> ''
on conflict (submission_id) do nothing;

-- Existing submissions are queued once; missing references remain waiting.
insert into public.ai_jobs (kind, target_id, reference_revision, status)
select 'EVALUATE_SUBMISSION', submission.id, assignment.reference_revision, 'WAITING_REFERENCE'
from public.submissions as submission
join public.assignments as assignment on assignment.id = submission.assignment_id
where exists (select 1 from public.submission_files as file where file.submission_id = submission.id)
  and not exists (select 1 from public.submission_results as result where result.submission_id = submission.id)
on conflict (kind, target_id, reference_revision) do nothing;
insert into public.ai_jobs (kind, target_id, reference_revision, status)
select 'PREPARE_REFERENCE', assignment.id, assignment.reference_revision, 'READY'
from public.assignments as assignment
where exists (select 1 from public.reference_files as file where file.assignment_id = assignment.id)
on conflict (kind, target_id, reference_revision) do nothing;

commit;
