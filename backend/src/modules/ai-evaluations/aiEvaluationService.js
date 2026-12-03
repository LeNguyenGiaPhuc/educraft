import { AppError } from '../../common/errors.js'
import {
  CHECKER_PROMPT_VERSION,
  parseCheckerResult,
  parseProviderResult,
} from './aiEvaluationSchema.js'
import {
  applyCoveragePolicy,
  deriveSuggestedStatus,
  validateCoverageThreshold,
} from './coveragePolicy.js'

const AI_EVALUATION_COLUMNS = [
  'id',
  'submission_id',
  'coverage_score',
  'confidence',
  'suggested_status',
  'missing_content',
  'feedback_draft',
  'provider',
  'prompt_version',
  'latency_ms',
  'reference_transcription',
  'student_transcription',
  'uncertain_content',
  'model_name',
  'model_version',
  'checker_status',
  'checker_summary',
  'checker_findings',
  'checker_prompt_version',
  'created_at',
].join(',')

const EVALUATABLE_STATUSES = new Set(['SUBMITTED', 'PROCESSING', 'REQUIRES_REVIEW'])

function requireTeacherContext(auth) {
  if (
    auth?.profile?.role !== 'TEACHER'
    || typeof auth.profile.id !== 'string'
    || !auth.profile.id
    || !auth.supabase
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem đánh giá AI.')
  }

  return { supabase: auth.supabase }
}

function safeDatabaseError(code, message) {
  return new AppError(500, code, message)
}

export function createAssignmentEvaluationInvalidator({ adminClient } = {}) {
  return async function invalidateAssignmentEvaluations(assignmentId) {
    if (!adminClient?.from) {
      throw safeDatabaseError(
        'AI_INVALIDATION_NOT_CONFIGURED',
        'Không thể đồng bộ lại đề xuất AI sau khi thay đổi bài mẫu.',
      )
    }

    let submissionResult
    try {
      submissionResult = await adminClient
        .from('submissions')
        .select('id')
        .eq('assignment_id', assignmentId)
    } catch {
      throw safeDatabaseError('AI_INVALIDATION_FAILED', 'Không thể vô hiệu hóa đề xuất AI cũ.')
    }
    if (submissionResult.error) {
      throw safeDatabaseError('AI_INVALIDATION_FAILED', 'Không thể vô hiệu hóa đề xuất AI cũ.')
    }

    const submissionIds = (submissionResult.data ?? []).map((row) => row.id)
    if (submissionIds.length === 0) return { invalidated: 0 }

    let evaluationResult
    let statusResult
    try {
      evaluationResult = await adminClient
        .from('ai_evaluations')
        .delete()
        .in('submission_id', submissionIds)
      if (evaluationResult.error) {
        throw evaluationResult.error
      }

      statusResult = await adminClient
        .from('submissions')
        .update({ status: 'SUBMITTED' })
        .in('id', submissionIds)
        .eq('status', 'REQUIRES_REVIEW')
    } catch {
      throw safeDatabaseError('AI_INVALIDATION_FAILED', 'Không thể vô hiệu hóa đề xuất AI cũ.')
    }
    if (statusResult.error) {
      throw safeDatabaseError('AI_INVALIDATION_FAILED', 'Không thể vô hiệu hóa đề xuất AI cũ.')
    }

    return { invalidated: submissionIds.length }
  }
}

function projectEvaluation(evaluation, coverageThreshold) {
  return {
    id: evaluation.id,
    submission_id: evaluation.submission_id,
    coverage_score: evaluation.coverage_score,
    confidence: evaluation.confidence,
    suggested_status: deriveSuggestedStatus({
      coverageScore: evaluation.coverage_score,
      coverageThreshold,
    }),
    missing_content: evaluation.missing_content ?? [],
    feedback_draft: evaluation.feedback_draft,
    provider: evaluation.provider ?? null,
    prompt_version: evaluation.prompt_version ?? null,
    latency_ms: evaluation.latency_ms ?? null,
    reference_transcription: evaluation.reference_transcription ?? null,
    student_transcription: evaluation.student_transcription ?? null,
    uncertain_content: evaluation.uncertain_content ?? [],
    model_name: evaluation.model_name,
    model_version: evaluation.model_version,
    checker_status: evaluation.checker_status ?? null,
    checker_summary: evaluation.checker_summary ?? null,
    checker_findings: evaluation.checker_findings ?? [],
    checker_prompt_version: evaluation.checker_prompt_version ?? null,
    created_at: evaluation.created_at,
  }
}

export function createAiEvaluationService({
  adminClient,
  assignmentService,
  submissionService,
  inputService,
  provider,
  usageRecorder = { async record() {} },
  logger = console,
}) {
  async function authorizeTeacher(auth, submissionId) {
    requireTeacherContext(auth)
    return submissionService.getSubmission(auth, submissionId)
  }

  async function readEvaluation(supabase, submissionId) {
    let result
    try {
      result = await supabase
        .from('ai_evaluations')
        .select(AI_EVALUATION_COLUMNS)
        .eq('submission_id', submissionId)
        .maybeSingle()
    } catch {
      throw safeDatabaseError(
        'AI_EVALUATION_READ_FAILED',
        'Không thể đọc đề xuất đánh giá.',
      )
    }

    if (result.error) {
      throw safeDatabaseError(
        'AI_EVALUATION_READ_FAILED',
        'Không thể đọc đề xuất đánh giá.',
      )
    }

    return result.data
  }

  async function readCoverageThreshold(auth, submission) {
    const assignment = await assignmentService.getAssignment(auth, submission.assignment_id)
    return validateCoverageThreshold(assignment?.coverage_threshold)
  }

  async function updateSubmissionStatus(submissionId, currentStatus, nextStatus) {
    let result
    try {
      result = await adminClient
        .from('submissions')
        .update({ status: nextStatus })
        .eq('id', submissionId)
        .eq('status', currentStatus)
        .neq('status', 'FINALIZED')
        .select('id,status')
        .maybeSingle()
    } catch {
      throw safeDatabaseError(
        'AI_STATUS_UPDATE_FAILED',
        'Không thể cập nhật trạng thái đánh giá.',
      )
    }

    if (result.error) {
      throw safeDatabaseError(
        'AI_STATUS_UPDATE_FAILED',
        'Không thể cập nhật trạng thái đánh giá.',
      )
    }
    if (!result.data) {
      throw new AppError(
        409,
        'SUBMISSION_STATE_CHANGED',
        'Trạng thái lượt nộp bài đã thay đổi. Vui lòng tải lại.',
      )
    }

    return result.data
  }

  async function persistEvaluation(
    submissionId,
    providerResult,
    checkerResult,
    coverageThreshold,
  ) {
    const normalized = applyCoveragePolicy(
      parseProviderResult(providerResult),
      coverageThreshold,
    )
    const value = {
      submission_id: submissionId,
      ...normalized,
      checker_status: checkerResult?.status ?? null,
      checker_summary: checkerResult?.summary ?? null,
      checker_findings: checkerResult?.findings ?? [],
      checker_prompt_version: checkerResult ? CHECKER_PROMPT_VERSION : null,
    }

    let result
    try {
      result = await adminClient
        .from('ai_evaluations')
        .upsert(value, { onConflict: 'submission_id' })
        .select(AI_EVALUATION_COLUMNS)
        .single()
    } catch {
      throw safeDatabaseError(
        'AI_EVALUATION_SAVE_FAILED',
        'Không thể lưu đề xuất đánh giá.',
      )
    }

    if (result.error || !result.data) {
      throw safeDatabaseError(
        'AI_EVALUATION_SAVE_FAILED',
        'Không thể lưu đề xuất đánh giá.',
      )
    }

    return projectEvaluation(result.data, coverageThreshold)
  }

  async function recordUsage(submissionId, evaluationId, interactions) {
    try {
      await usageRecorder.record({ submissionId, evaluationId, interactions })
    } catch (error) {
      logger.error({
        event: 'ai_usage_log_failed',
        submissionId,
        errorCode: error?.code ?? 'AI_USAGE_LOG_FAILED',
      })
    }
  }

  async function emitProgress(onProgress, submissionId, stage) {
    if (typeof onProgress !== 'function') return

    try {
      await onProgress({ stage, submissionId })
    } catch (error) {
      logger.error({
        event: 'ai_progress_callback_failed',
        submissionId,
        stage,
        errorCode: error?.code ?? 'AI_PROGRESS_CALLBACK_FAILED',
      })
    }
  }

  async function recoverSubmittedStatus(submissionId) {
    try {
      await updateSubmissionStatus(submissionId, 'PROCESSING', 'SUBMITTED')
    } catch (error) {
      logger.error({
        event: 'ai_evaluation_status_recovery_failed',
        submissionId,
        errorCode: error?.code ?? 'UNKNOWN_RECOVERY_ERROR',
      })
      throw new AppError(
        500,
        'AI_EVALUATION_ROLLBACK_FAILED',
        'Không thể khôi phục trạng thái sau khi đánh giá thất bại.',
      )
    }
  }

  return {
    async runEvaluation(auth, submissionId, { onProgress, onAuthorized } = {}) {
      const { supabase } = requireTeacherContext(auth)
      const submission = await authorizeTeacher(auth, submissionId)
      await assignmentService.assertAssignmentWritable(auth, submission.assignment_id)
      // Let transports acquire their run lock only after ownership is verified.
      await onAuthorized?.()
      const reportProgress = (stage) => emitProgress(onProgress, submissionId, stage)

      if (submission.status === 'FINALIZED') {
        throw new AppError(
          409,
          'SUBMISSION_FINALIZED',
          'Lượt nộp bài đã được giáo viên chốt kết quả.',
        )
      }
      if (!EVALUATABLE_STATUSES.has(submission.status)) {
        throw new AppError(
          409,
          'AI_EVALUATION_STATE_INVALID',
          'Trạng thái lượt nộp bài không cho phép đánh giá.',
        )
      }

      const coverageThreshold = await readCoverageThreshold(auth, submission)

      const existingEvaluation = await readEvaluation(supabase, submissionId)
      if (existingEvaluation) {
        if (submission.status !== 'REQUIRES_REVIEW') {
          await updateSubmissionStatus(
            submissionId,
            submission.status,
            'REQUIRES_REVIEW',
          )
        }

        return {
          submission_id: submissionId,
          submission_status: 'REQUIRES_REVIEW',
          evaluation: projectEvaluation(existingEvaluation, coverageThreshold),
        }
      }

      if (submission.status === 'REQUIRES_REVIEW') {
        throw new AppError(
          409,
          'AI_EVALUATION_MISSING',
          'Lượt nộp bài đang chờ duyệt nhưng chưa có đề xuất đánh giá.',
        )
      }

      const input = await inputService.loadEvaluationInput(auth, submission)
      await reportProgress('input_ready')
      let transitionedToProcessing = false

      if (submission.status === 'SUBMITTED') {
        await updateSubmissionStatus(submissionId, 'SUBMITTED', 'PROCESSING')
        transitionedToProcessing = true
      }

      let evaluation
      let evaluationId = null
      const interactions = []
      const onInteraction = (interaction) => interactions.push(interaction)
      let providerResult
      try {
        providerResult = parseProviderResult(
          await provider.evaluate(input, { onInteraction, onProgress: reportProgress }),
        )
      } catch (error) {
        await recordUsage(submissionId, evaluationId, interactions)
        if (transitionedToProcessing) {
          await recoverSubmittedStatus(submissionId)
        }
        throw error
      }

      let checkerResult = null
      if (typeof provider.check === 'function') {
        try {
          checkerResult = parseCheckerResult(
            await provider.check(providerResult, { onInteraction }),
          )
          await reportProgress('checked')
        } catch (error) {
          logger.error({
            event: 'ai_checker_failed',
            submissionId,
            errorCode: error?.code ?? 'AI_CHECKER_FAILED',
          })
        }
      }

      try {
        evaluation = await persistEvaluation(
          submissionId,
          providerResult,
          checkerResult,
          coverageThreshold,
        )
        evaluationId = evaluation.id
      } catch (error) {
        await recordUsage(submissionId, evaluationId, interactions)
        if (transitionedToProcessing) {
          await recoverSubmittedStatus(submissionId)
        }
        throw error
      }

      try {
        await updateSubmissionStatus(submissionId, 'PROCESSING', 'REQUIRES_REVIEW')
        await reportProgress('persisted')
      } finally {
        await recordUsage(submissionId, evaluationId, interactions)
      }

      return {
        submission_id: submissionId,
        submission_status: 'REQUIRES_REVIEW',
        evaluation,
      }
    },

    async getEvaluation(auth, submissionId) {
      const { supabase } = requireTeacherContext(auth)
      const submission = await authorizeTeacher(auth, submissionId)
      const coverageThreshold = await readCoverageThreshold(auth, submission)
      const evaluation = await readEvaluation(supabase, submissionId)

      if (!evaluation) {
        throw new AppError(
          404,
          'AI_EVALUATION_NOT_FOUND',
          'Chưa có đề xuất đánh giá cho lượt nộp bài này.',
        )
      }

      return projectEvaluation(evaluation, coverageThreshold)
    },
  }
}
