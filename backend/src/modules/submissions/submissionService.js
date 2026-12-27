import { evaluationNote } from '../ai-evaluations/evaluationNote.js'
import { AppError } from '../../common/errors.js'
import { normalizeFilenameEncoding } from '../storage/filenameEncoding.js'
import { STUDENT_SUBMISSIONS_BUCKET } from '../storage/storageService.js'

const SUBMISSION_FILE_COLUMNS = [
  'id',
  'submission_id',
  'storage_path',
  'original_filename',
  'mime_type',
  'size_bytes',
  'page_order',
  'created_at',
].join(',')

const SUBMISSION_COLUMNS = [
  'id',
  'assignment_id',
  'student_id',
  'attempt_number',
  'status',
  'submitted_at',
  'created_at',
  'updated_at',
].join(',')

const TEACHER_REVIEW_COLUMNS = [
  'id',
  'final_status',
  'final_score',
  'feedback',
  'is_finalized',
  'finalized_at',
  'updated_at',
].join(',')

const RESULT_COLUMNS = 'source,reference_revision,coverage_score,final_status,feedback,note,published_at,version'

const STUDENT_SUBMISSION_SELECT = [
  SUBMISSION_COLUMNS,
  `submission_files!submission_files_submission_id_fkey(${SUBMISSION_FILE_COLUMNS})`,
  `teacher_reviews(${TEACHER_REVIEW_COLUMNS})`,
  `submission_results(${RESULT_COLUMNS})`,
].join(',')

const TEACHER_SUBMISSION_SELECT = [
  SUBMISSION_COLUMNS,
  'student:profiles!submissions_student_id_fkey(id,full_name,student_code)',
  `submission_files!submission_files_submission_id_fkey(${SUBMISSION_FILE_COLUMNS})`,
  `teacher_reviews(${TEACHER_REVIEW_COLUMNS})`,
  `submission_results(${RESULT_COLUMNS})`,
].join(',')

const rpcErrors = Object.freeze({
  AUTH_REQUIRED: [401, 'AUTH_REQUIRED', 'Bạn cần đăng nhập.'],
  SUBMISSION_ROLE_FORBIDDEN: [403, 'FORBIDDEN', 'Bạn không có quyền nộp bài.'],
  ASSIGNMENT_NOT_FOUND: [404, 'ASSIGNMENT_NOT_FOUND', 'Không tìm thấy bài kiểm tra.'],
  STUDENT_NOT_ENROLLED: [403, 'CLASS_MEMBERSHIP_REQUIRED', 'Bạn không thuộc lớp của bài kiểm tra này.'],
  ASSIGNMENT_DRAFT: [409, 'ASSIGNMENT_DRAFT', 'Bài kiểm tra chưa được mở.'],
  ASSIGNMENT_CLOSED: [409, 'ASSIGNMENT_CLOSED', 'Bài kiểm tra đã đóng.'],
  ASSIGNMENT_EXPIRED: [409, 'ASSIGNMENT_EXPIRED', 'Đã hết hạn nộp bài.'],
  CLASS_ARCHIVED: [409, 'CLASS_ARCHIVED', 'Lớp đã kết thúc, không nhận bài nộp mới.'],
})

const finalizationRpcErrors = Object.freeze({
  AUTH_REQUIRED: [401, 'AUTH_REQUIRED', 'Bạn cần đăng nhập.'],
  REVIEW_ROLE_FORBIDDEN: [403, 'FORBIDDEN', 'Bạn không có quyền chốt kết quả.'],
  SUBMISSION_NOT_FOUND: [404, 'SUBMISSION_NOT_FOUND', 'Không tìm thấy lượt nộp bài.'],
  CLASS_FORBIDDEN: [403, 'CLASS_FORBIDDEN', 'Bạn không được phân công cho lớp học này.'],
  CLASS_ARCHIVED: [409, 'CLASS_ARCHIVED', 'Không thể chốt kết quả trong lớp đã lưu trữ.'],
  INVALID_FINAL_STATUS: [400, 'INVALID_FINAL_STATUS', 'Trạng thái kết quả không hợp lệ.'],
  INVALID_FINAL_SCORE: [400, 'INVALID_FINAL_SCORE', 'Điểm cuối phải từ 0 đến 100.'],
  FEEDBACK_REQUIRED: [400, 'FEEDBACK_REQUIRED', 'Nhận xét cuối không được để trống.'],
  SUBMISSION_ALREADY_FINALIZED: [409, 'SUBMISSION_ALREADY_FINALIZED', 'Lượt nộp bài đã được chốt kết quả.'],
  REVIEW_ALREADY_FINALIZED: [409, 'SUBMISSION_ALREADY_FINALIZED', 'Lượt nộp bài đã được chốt kết quả.'],
})

const manualResultRpcErrors = Object.freeze({
  FORBIDDEN: [403, 'FORBIDDEN', 'Bạn không được phân công cho bài nộp này.'],
  CLASS_ARCHIVED: [409, 'CLASS_ARCHIVED', 'Không thể sửa kết quả trong lớp đã lưu trữ.'],
  AI_NOT_FAILED: [409, 'AI_NOT_FAILED', 'Chỉ có thể nhập kết quả khi AI đã thất bại.'],
  RESULT_ALREADY_EXISTS: [409, 'RESULT_ALREADY_EXISTS', 'Bài nộp đã có kết quả. Tải lại trước khi tiếp tục.'],
  INVALID_MANUAL_RESULT: [400, 'INVALID_MANUAL_RESULT', 'Thông tin kết quả chưa hợp lệ.'],
})

function requireStudentContext(auth) {
  if (
    auth?.profile?.role !== 'STUDENT'
    || typeof auth.profile.id !== 'string'
    || !auth.profile.id
    || !auth.supabase
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền nộp bài.')
  }

  return {
    studentId: auth.profile.id,
    supabase: auth.supabase,
  }
}

function requireTeacherContext(auth) {
  if (
    auth?.profile?.role !== 'TEACHER'
    || typeof auth.profile.id !== 'string'
    || !auth.profile.id
    || !auth.supabase
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem lượt nộp bài.')
  }

  return { supabase: auth.supabase }
}

function throwDatabaseError(result) {
  if (result.error) throw result.error
}

function relatedRecord(value) {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

async function projectFiles(files, createSignedUrl) {
  if (!Array.isArray(files)) return []

  return Promise.all([...files].sort((a, b) => a.page_order - b.page_order).map(async (file) => ({
    id: file.id,
    storage_path: file.storage_path,
    signed_url: createSignedUrl ? await createSignedUrl(file.storage_path) : null,
    original_filename: normalizeFilenameEncoding(file.original_filename),
    mime_type: file.mime_type,
    size_bytes: file.size_bytes,
    page_order: file.page_order,
    created_at: file.created_at,
  })))
}

async function projectSubmissionBase(submission, createSignedUrl, referenceRevision) {
  const result = relatedRecord(submission.submission_results)
  return {
    id: submission.id,
    assignment_id: submission.assignment_id,
    attempt_number: submission.attempt_number,
    status: submission.status,
    submitted_at: submission.submitted_at,
    files: await projectFiles(submission.submission_files, createSignedUrl),
    published_result: result ? {
      source: result.source,
      reference_revision: result.reference_revision,
      coverage_score: result.coverage_score,
      final_status: result.final_status,
      feedback: result.feedback,
      note: result.source === 'AI' ? evaluationNote(result.note, submission.submission_files?.length) : result.note,
      published_at: result.published_at,
      version: result.version,
      is_updating: Number.isInteger(referenceRevision) && result.reference_revision < referenceRevision,
    } : null,
  }
}

async function projectStudentSubmission(submission, createSignedUrl, referenceRevision) {
  const projected = await projectSubmissionBase(submission, createSignedUrl, referenceRevision)
  // Internal AI diagnostics belong in the teacher projection only.
  if (projected.published_result?.source === 'AI') projected.published_result.note = null
  const review = relatedRecord(submission.teacher_reviews)

  if (review?.is_finalized === true) {
    projected.teacher_result = {
      final_status: review.final_status,
      final_score: review.final_score,
      feedback: review.feedback,
      is_finalized: true,
      finalized_at: review.finalized_at,
    }
  }

  return projected
}

async function projectTeacherSubmission(submission, createSignedUrl, referenceRevision) {
  const review = relatedRecord(submission.teacher_reviews)
  const student = relatedRecord(submission.student)
  const base = await projectSubmissionBase(submission, createSignedUrl, referenceRevision)

  return {
    ...base,
    student_id: submission.student_id,
    created_at: submission.created_at,
    updated_at: submission.updated_at,
    student: student ? {
      id: student.id,
      full_name: student.full_name,
      student_code: student.student_code,
    } : null,
    teacher_review: review ? {
      id: review.id,
      final_status: review.final_status,
      final_score: review.final_score,
      feedback: review.feedback,
      is_finalized: review.is_finalized,
      finalized_at: review.finalized_at,
      updated_at: review.updated_at,
    } : null,
  }
}

function mapRpcError(error) {
  const mapped = rpcErrors[error?.message]
  if (mapped) return new AppError(...mapped)

  return new AppError(500, 'SUBMISSION_CREATE_FAILED', 'Không thể tạo lượt nộp bài.')
}

function mapFinalizationRpcError(error) {
  if (error?.message === 'CLASS_ARCHIVED') {
    return new AppError(409, 'CLASS_ARCHIVED', 'Không thể chốt kết quả trong lớp đã lưu trữ.')
  }
  const mapped = finalizationRpcErrors[error?.message]
  if (mapped) return new AppError(...mapped)

  return new AppError(500, 'FINALIZATION_FAILED', 'Không thể chốt kết quả lượt nộp bài.')
}

function normalizeReview(data) {
  return Array.isArray(data) ? data[0] : data
}

function validateFinalizedReview(review, submissionId, teacherId, input) {
  if (
    !review?.id
    || review.submission_id !== submissionId
    || review.teacher_id !== teacherId
    || review.final_status !== input.final_status
    || review.feedback !== input.feedback
    || review.is_finalized !== true
    || !review.finalized_at
  ) {
    throw new AppError(
      500,
      'INVALID_FINALIZATION_RESULT',
      'Không thể xác nhận kết quả đã chốt.',
    )
  }

  const expectedScore = input.final_score ?? null
  if (review.final_score !== expectedScore) {
    throw new AppError(
      500,
      'INVALID_FINALIZATION_RESULT',
      'Không thể xác nhận kết quả đã chốt.',
    )
  }

  return review
}

function projectFinalization(review) {
  return {
    submission_id: review.submission_id,
    submission_status: 'FINALIZED',
    teacher_review: {
      id: review.id,
      final_status: review.final_status,
      final_score: review.final_score,
      feedback: review.feedback,
      is_finalized: true,
      finalized_at: review.finalized_at,
    },
  }
}

function toStorageUploadError(error) {
  if (error instanceof AppError) return error

  return new AppError(500, 'STORAGE_UPLOAD_FAILED', 'Không thể lưu file ảnh.')
}

function normalizeSubmission(data) {
  return Array.isArray(data) ? data[0] : data
}

function validateCreatedSubmission(submission, assignmentId, studentId) {
  if (
    !submission?.id
    || submission.assignment_id !== assignmentId
    || submission.student_id !== studentId
    || !Number.isInteger(submission.attempt_number)
    || submission.attempt_number < 1
  ) {
    throw new AppError(500, 'INVALID_SUBMISSION_RESULT', 'Không thể xác nhận lượt nộp bài.')
  }

  return submission
}

function fileMetadata(submissionId, uploaded) {
  return {
    submission_id: submissionId,
    storage_path: uploaded.path,
    original_filename: normalizeFilenameEncoding(uploaded.originalFilename),
    mime_type: uploaded.mimeType,
    size_bytes: uploaded.sizeBytes,
    page_order: 1,
  }
}

export function createSubmissionService({
  adminClient,
  assignmentService,
  storageService,
  logger = console,
}) {
  function createSubmissionFileSignedUrl(supabase) {
    return (path) => storageService.createSignedUrl({
      client: supabase,
      bucket: STUDENT_SUBMISSIONS_BUCKET,
      path,
    })
  }

  async function requireStudentAssignmentAccess(supabase, studentId, assignmentId) {
    const assignmentResult = await supabase
      .from('assignments')
      .select('id,class_id,reference_revision')
      .eq('id', assignmentId)
      .maybeSingle()

    throwDatabaseError(assignmentResult)

    if (!assignmentResult.data) {
      throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Không tìm thấy bài kiểm tra.')
    }

    const membershipResult = await supabase
      .from('class_members')
      .select('class_id,student_id')
      .eq('class_id', assignmentResult.data.class_id)
      .eq('student_id', studentId)
      .maybeSingle()

    throwDatabaseError(membershipResult)

    if (!membershipResult.data) {
      throw new AppError(
        403,
        'CLASS_MEMBERSHIP_REQUIRED',
        'Bạn không còn thuộc lớp của bài kiểm tra này.',
      )
    }
    return assignmentResult.data
  }

  async function readDuplicateIds(assignmentId) {
    if (!adminClient?.from) return new Set()
    const ids = new Set()
    for (let start = 0; ; start += 500) {
      const result = await adminClient.from('duplicate_checks')
        .select('first_submission_id,second_submission_id')
        .eq('assignment_id', assignmentId).eq('status', 'SUSPECTED')
        .range(start, start + 499)
      if (result.error) {
        if (result.error.code === '42P01' || result.error.code === 'PGRST205') return new Set()
        throw result.error
      }
      for (const row of result.data ?? []) {
        ids.add(row.first_submission_id)
        ids.add(row.second_submission_id)
      }
      if ((result.data ?? []).length < 500) break
    }
    return ids
  }

  async function readJobStates(assignmentId, revision, submissionIds) {
    const states = new Map()
    if (!adminClient?.from || !Number.isInteger(revision)) return states
    const targets = [assignmentId, ...submissionIds]
    for (let start = 0; start < targets.length; start += 100) {
      const result = await adminClient.from('ai_jobs')
        .select('kind,target_id,status,last_error_code')
        .eq('reference_revision', revision)
        .in('kind', ['PREPARE_REFERENCE', 'EVALUATE_SUBMISSION'])
        .in('target_id', targets.slice(start, start + 100))
      if (result.error) {
        if (result.error.code === '42P01' || result.error.code === 'PGRST205') return new Map()
        throw result.error
      }
      for (const job of result.data ?? []) states.set(job.target_id, job)
    }
    const referenceJob = states.get(assignmentId)
    for (const id of submissionIds) {
      if (referenceJob?.status === 'FAILED'
        && (!states.has(id) || states.get(id)?.status === 'WAITING_REFERENCE')) states.set(id, referenceJob)
    }
    return states
  }

  const publicJob = job => job ? { status: job.status, error_code: job.last_error_code } : null

  async function findSubmission(supabase, submissionId, select, studentId) {
    let query = supabase
      .from('submissions')
      .select(select)
      .eq('id', submissionId)

    if (studentId) query = query.eq('student_id', studentId)

    const result = await query.maybeSingle()
    throwDatabaseError(result)

    if (!result.data) {
      throw new AppError(404, 'SUBMISSION_NOT_FOUND', 'Không tìm thấy lượt nộp bài.')
    }

    if (studentId && result.data.student_id !== studentId) {
      throw new AppError(404, 'SUBMISSION_NOT_FOUND', 'Không tìm thấy lượt nộp bài.')
    }

    return result.data
  }

  async function deleteTemporarySubmission(submissionId) {
    const result = await adminClient
      .from('submissions')
      .delete()
      .eq('id', submissionId)

    if (result.error) throw result.error
  }

  function logCleanupFailure(event, submissionId, error, uploaded) {
    logger.error({
      event,
      submissionId,
      bucket: uploaded?.bucket,
      path: uploaded?.path,
      errorCode: error?.code ?? 'UNKNOWN_CLEANUP_ERROR',
    })
  }

  async function rollbackSubmission(submissionId, originalError) {
    try {
      await deleteTemporarySubmission(submissionId)
    } catch (cleanupError) {
      logCleanupFailure('submission_row_rollback_failed', submissionId, cleanupError)
      throw new AppError(
        500,
        'SUBMISSION_ROLLBACK_FAILED',
        'Không thể hoàn tác lượt nộp bài chưa hoàn chỉnh.',
      )
    }

    throw originalError
  }

  async function rollbackFileAndSubmission(submissionId, uploaded) {
    const cleanupResults = await Promise.allSettled([
      storageService.rollbackUploadedFile(uploaded),
      deleteTemporarySubmission(submissionId),
    ])
    const failures = cleanupResults.filter((result) => result.status === 'rejected')

    cleanupResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        logCleanupFailure(
          index === 0 ? 'submission_file_rollback_failed' : 'submission_row_rollback_failed',
          submissionId,
          result.reason,
          uploaded,
        )
      }
    })

    if (failures.length > 0) {
      throw new AppError(
        500,
        'SUBMISSION_ROLLBACK_FAILED',
        'Không thể hoàn tác đầy đủ lượt nộp bài chưa hoàn chỉnh.',
      )
    }
  }

  return {
    async correctResult(auth, submissionId, input) {
      const { supabase } = requireTeacherContext(auth)
      await this.getSubmission(auth, submissionId)
      const result = await supabase.rpc('correct_submission_result', {
        target_submission_id: submissionId,
        expected_version: input.expected_version,
        target_final_status: input.final_status,
        target_coverage_score: input.coverage_score,
        target_feedback: input.feedback,
        correction_reason: input.reason,
      })
      if (result.error?.message === 'RESULT_VERSION_CONFLICT') {
        throw new AppError(409, 'RESULT_VERSION_CONFLICT', 'Kết quả đã thay đổi. Tải lại trước khi sửa.')
      }
      if (result.error?.message === 'CLASS_ARCHIVED') {
        throw new AppError(409, 'CLASS_ARCHIVED', 'Không thể sửa kết quả trong lớp đã lưu trữ.')
      }
      if (result.error) throw result.error
      return result.data
    },

    async createManualResult(auth, submissionId, input) {
      const { supabase } = requireTeacherContext(auth)
      await this.getSubmission(auth, submissionId)
      const result = await supabase.rpc('create_manual_submission_result', {
        target_submission_id: submissionId,
        target_final_status: input.final_status,
        target_coverage_score: input.coverage_score,
        target_feedback: input.feedback,
      })
      const mapped = manualResultRpcErrors[result.error?.message]
      if (mapped) throw new AppError(...mapped)
      if (result.error) throw result.error
      return result.data
    },

    async finalizeSubmission(auth, submissionId, input) {
      const { supabase } = requireTeacherContext(auth)
      const teacherId = auth.profile.id
      let rpcResult

      try {
        rpcResult = await supabase.rpc('finalize_submission_review', {
          target_submission_id: submissionId,
          target_final_status: input.final_status,
          target_final_score: input.final_score ?? null,
          target_feedback: input.feedback,
        })
      } catch (rpcError) {
        throw mapFinalizationRpcError(rpcError)
      }

      if (rpcResult.error) throw mapFinalizationRpcError(rpcResult.error)

      const review = validateFinalizedReview(
        normalizeReview(rpcResult.data),
        submissionId,
        teacherId,
        input,
      )
      return projectFinalization(review)
    },

    async listOwnSubmissions(auth, assignmentId) {
      const { studentId, supabase } = requireStudentContext(auth)
      const assignment = await requireStudentAssignmentAccess(supabase, studentId, assignmentId)

      const result = await supabase
        .from('submissions')
        .select(STUDENT_SUBMISSION_SELECT)
        .eq('assignment_id', assignmentId)
        .eq('student_id', studentId)
        .order('attempt_number', { ascending: true })
        .order('submitted_at', { ascending: true })
        .order('id', { ascending: true })

      throwDatabaseError(result)
      const submissions = (result.data ?? [])
        .filter((submission) => (
          submission.assignment_id === assignmentId
          && submission.student_id === studentId
        ))

      const jobs = await readJobStates(assignmentId, assignment.reference_revision, submissions.map(row => row.id))
      const projected = await Promise.all(
        submissions.map((submission) => (
          projectStudentSubmission(submission, null, assignment.reference_revision)
        )),
      )
      return projected.map(row => ({ ...row, ai_job: publicJob(jobs.get(row.id)) }))
    },

    async listAssignmentSubmissions(auth, assignmentId) {
      const { supabase } = requireTeacherContext(auth)
      const assignment = await assignmentService.getAssignment(auth, assignmentId)

      const result = await supabase
        .from('submissions')
        .select(TEACHER_SUBMISSION_SELECT)
        .eq('assignment_id', assignmentId)
        .order('submitted_at', { ascending: true })
        .order('student_id', { ascending: true })
        .order('attempt_number', { ascending: true })
        .order('id', { ascending: true })

      throwDatabaseError(result)
      const submissions = (result.data ?? [])
        .filter((submission) => submission.assignment_id === assignmentId)

      const duplicateIds = await readDuplicateIds(assignmentId)
      const jobs = await readJobStates(assignmentId, assignment.reference_revision, submissions.map(row => row.id))
      const projected = await Promise.all(
        submissions.map((submission) => (
          projectTeacherSubmission(submission, null, assignment.reference_revision)
        )),
      )
      return projected.map(row => ({
        ...row,
        duplicate_note: duplicateIds.has(row.id) ? 'Nghi trùng — giáo viên kiểm tra' : null,
        ai_job: publicJob(jobs.get(row.id)),
      }))
    },

    async getSubmission(auth, submissionId) {
      if (auth?.profile?.role === 'STUDENT') {
        const { studentId, supabase } = requireStudentContext(auth)
        const submission = await findSubmission(
          supabase,
          submissionId,
          STUDENT_SUBMISSION_SELECT,
          studentId,
        )
        const assignment = await requireStudentAssignmentAccess(
          supabase,
          studentId,
          submission.assignment_id,
        )
        const projected = await projectStudentSubmission(
          submission,
          createSubmissionFileSignedUrl(supabase),
          assignment.reference_revision,
        )
        const jobs = await readJobStates(submission.assignment_id, assignment.reference_revision, [submissionId])
        return { ...projected, ai_job: publicJob(jobs.get(submissionId)) }
      }

      if (auth?.profile?.role === 'TEACHER') {
        const { supabase } = requireTeacherContext(auth)
        const submission = await findSubmission(
          supabase,
          submissionId,
          TEACHER_SUBMISSION_SELECT,
        )
        const assignment = await assignmentService.getAssignment(auth, submission.assignment_id)
        const projected = await projectTeacherSubmission(
          submission,
          createSubmissionFileSignedUrl(supabase),
          assignment.reference_revision,
        )
        const jobs = await readJobStates(submission.assignment_id, assignment.reference_revision, [submissionId])
        return { ...projected, ai_job: publicJob(jobs.get(submissionId)) }
      }

      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem lượt nộp bài.')
    },

    async createSubmission(auth, assignmentId, file) {
      const { studentId, supabase } = requireStudentContext(auth)
      let rpcResult
      try {
        rpcResult = await supabase.rpc('create_submission_attempt', {
          target_assignment_id: assignmentId,
        })
      } catch (rpcError) {
        throw mapRpcError(rpcError)
      }

      if (rpcResult.error) throw mapRpcError(rpcResult.error)

      const submission = validateCreatedSubmission(
        normalizeSubmission(rpcResult.data),
        assignmentId,
        studentId,
      )

      let uploaded
      try {
        uploaded = await storageService.uploadSubmissionFile({
          client: supabase,
          submissionId: submission.id,
          file,
        })
      } catch (uploadError) {
        await rollbackSubmission(submission.id, toStorageUploadError(uploadError))
      }

      let metadataResult
      try {
        metadataResult = await supabase
          .from('submission_files')
          .insert(fileMetadata(submission.id, uploaded))
          .select(SUBMISSION_FILE_COLUMNS)
          .single()
      } catch {
        await rollbackFileAndSubmission(submission.id, uploaded)
        throw new AppError(
          500,
          'SUBMISSION_FILE_METADATA_FAILED',
          'Không thể lưu thông tin file bài nộp.',
        )
      }

      if (metadataResult.error) {
        await rollbackFileAndSubmission(submission.id, uploaded)
        throw new AppError(
          500,
          'SUBMISSION_FILE_METADATA_FAILED',
          'Không thể lưu thông tin file bài nộp.',
        )
      }

      return {
        ...submission,
        file: metadataResult.data,
      }
    },
  }
}
