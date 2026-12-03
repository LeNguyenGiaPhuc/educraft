begin;

-- Only a completed failed AI job for the current reference revision may be
-- replaced by a teacher-authored first result.
create function public.create_manual_submission_result(
  target_submission_id uuid,
  target_final_status text,
  target_coverage_score numeric,
  target_feedback text
)
returns public.submission_results
language plpgsql security definer set search_path = '' as $$
declare
  current_teacher_id uuid := auth.uid();
  target_assignment_id uuid;
  target_reference_revision integer;
  target_class_status text;
  assigned_teacher_id uuid;
  evaluation_job public.ai_jobs%rowtype;
  saved_result public.submission_results%rowtype;
begin
  if current_teacher_id is null
    or not exists (select 1 from public.profiles as profile
      where profile.id = current_teacher_id
        and profile.role = 'TEACHER'::public.user_role
        and profile.status = 'ACTIVE'::public.account_status) then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if target_final_status is null
    or target_coverage_score is null
    or target_feedback is null
    or target_final_status not in ('COMPLETED', 'NEEDS_COMPLETION')
    or target_coverage_score not between 0 and 100
    or length(trim(target_feedback)) not between 1 and 2000 then
    raise exception using errcode = 'P0001', message = 'INVALID_MANUAL_RESULT';
  end if;

  -- Lock assignment/class before the AI job and result, matching the writers.
  select submission.assignment_id, assignment.reference_revision, class.status, class.teacher_id
    into target_assignment_id, target_reference_revision, target_class_status, assigned_teacher_id
  from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  join public.classes as class on class.id = assignment.class_id
  where submission.id = target_submission_id
  for update of assignment, class;
  if not found or assigned_teacher_id is distinct from current_teacher_id then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if target_class_status = 'ARCHIVED' then
    raise exception using errcode = 'P0001', message = 'CLASS_ARCHIVED';
  end if;

  select * into evaluation_job from public.ai_jobs as job
  where job.reference_revision = target_reference_revision
    and job.status = 'FAILED' and job.attempts >= 3
    and ((job.kind = 'EVALUATE_SUBMISSION' and job.target_id = target_submission_id)
      or (job.kind = 'PREPARE_REFERENCE' and job.target_id = target_assignment_id))
  order by case when job.kind = 'EVALUATE_SUBMISSION' then 0 else 1 end
  limit 1 for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'AI_NOT_FAILED';
  end if;

  perform 1 from public.submission_results as result
  where result.submission_id = target_submission_id for update;
  if found then
    raise exception using errcode = 'P0001', message = 'RESULT_ALREADY_EXISTS';
  end if;

  insert into public.submission_results
    (submission_id, reference_revision, source, coverage_score, final_status, feedback,
      note, edited_by, version)
  values (target_submission_id, target_reference_revision, 'TEACHER',
    target_coverage_score, target_final_status, trim(target_feedback),
    'Nhận xét thủ công sau khi AI thất bại.', current_teacher_id, 1)
  returning * into saved_result;
  return saved_result;
end;
$$;

revoke all on function public.create_manual_submission_result(uuid,text,numeric,text)
  from public, anon;
grant execute on function public.create_manual_submission_result(uuid,text,numeric,text)
  to authenticated;

-- A fresh valid worker lease can publish over a teacher result, including for
-- the same reference revision. Stale jobs and stale reference revisions cannot.
drop function public.publish_ai_result(uuid,integer,jsonb);
create function public.publish_ai_result(
  target_job_id uuid, worker_id text,
  target_submission_id uuid, target_revision integer, result jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_result public.submission_results%rowtype;
  assignment_revision integer;
  active_job public.ai_jobs%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'FORBIDDEN'; end if;
  select assignment.reference_revision into assignment_revision
  from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  where submission.id = target_submission_id for update of assignment;
  if assignment_revision is distinct from target_revision then return false; end if;

  select * into active_job from public.ai_jobs as job
  where job.id = target_job_id and job.kind = 'EVALUATE_SUBMISSION'
    and job.target_id = target_submission_id and job.reference_revision = target_revision
    and job.status = 'RUNNING' and job.lease_owner = worker_id
    and job.lease_until > now()
  for update;
  if not found then return false; end if;

  select * into current_result from public.submission_results
  where submission_id = target_submission_id for update;
  if result is null
    or result->>'coverage_score' is null
    or result->>'final_status' is null
    or result->>'feedback' is null
    or (result->>'coverage_score')::numeric not between 0 and 100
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
revoke all on function public.publish_ai_result(uuid,text,uuid,integer,jsonb)
  from public, anon, authenticated;
grant execute on function public.publish_ai_result(uuid,text,uuid,integer,jsonb)
  to service_role;

-- Result correction and legacy finalization are also blocked in archived classes.
create or replace function public.correct_submission_result(
  target_submission_id uuid, expected_version integer, target_final_status text,
  target_coverage_score numeric, target_feedback text, correction_reason text
)
returns public.submission_results language plpgsql security definer set search_path = '' as $$
declare
  current_result public.submission_results%rowtype;
  class_status text;
  assigned_teacher_id uuid;
begin
  select class.status, class.teacher_id into class_status, assigned_teacher_id
  from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  join public.classes as class on class.id = assignment.class_id
  where submission.id = target_submission_id for update of assignment, class;
  if not found or assigned_teacher_id is distinct from auth.uid()
    or not exists (select 1 from public.profiles as profile
      where profile.id = auth.uid() and profile.role = 'TEACHER'::public.user_role
        and profile.status = 'ACTIVE'::public.account_status) then
    raise exception 'FORBIDDEN';
  end if;
  if class_status = 'ARCHIVED' then raise exception 'CLASS_ARCHIVED'; end if;
  if target_final_status is null
    or target_coverage_score is null
    or target_feedback is null
    or correction_reason is null
    or target_final_status not in ('COMPLETED', 'NEEDS_COMPLETION')
    or target_coverage_score not between 0 and 100
    or length(trim(target_feedback)) not between 1 and 2000
    or length(trim(correction_reason)) not between 1 and 500 then
    raise exception 'INVALID_CORRECTION';
  end if;
  update public.submission_results set source = 'TEACHER',
    final_status = target_final_status, coverage_score = target_coverage_score,
    feedback = trim(target_feedback), note = trim(correction_reason), edited_by = auth.uid(),
    version = version + 1, published_at = now()
  where submission_id = target_submission_id and version = expected_version
  returning * into current_result;
  if not found then raise exception 'RESULT_VERSION_CONFLICT'; end if;
  return current_result;
end;
$$;

revoke all on function public.correct_submission_result(uuid,integer,text,numeric,text,text)
  from public, anon, authenticated;
grant execute on function public.correct_submission_result(uuid,integer,text,numeric,text,text)
  to authenticated;

create or replace function public.can_submit_to_assignment(target_assignment_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments as assignment
    join public.classes as class on class.id = assignment.class_id
    join public.class_members as member on member.class_id = assignment.class_id
    where assignment.id = target_assignment_id and member.student_id = auth.uid()
      and public.current_user_role() = 'STUDENT'::public.user_role
      and class.status <> 'ARCHIVED'
      and assignment.status = 'OPEN'::public.assignment_status
      and now() < assignment.due_at
  );
$$;

create or replace function public.can_upload_submission_file(target_submission_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.submissions as submission
    join public.assignments as assignment on assignment.id = submission.assignment_id
    join public.classes as class on class.id = assignment.class_id
    join public.class_members as member on member.class_id = assignment.class_id
    where submission.id = target_submission_id and submission.student_id = auth.uid()
      and member.student_id = auth.uid()
      and public.current_user_role() = 'STUDENT'::public.user_role
      and class.status <> 'ARCHIVED'
      and assignment.status = 'OPEN'::public.assignment_status
      and now() < assignment.due_at
  );
$$;

create or replace function public.is_active_teacher_for_assignment(target_assignment_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments as assignment
    join public.classes as class on class.id = assignment.class_id
    where assignment.id = target_assignment_id and class.teacher_id = auth.uid()
      and class.status <> 'ARCHIVED'
      and public.current_user_role() = 'TEACHER'::public.user_role
  );
$$;
revoke all on function public.is_active_teacher_for_assignment(uuid) from public, anon;
grant execute on function public.is_active_teacher_for_assignment(uuid) to authenticated;

-- Keep archived reference images readable but reject new/deleted storage objects.
create or replace function public.can_write_reference_storage_object(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments as assignment
    join public.classes as class on class.id = assignment.class_id
    where assignment.id::text = (storage.foldername(object_name))[1]
      and class.teacher_id = (select auth.uid())
      and class.status <> 'ARCHIVED'
      and public.current_user_role() = 'TEACHER'::public.user_role
  );
$$;
revoke all on function public.can_write_reference_storage_object(text) from public, anon;
grant execute on function public.can_write_reference_storage_object(text) to authenticated;

drop policy reference_objects_teacher_upload on storage.objects;
create policy reference_objects_teacher_upload on storage.objects for insert to authenticated
with check (bucket_id = 'reference-materials'
  and public.can_write_reference_storage_object(name)
  and owner_id = (select auth.uid()::text));
drop policy reference_objects_teacher_delete on storage.objects;
create policy reference_objects_teacher_delete on storage.objects for delete to authenticated
using (bucket_id = 'reference-materials'
  and public.can_write_reference_storage_object(name));

drop policy assignments_teacher_create on public.assignments;
create policy assignments_teacher_create on public.assignments for insert to authenticated
with check (public.is_assigned_teacher(class_id) and created_by = auth.uid()
  and exists (select 1 from public.classes as class where class.id = class_id and class.status <> 'ARCHIVED'));
drop policy assignments_teacher_update on public.assignments;
create policy assignments_teacher_update on public.assignments for update to authenticated
using (public.is_assigned_teacher(class_id) and exists
  (select 1 from public.classes as class where class.id = class_id and class.status <> 'ARCHIVED'))
with check (public.is_assigned_teacher(class_id) and exists
  (select 1 from public.classes as class where class.id = class_id and class.status <> 'ARCHIVED'));
drop policy assignments_teacher_delete on public.assignments;
create policy assignments_teacher_delete on public.assignments for delete to authenticated
using (public.is_assigned_teacher(class_id) and exists
  (select 1 from public.classes as class where class.id = class_id and class.status <> 'ARCHIVED'));

drop policy reference_files_teacher_create on public.reference_files;
create policy reference_files_teacher_create on public.reference_files for insert to authenticated
with check (public.is_active_teacher_for_assignment(assignment_id) and uploaded_by = auth.uid());
drop policy reference_files_teacher_update on public.reference_files;
create policy reference_files_teacher_update on public.reference_files for update to authenticated
using (public.is_active_teacher_for_assignment(assignment_id))
with check (public.is_active_teacher_for_assignment(assignment_id));
drop policy reference_files_teacher_delete on public.reference_files;
create policy reference_files_teacher_delete on public.reference_files for delete to authenticated
using (public.is_active_teacher_for_assignment(assignment_id));
drop policy reference_content_units_teacher_manage on public.reference_content_units;
create policy reference_content_units_teacher_manage on public.reference_content_units for all to authenticated
using (public.is_active_teacher_for_assignment(assignment_id))
with check (public.is_active_teacher_for_assignment(assignment_id));

create or replace function public.start_submission_upload(target_assignment_id uuid)
returns public.submission_upload_sessions language plpgsql security definer set search_path = '' as $$
declare
  current_student_id uuid := auth.uid();
  existing public.submission_upload_sessions%rowtype;
  created public.submission_upload_sessions%rowtype;
begin
  if current_student_id is null then raise exception using errcode = 'P0001', message = 'AUTH_REQUIRED'; end if;
  if not exists (select 1 from public.profiles as profile where profile.id = current_student_id
    and profile.role = 'STUDENT'::public.user_role and profile.status = 'ACTIVE'::public.account_status) then
    raise exception using errcode = 'P0001', message = 'SUBMISSION_ROLE_FORBIDDEN';
  end if;
  if exists (select 1 from public.assignments as assignment
    join public.classes as class on class.id = assignment.class_id
    where assignment.id = target_assignment_id and class.status = 'ARCHIVED') then
    raise exception using errcode = 'P0001', message = 'CLASS_ARCHIVED';
  end if;
  if not public.can_submit_to_assignment(target_assignment_id) then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_UNAVAILABLE';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_assignment_id::text || ':' || current_student_id::text, 0));
  select * into existing from public.submission_upload_sessions
    where assignment_id = target_assignment_id and student_id = current_student_id and status = 'OPEN' for update;
  if found then
    if existing.expires_at > pg_catalog.clock_timestamp() then return existing; end if;
    update public.submission_upload_sessions set status = 'EXPIRED' where id = existing.id;
  end if;
  insert into public.submission_upload_sessions (assignment_id, student_id)
    values (target_assignment_id, current_student_id) returning * into created;
  return created;
end;
$$;

create or replace function public.complete_submission_upload(target_upload_id uuid, ordered_file_ids uuid[])
returns public.submissions language plpgsql security definer set search_path = '' as $$
declare
  current_student_id uuid := auth.uid();
  upload public.submission_upload_sessions%rowtype;
  assignment public.assignments%rowtype;
  classroom public.classes%rowtype;
  next_attempt_number integer;
  created public.submissions%rowtype;
  file_count integer;
begin
  if current_student_id is null then raise exception using errcode = 'P0001', message = 'AUTH_REQUIRED'; end if;
  select * into upload from public.submission_upload_sessions where id = target_upload_id;
  if not found or upload.student_id is distinct from current_student_id then
    raise exception using errcode = 'P0001', message = 'UPLOAD_NOT_FOUND';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(upload.assignment_id::text || ':' || current_student_id::text, 0));
  select * into upload from public.submission_upload_sessions where id = target_upload_id for update;
  if upload.status = 'COMPLETED' then
    select * into created from public.submissions where id = upload.submission_id;
    if found then return created; end if;
    raise exception using errcode = 'P0001', message = 'UPLOAD_INCOMPLETE';
  end if;
  if upload.status <> 'OPEN' or upload.expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'UPLOAD_EXPIRED';
  end if;
  select * into assignment from public.assignments where id = upload.assignment_id for update;
  if not found or assignment.status <> 'OPEN'::public.assignment_status then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_CLOSED';
  end if;
  select * into classroom from public.classes where id = assignment.class_id for share;
  if not found or classroom.status = 'ARCHIVED' then
    raise exception using errcode = 'P0001', message = 'CLASS_ARCHIVED';
  end if;
  if not exists (select 1 from public.profiles as profile
    join public.class_members as member on member.student_id = profile.id
    where profile.id = current_student_id and profile.role = 'STUDENT'::public.user_role
      and profile.status = 'ACTIVE'::public.account_status and member.class_id = assignment.class_id) then
    raise exception using errcode = 'P0001', message = 'STUDENT_NOT_ENROLLED';
  end if;
  if pg_catalog.clock_timestamp() >= assignment.due_at then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_EXPIRED';
  end if;
  file_count := cardinality(ordered_file_ids);
  if file_count is null or file_count = 0
    or cardinality(array(select distinct id from unnest(ordered_file_ids) as id)) <> file_count
    or exists (select 1 from unnest(ordered_file_ids) as requested(id)
      where not exists (select 1 from public.submission_upload_files as file
        where file.upload_id = target_upload_id and file.id = requested.id))
    or exists (select 1 from public.submission_upload_files as file
      where file.upload_id = target_upload_id and file.id = any(ordered_file_ids)
        and not exists (select 1 from storage.objects as object
          where object.bucket_id = 'student-submissions' and object.name = file.storage_path)) then
    raise exception using errcode = 'P0001', message = 'UPLOAD_INCOMPLETE';
  end if;
  select coalesce(max(attempt_number), 0) + 1 into next_attempt_number
    from public.submissions where assignment_id = upload.assignment_id and student_id = current_student_id;
  if pg_catalog.clock_timestamp() >= assignment.due_at then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_EXPIRED';
  end if;
  insert into public.submissions (assignment_id, student_id, attempt_number, status)
    values (upload.assignment_id, current_student_id, next_attempt_number, 'SUBMITTED'::public.submission_status)
    returning * into created;
  insert into public.submission_files (submission_id, storage_path, original_filename, mime_type, size_bytes, page_order)
    select created.id, file.storage_path, file.original_filename, file.mime_type, file.size_bytes, requested.page_order::integer
    from unnest(ordered_file_ids) with ordinality as requested(id, page_order)
    join public.submission_upload_files as file on file.id = requested.id and file.upload_id = target_upload_id;
  update public.submission_upload_sessions set status = 'COMPLETED', submission_id = created.id where id = target_upload_id;
  return created;
end;
$$;

create or replace function public.can_upload_submission_storage_object(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when (storage.foldername(object_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.can_upload_submission_file(((storage.foldername(object_name))[1])::uuid)
    else false
  end or exists (
    select 1 from public.submission_upload_sessions as session
    join public.assignments as assignment on assignment.id = session.assignment_id
    join public.classes as class on class.id = assignment.class_id
    join public.class_members as member on member.class_id = assignment.class_id and member.student_id = session.student_id
    where session.id::text = (storage.foldername(object_name))[1]
      and session.student_id = auth.uid() and session.status = 'OPEN' and now() < session.expires_at
      and assignment.status = 'OPEN'::public.assignment_status and class.status <> 'ARCHIVED'
      and now() < assignment.due_at and public.current_user_role() = 'STUDENT'::public.user_role
  );
$$;

-- The legacy final-review RPC writes teacher_reviews in a security-definer
-- transaction. Guard that table too, so the old endpoint cannot bypass archive.
create function public.prevent_archived_teacher_review_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target_class_status text;
begin
  select class.status into target_class_status
  from public.submissions as submission
  join public.assignments as assignment on assignment.id = submission.assignment_id
  join public.classes as class on class.id = assignment.class_id
  where submission.id = new.submission_id
  for share of class;
  if target_class_status = 'ARCHIVED' then
    raise exception using errcode = 'P0001', message = 'CLASS_ARCHIVED';
  end if;
  return new;
end;
$$;
create trigger teacher_review_block_archived_class
before insert or update on public.teacher_reviews
for each row execute function public.prevent_archived_teacher_review_write();

commit;
