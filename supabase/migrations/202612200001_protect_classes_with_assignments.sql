-- Reject deletion at the database boundary, including concurrent assignment creation.
create or replace function public.prevent_class_delete_with_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.assignments where class_id = old.id) then
    raise exception 'CLASS_HAS_ASSIGNMENTS' using errcode = '23503';
  end if;
  return old;
end;
$$;

create trigger protect_classes_with_assignments
before delete on public.classes
for each row execute function public.prevent_class_delete_with_assignments();
