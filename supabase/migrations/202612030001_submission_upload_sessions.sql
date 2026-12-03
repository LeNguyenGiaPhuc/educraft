-- A student may upload pages separately, but an attempt is allocated only
-- when every selected page is ready. Existing one-image attempts still work.
begin;

create table public.submission_upload_sessions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'OPEN' check (status in ('OPEN', 'COMPLETED', 'EXPIRED')),
  submission_id uuid unique references public.submissions(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  cleaned_at timestamptz
);

create unique index submission_upload_one_open_per_student
  on public.submission_upload_sessions (assignment_id, student_id)
  where status = 'OPEN';

create table public.submission_upload_files (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references public.submission_upload_sessions(id) on delete cascade,
  client_file_key uuid not null,
  storage_path text not null unique,
  original_filename text not null,
  mime_type varchar(100) not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint not null check (size_bytes between 1 and 5242880),
  created_at timestamptz not null default now(),
  unique (upload_id, client_file_key),
  check (storage_path like upload_id::text || '/%')
);

create index submission_upload_files_upload_id_index
  on public.submission_upload_files (upload_id);

alter table public.submission_upload_sessions enable row level security;
alter table public.submission_upload_files enable row level security;

create policy submission_upload_sessions_student_read
  on public.submission_upload_sessions for select to authenticated
  using (student_id = (select auth.uid()) and public.current_user_role() = 'STUDENT'::public.user_role);

create policy submission_upload_files_student_read
  on public.submission_upload_files for select to authenticated
  using (exists (
    select 1 from public.submission_upload_sessions as session
    where session.id = upload_id and session.student_id = (select auth.uid())
      and public.current_user_role() = 'STUDENT'::public.user_role
  ));

create policy submission_upload_files_student_insert
  on public.submission_upload_files for insert to authenticated
  with check (exists (
    select 1 from public.submission_upload_sessions as session
    join public.assignments as assignment on assignment.id = session.assignment_id
    join public.class_members as member
      on member.class_id = assignment.class_id and member.student_id = session.student_id
    where session.id = upload_id and session.student_id = (select auth.uid())
      and session.status = 'OPEN' and now() < session.expires_at
      and assignment.status = 'OPEN'::public.assignment_status
      and now() < assignment.due_at
      and public.current_user_role() = 'STUDENT'::public.user_role
  ));

revoke all on public.submission_upload_sessions, public.submission_upload_files from anon, authenticated;
grant select on public.submission_upload_sessions to authenticated;
grant select, insert on public.submission_upload_files to authenticated;
grant all on public.submission_upload_sessions, public.submission_upload_files to service_role;

create or replace function public.start_submission_upload(target_assignment_id uuid)
returns public.submission_upload_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  current_student_id uuid := auth.uid();
  existing public.submission_upload_sessions%rowtype;
  created public.submission_upload_sessions%rowtype;
begin
  if current_student_id is null then
    raise exception using errcode = 'P0001', message = 'AUTH_REQUIRED';
  end if;
  if not exists (
    select 1 from public.profiles as profile
    where profile.id = current_student_id
      and profile.role = 'STUDENT'::public.user_role
      and profile.status = 'ACTIVE'::public.account_status
  ) then
    raise exception using errcode = 'P0001', message = 'SUBMISSION_ROLE_FORBIDDEN';
  end if;
  if not public.can_submit_to_assignment(target_assignment_id) then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_UNAVAILABLE';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_assignment_id::text || ':' || current_student_id::text, 0)
  );
  select * into existing from public.submission_upload_sessions
  where assignment_id = target_assignment_id and student_id = current_student_id and status = 'OPEN'
  for update;
  if found then
    if existing.expires_at > pg_catalog.clock_timestamp() then return existing; end if;
    update public.submission_upload_sessions set status = 'EXPIRED' where id = existing.id;
  end if;
  insert into public.submission_upload_sessions (assignment_id, student_id)
  values (target_assignment_id, current_student_id) returning * into created;
  return created;
end;
$$;

create or replace function public.complete_submission_upload(
  target_upload_id uuid, ordered_file_ids uuid[]
)
returns public.submissions
language plpgsql security definer set search_path = ''
as $$
declare
  current_student_id uuid := auth.uid();
  upload public.submission_upload_sessions%rowtype;
  assignment public.assignments%rowtype;
  next_attempt_number integer;
  created public.submissions%rowtype;
  file_count integer;
begin
  if current_student_id is null then
    raise exception using errcode = 'P0001', message = 'AUTH_REQUIRED';
  end if;
  select * into upload from public.submission_upload_sessions
  where id = target_upload_id;
  if not found or upload.student_id is distinct from current_student_id then
    raise exception using errcode = 'P0001', message = 'UPLOAD_NOT_FOUND';
  end if;
  -- Match start_submission_upload's lock order: advisory lock, then row lock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(upload.assignment_id::text || ':' || current_student_id::text, 0)
  );
  select * into upload from public.submission_upload_sessions
  where id = target_upload_id for update;
  if upload.status = 'COMPLETED' then
    select * into created from public.submissions where id = upload.submission_id;
    if found then return created; end if;
    raise exception using errcode = 'P0001', message = 'UPLOAD_INCOMPLETE';
  end if;
  if upload.status <> 'OPEN' or upload.expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'UPLOAD_EXPIRED';
  end if;
  select * into assignment from public.assignments
  where id = upload.assignment_id for share;
  if not found or assignment.status <> 'OPEN'::public.assignment_status then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_CLOSED';
  end if;
  if not exists (
    select 1 from public.profiles as profile
    join public.class_members as member on member.student_id = profile.id
    where profile.id = current_student_id
      and profile.role = 'STUDENT'::public.user_role
      and profile.status = 'ACTIVE'::public.account_status
      and member.class_id = assignment.class_id
  ) then
    raise exception using errcode = 'P0001', message = 'STUDENT_NOT_ENROLLED';
  end if;
  if pg_catalog.clock_timestamp() >= assignment.due_at then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_EXPIRED';
  end if;
  file_count := cardinality(ordered_file_ids);
  if file_count is null or file_count = 0
    or cardinality(array(select distinct id from unnest(ordered_file_ids) as id)) <> file_count
    or exists (
      select 1 from unnest(ordered_file_ids) as requested(id)
      where not exists (
        select 1 from public.submission_upload_files as file
        where file.upload_id = target_upload_id and file.id = requested.id
      )
    )
    or exists (
      select 1 from public.submission_upload_files as file
      where file.upload_id = target_upload_id and file.id = any(ordered_file_ids)
        and not exists (select 1 from storage.objects as object
          where object.bucket_id = 'student-submissions' and object.name = file.storage_path)
    )
  then
    raise exception using errcode = 'P0001', message = 'UPLOAD_INCOMPLETE';
  end if;
  select coalesce(max(attempt_number), 0) + 1 into next_attempt_number
  from public.submissions
  where assignment_id = upload.assignment_id and student_id = current_student_id;
  if pg_catalog.clock_timestamp() >= assignment.due_at then
    raise exception using errcode = 'P0001', message = 'ASSIGNMENT_EXPIRED';
  end if;
  insert into public.submissions (assignment_id, student_id, attempt_number, status)
  values (upload.assignment_id, current_student_id, next_attempt_number,
    'SUBMITTED'::public.submission_status)
  returning * into created;
  insert into public.submission_files (
    submission_id, storage_path, original_filename, mime_type, size_bytes, page_order
  )
  select created.id, file.storage_path, file.original_filename, file.mime_type,
    file.size_bytes, requested.page_order::integer
  from unnest(ordered_file_ids) with ordinality as requested(id, page_order)
  join public.submission_upload_files as file
    on file.id = requested.id and file.upload_id = target_upload_id;
  update public.submission_upload_sessions set status = 'COMPLETED', submission_id = created.id
  where id = target_upload_id;
  return created;
end;
$$;

revoke all on function public.start_submission_upload(uuid) from public, anon, authenticated;
revoke all on function public.complete_submission_upload(uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.start_submission_upload(uuid) to authenticated;
grant execute on function public.complete_submission_upload(uuid,uuid[]) to authenticated;

-- Extend the existing private bucket rules without changing legacy paths.
create or replace function public.can_upload_submission_storage_object(object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when (storage.foldername(object_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.can_upload_submission_file(((storage.foldername(object_name))[1])::uuid)
    else false
  end or exists (
    select 1 from public.submission_upload_sessions as session
    join public.assignments as assignment on assignment.id = session.assignment_id
    join public.class_members as member
      on member.class_id = assignment.class_id and member.student_id = session.student_id
    where session.id::text = (storage.foldername(object_name))[1]
      and session.student_id = (select auth.uid())
      and session.status = 'OPEN' and now() < session.expires_at
      and assignment.status = 'OPEN'::public.assignment_status and now() < assignment.due_at
      and public.current_user_role() = 'STUDENT'::public.user_role
  );
$$;

create or replace function public.can_read_submission_storage_object(object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.submission_files as file
    join public.submissions as submission on submission.id = file.submission_id
    join public.assignments as assignment on assignment.id = submission.assignment_id
    join public.classes as class on class.id = assignment.class_id
    where file.storage_path = object_name and (
      (public.current_user_role() = 'STUDENT'::public.user_role
        and submission.student_id = (select auth.uid()))
      or (public.current_user_role() = 'TEACHER'::public.user_role
        and class.teacher_id = (select auth.uid()))
    )
  ) or exists (
    select 1 from public.submission_upload_sessions as session
    where session.id::text = (storage.foldername(object_name))[1]
      and session.student_id = (select auth.uid())
      and session.status = 'OPEN'
      and public.current_user_role() = 'STUDENT'::public.user_role
  );
$$;

commit;
