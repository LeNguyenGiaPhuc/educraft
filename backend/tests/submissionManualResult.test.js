import assert from 'node:assert/strict'
import test from 'node:test'

import { createSubmissionService } from '../src/modules/submissions/submissionService.js'

const teacherId = '22222222-2222-4222-8222-222222222222'
const submissionId = '11111111-1111-4111-8111-111111111111'
const assignmentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function createSupabase(rpcResult) {
  const calls = []
  const submission = {
    id: submissionId,
    assignment_id: assignmentId,
    student_id: '33333333-3333-4333-8333-333333333333',
    attempt_number: 1,
    status: 'SUBMITTED',
    submitted_at: '2026-12-03T12:00:00Z',
    submission_files: [],
    teacher_reviews: [],
    submission_results: [],
    student: { id: '33333333-3333-4333-8333-333333333333', full_name: 'Học sinh', student_code: 'S01' },
  }
  return {
    calls,
    from(table) {
      assert.equal(table, 'submissions')
      const builder = {
        select() { return builder },
        eq() { return builder },
        async maybeSingle() { return { data: submission, error: null } },
      }
      return builder
    },
    async rpc(name, input) {
      calls.push({ name, input })
      return rpcResult
    },
  }
}

function makeService() {
  return createSubmissionService({
    adminClient: {},
    assignmentService: { async getAssignment() { return { id: assignmentId, reference_revision: 2 } } },
    storageService: { async createSignedUrl() { return 'https://signed.example.test/file' } },
    logger: { error() {} },
  })
}

function teacherAuth(supabase, role = 'TEACHER') {
  return { profile: { id: teacherId, role }, supabase }
}

test('teacher publishes a manual result through the narrow RPC input', async () => {
  const result = { source: 'TEACHER', version: 1 }
  const supabase = createSupabase({ data: result, error: null })
  const input = {
    final_status: 'NEEDS_COMPLETION',
    coverage_score: 42,
    feedback: 'Cần bổ sung kết luận.',
  }

  assert.equal(await makeService().createManualResult(teacherAuth(supabase), submissionId, input), result)
  assert.deepEqual(supabase.calls, [{
    name: 'create_manual_submission_result',
    input: {
      target_submission_id: submissionId,
      target_final_status: 'NEEDS_COMPLETION',
      target_coverage_score: 42,
      target_feedback: 'Cần bổ sung kết luận.',
    },
  }])
})

test('teacher edits an existing result through the versioned RPC', async () => {
  const result = { source: 'TEACHER', version: 2 }
  const supabase = createSupabase({ data: result, error: null })

  assert.equal(await makeService().correctResult(teacherAuth(supabase), submissionId, {
    final_status: 'COMPLETED',
    coverage_score: 91,
    feedback: 'Đã bổ sung kết luận.',
    reason: 'Đã xem lại ảnh bài nộp.',
    expected_version: 1,
  }), result)
  assert.deepEqual(supabase.calls, [{
    name: 'correct_submission_result',
    input: {
      target_submission_id: submissionId,
      expected_version: 1,
      target_final_status: 'COMPLETED',
      target_coverage_score: 91,
      target_feedback: 'Đã bổ sung kết luận.',
      correction_reason: 'Đã xem lại ảnh bài nộp.',
    },
  }])
})

test('manual result RPC failures map to safe business errors', async (context) => {
  const cases = [
    ['FORBIDDEN', 403, 'FORBIDDEN'],
    ['CLASS_ARCHIVED', 409, 'CLASS_ARCHIVED'],
    ['AI_NOT_FAILED', 409, 'AI_NOT_FAILED'],
    ['RESULT_ALREADY_EXISTS', 409, 'RESULT_ALREADY_EXISTS'],
    ['INVALID_MANUAL_RESULT', 400, 'INVALID_MANUAL_RESULT'],
  ]

  for (const [message, status, code] of cases) {
    await context.test(message, async () => {
      const supabase = createSupabase({ data: null, error: { code: 'P0001', message } })
      await assert.rejects(
        makeService().createManualResult(teacherAuth(supabase), submissionId, {
          final_status: 'COMPLETED', coverage_score: 88, feedback: 'Đạt yêu cầu.',
        }),
        error => error.status === status && error.code === code,
      )
    })
  }
})

test('a Student cannot call the manual result RPC', async () => {
  const supabase = createSupabase({ data: null, error: null })
  await assert.rejects(
    makeService().createManualResult(teacherAuth(supabase, 'STUDENT'), submissionId, {
      final_status: 'COMPLETED', coverage_score: 88, feedback: 'Đạt yêu cầu.',
    }),
    error => error.status === 403 && error.code === 'FORBIDDEN',
  )
  assert.equal(supabase.calls.length, 0)
})
