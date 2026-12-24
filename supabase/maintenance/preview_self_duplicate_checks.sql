select check_row.first_submission_id, check_row.second_submission_id,
       first_attempt.student_id, check_row.status, check_row.checked_at
from public.duplicate_checks as check_row
join public.submissions as first_attempt on first_attempt.id = check_row.first_submission_id
join public.submissions as second_attempt on second_attempt.id = check_row.second_submission_id
where first_attempt.student_id = second_attempt.student_id;
