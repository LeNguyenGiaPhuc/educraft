const STATUS_MAP = Object.freeze({
  SUBMITTED: 'submitted',
  PROCESSING: 'processing',
  REQUIRES_REVIEW: 'awaiting_review',
  FINALIZED: 'approved',
})

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isBackendAssignmentId(value) {
  return UUID_PATTERN.test(String(value ?? '').trim())
}

function normalizeFinalStatus(value) {
  return String(value ?? '').trim().toLowerCase()
}

function getSubmissionFile(submission) {
  return submission.files?.[0] ?? submission.file ?? null
}

export function mapStudentSubmission(submission = {}) {
  const files = Array.isArray(submission.files)
    ? [...submission.files].sort((a, b) => a.page_order - b.page_order)
    : [getSubmissionFile(submission)].filter(Boolean)
  const file = files[0]
  const teacherResult = submission.teacher_result
  const published = submission.published_result

  return {
    id: submission.id,
    attemptNumber: submission.attempt_number ?? 1,
    fileName: file?.original_filename ?? 'Bài nộp',
    files: files.map((page, index) => ({
      pageOrder: page.page_order ?? index + 1,
      fileName: page.original_filename ?? `Trang ${index + 1}`,
      url: page.signed_url ?? null,
    })),
    pageCount: files.length,
    fileSizeBytes: file?.size_bytes ?? 0,
    submittedAt: submission.submitted_at ?? submission.created_at ?? null,
    status: STATUS_MAP[submission.status] ?? 'submitted',
    ...(submission.ai_job ? { aiJob: submission.ai_job } : {}),
    result: published ? {
      finalStatus: normalizeFinalStatus(published.final_status),
      feedback: published.feedback ?? '',
      coverageScore: published.coverage_score,
      source: published.source,
      note: published.note ?? '',
      isUpdating: published.is_updating === true,
    } : teacherResult
      ? {
          finalStatus: normalizeFinalStatus(teacherResult.final_status),
          feedback: teacherResult.feedback ?? '',
        }
      : null,
  }
}

export function mapStudentSubmissions(submissions = []) {
  return Array.isArray(submissions) ? submissions.map(mapStudentSubmission) : []
}
