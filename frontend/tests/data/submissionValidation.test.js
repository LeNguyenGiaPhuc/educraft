import test from 'node:test'
import assert from 'node:assert/strict'

import { getFinalReviewStatusLabel, validateSubmissionFileContents, validateSubmissionForm } from '../../src/data/submissionValidation.js'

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
  assert.match(errors.file, /5 MiB/)
})

test('fake image is rejected before upload session creation', async () => {
  assert.match(validateSubmissionForm({ files: [{ name: 'fake.png', type: 'text/plain', size: 12 }] }).file, /không phải ảnh/)
  const fake = new Blob(['not a PNG'], { type: 'image/png' })
  fake.name = 'fake.png'
  assert.match((await validateSubmissionFileContents([fake])).file, /không phải ảnh/)
})

test('rejects truncated PNG with correct header and permits 12 valid page sizes', async () => {
  const file = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13)], { type: 'image/png' })
  assert.ok((await validateSubmissionFileContents([file])).file)
  const files = Array.from({ length: 12 }, (_, i) => ({ name: i + '.png', size: 5242880 }))
  assert.deepEqual(validateSubmissionForm({ files }), {})
})
