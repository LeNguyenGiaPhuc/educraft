import test from 'node:test'
import assert from 'node:assert/strict'

import { getFinalReviewStatusLabel, validateSubmissionForm } from '../../src/data/submissionValidation.js'

test('final review status labels are consistently presented in Vietnamese', () => {
  assert.equal(getFinalReviewStatusLabel('completed'), 'Hoàn thành')
  assert.equal(getFinalReviewStatusLabel('needs_completion'), 'Cần bổ sung')
  assert.equal(getFinalReviewStatusLabel('requires_teacher_review'), 'Cần giáo viên xem lại')
  assert.equal(getFinalReviewStatusLabel('unknown'), 'Cần giáo viên xem lại')
})

test('multi-image validation rejects an oversized page anywhere in the selection', () => {
  const errors = validateSubmissionForm({ files: [
    { name: 'one.png', size: 10 },
    { name: 'two.png', size: 5 * 1024 * 1024 + 1 },
  ] })
  assert.match(errors.file, /5 MB/)
})
