-- Run after migration 202612030003 on a disposable database.
do $$
begin
  if to_regclass('public.duplicate_page_signatures') is null
    or to_regclass('public.duplicate_checks') is null then
    raise exception 'Duplicate detection tables are missing';
  end if;
  if has_table_privilege('authenticated', 'public.duplicate_checks', 'SELECT')
    or has_table_privilege('authenticated', 'public.duplicate_page_signatures', 'SELECT') then
    raise exception 'Students must not read peer duplicate evidence';
  end if;
end;
$$;
select 'Duplicate warning contract is present' as result;
