-- Run preview_self_duplicate_checks.sql first and review its rows.
-- This script removes only same-student duplicate checks, never submissions
-- or files. Cross-student comparisons are untouched.
begin;
delete from public.duplicate_checks as check_row
using public.submissions as first_attempt, public.submissions as second_attempt
where first_attempt.id = check_row.first_submission_id
  and second_attempt.id = check_row.second_submission_id
  and first_attempt.student_id = second_attempt.student_id;
commit;
