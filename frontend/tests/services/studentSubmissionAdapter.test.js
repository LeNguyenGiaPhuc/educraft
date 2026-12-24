import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isBackendAssignmentId,
  mapStudentSubmission,
  mapStudentSubmissions,
} from '../../src/services/studentSubmissionAdapter.js'

test('recognizes UUID assignment ids used by the backend', () => {
  assert.equal(isBackendAssignmentId('11111111-1111-4111-8111-111111111111'), true)
  assert.equal(isBackendAssignmentId('11111111-1111-7111-8111-111111111111'), true)
  assert.equal(isBackendAssignmentId('nam-xuong'), false)
})

test('maps a backend submission and finalized teacher result to the student view', () => {
  const result = mapStudentSubmission({
    id: 'submission-1',
    attempt_number: 2,
    status: 'FINALIZED',
    submitted_at: '2026-09-14T09:30:00Z',
    files: [{ original_filename: 'note.png', size_bytes: 1200 }],
    teacher_result: {
      final_status: 'COMPLETED',
      feedback: 'Đạt yêu cầu.',
      is_finalized: true,
    },
  })

  assert.deepEqual(result, {
    id: 'submission-1',
    attemptNumber: 2,
    fileName: 'note.png',
    files: [{ pageOrder: 1, fileName: 'note.png', url: null }],
    pageCount: 1,
    fileSizeBytes: 1200,
    submittedAt: '2026-09-14T09:30:00Z',
    status: 'approved',
    result: {
      finalStatus: 'completed',
      feedback: 'Đạt yêu cầu.',
    },
  })
})

test('maps an empty backend history to an empty array', () => {
  assert.deepEqual(mapStudentSubmissions([]), [])
  assert.deepEqual(mapStudentSubmissions(undefined), [])
})

test('uses a safe filename when a submission has no file record', () => {
  assert.equal(
    mapStudentSubmission({ id: 'submission-2', status: 'SUBMITTED' }).fileName,
    'Bài nộp',
  )
})

test('published AI result is visible without a teacher review', () => {
  const result = mapStudentSubmission({
    id: 'submission-3', status: 'SUBMITTED',
    published_result: {
      source: 'AI', coverage_score: 72, final_status: 'COMPLETED',
      feedback: 'Đã đối chiếu.', note: 'Nên xem lại một trang.', is_updating: true,
    },
  })
  assert.deepEqual(result.result, {
    finalStatus: 'completed', feedback: 'Đã đối chiếu.',
    coverageScore: 72, source: 'AI', note: 'Nên xem lại một trang.', isUpdating: true,
  })
})

test('all submission pages remain available in their selected order', () => {
  const result = mapStudentSubmission({ files: [
    { original_filename: 'page-2.jpg', page_order: 2, signed_url: 'https://test/2' },
    { original_filename: 'page-1.jpg', page_order: 1, signed_url: 'https://test/1' },
  ] })
  assert.equal(result.pageCount, 2)
  assert.equal(result.fileName, 'page-1.jpg')
  assert.deepEqual(result.files.map(file => file.url), ['https://test/1', 'https://test/2'])
})
