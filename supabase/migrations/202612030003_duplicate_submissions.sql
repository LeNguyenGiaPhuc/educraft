begin;

alter table public.ai_jobs drop constraint ai_jobs_kind_check;
alter table public.ai_jobs add constraint ai_jobs_kind_check
  check (kind in ('PREPARE_REFERENCE', 'EVALUATE_SUBMISSION', 'CHECK_DUPLICATE'));

create table public.duplicate_page_signatures (
  submission_file_id uuid primary key references public.submission_files(id) on delete cascade,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  visual_signature text not null,
  created_at timestamptz not null default now()
);
create index duplicate_page_signatures_assignment_index
  on public.duplicate_page_signatures (assignment_id);

create table public.duplicate_checks (
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  first_submission_id uuid not null references public.submissions(id) on delete cascade,
  second_submission_id uuid not null references public.submissions(id) on delete cascade,
  status text not null check (status in ('SUSPECTED', 'NOT_SUSPECTED', 'INCONCLUSIVE')),
  matching_pages jsonb not null default '[]'::jsonb,
  method_version text not null,
  checked_at timestamptz not null default now(),
  primary key (first_submission_id, second_submission_id),
  check (first_submission_id < second_submission_id)
);
create index duplicate_checks_second_index on public.duplicate_checks (second_submission_id);

alter table public.duplicate_page_signatures enable row level security;
alter table public.duplicate_checks enable row level security;
revoke all on public.duplicate_page_signatures, public.duplicate_checks from anon, authenticated;
grant all on public.duplicate_page_signatures, public.duplicate_checks to service_role;

create function public.enqueue_duplicate_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ai_jobs (kind, target_id, reference_revision, status)
  values ('CHECK_DUPLICATE', new.submission_id, 0,
    case when public.is_submission_upload_complete(new.submission_id)
      then 'READY' else 'WAITING_REFERENCE' end)
  on conflict (kind, target_id, reference_revision) do nothing;
  return new;
end;
$$;
create trigger submission_file_duplicate_enqueue after insert on public.submission_files
for each row execute function public.enqueue_duplicate_check();

create function public.wake_completed_upload_duplicate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'COMPLETED' and old.status <> 'COMPLETED' then
    update public.ai_jobs set status = 'READY', updated_at = now()
    where kind = 'CHECK_DUPLICATE' and target_id = new.submission_id
      and status = 'WAITING_REFERENCE';
  end if;
  return new;
end;
$$;
create trigger upload_session_duplicate_wake after update of status on public.submission_upload_sessions
for each row execute function public.wake_completed_upload_duplicate();

insert into public.ai_jobs (kind, target_id, reference_revision, status)
select 'CHECK_DUPLICATE', submission.id, 0, 'READY'
from public.submissions as submission
where exists (select 1 from public.submission_files as file where file.submission_id = submission.id)
on conflict (kind, target_id, reference_revision) do nothing;

commit;
