begin;

create function public.limit_assignment_reference_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_count integer;
begin
  -- Serialize concurrent inserts for the same assignment before counting.
  perform 1 from public.assignments where id = new.assignment_id for update;
  select count(*) into existing_count
  from public.reference_files where assignment_id = new.assignment_id;
  if existing_count >= 4 then
    raise exception using errcode = 'P0001', message = 'REFERENCE_LIMIT_REACHED';
  end if;
  return new;
end;
$$;

create trigger reference_files_limit_per_assignment
before insert on public.reference_files
for each row execute function public.limit_assignment_reference_files();

commit;
