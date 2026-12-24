begin;

-- The upload-session RPC already checks class status. This trigger covers the
-- older create_submission_attempt RPC and every other submission insert path.
create function public.prevent_archived_submission_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_class_status text;
begin
  select class.status::text into target_class_status
  from public.assignments as assignment
  join public.classes as class on class.id = assignment.class_id
  where assignment.id = new.assignment_id
  for share of class;

  if target_class_status = 'ARCHIVED' then
    raise exception using errcode = 'P0001', message = 'CLASS_ARCHIVED';
  end if;
  return new;
end;
$$;

create trigger submissions_block_archived_class
before insert on public.submissions
for each row execute function public.prevent_archived_submission_insert();

commit;
