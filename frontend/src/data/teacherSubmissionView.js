export function mapTeacherSubmission(submission = {}) {
  const file = submission.files?.[0]
  const review = submission.teacher_review
  const published = submission.published_result
  const student = submission.student
  const isFinalized = submission.status === 'FINALIZED' || review?.is_finalized === true

  return {
    id: submission.id,
    studentId: submission.student_id ?? '',
    studentName: student?.full_name
      ?? student?.student_code
      ?? submission.student_id
      ?? 'Học sinh',
    studentCode: student?.student_code ?? '',
    attemptNumber: submission.attempt_number,
    fileName: file?.original_filename ?? 'Chưa có file',
    fileUrl: file?.signed_url ?? '',
    files: submission.files ?? [],
    submittedAt: submission.submitted_at,
    status: isFinalized || published ? 'approved' : 'submitted',
    finalStatus: published?.final_status ?? review?.final_status ?? '',
    feedback: published?.feedback ?? review?.feedback ?? '',
    coverageScore: published?.coverage_score ?? null,
    resultNote: published?.note ?? '',
    duplicateNote: submission.duplicate_note ?? '',
    aiJob: submission.ai_job ?? null,
    isUpdating: published?.is_updating === true,
    publishedResult: published ?? null,
    teacherReview: review,
  }
}

export function formatSubmissionAttempt(attemptNumber) {
  return Number.isInteger(attemptNumber) && attemptNumber > 0
    ? `Lần ${attemptNumber}`
    : 'Chưa xác định lần nộp'
}

export function selectTeacherSubmission(submissions, selectedId) {
  return submissions.find((submission) => submission.id === selectedId)
    ?? submissions[0]
    ?? null
}
