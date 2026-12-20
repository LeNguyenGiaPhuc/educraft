import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareResultCorrection } from '../../src/data/resultCorrection.js'

test('correction rejects whitespace-only text and preserves the version captured when editing began', () => {
  const form = { final_status: 'COMPLETED', coverage_score: '80', feedback: '   ', reason: '\n  ' }
  const invalid = prepareResultCorrection(form, { hasPublishedResult: true, expectedVersion: 3 })
  assert.ok(invalid.errors.feedback)
  assert.ok(invalid.errors.reason)
  const valid = prepareResultCorrection({ ...form, feedback: ' Đã đủ ý ', reason: ' Đã kiểm tra lại ' },
    { hasPublishedResult: true, expectedVersion: 3 })
  assert.deepEqual(valid.errors, {})
  assert.equal(valid.payload.expected_version, 3)
  assert.equal(valid.payload.feedback, 'Đã đủ ý')
  assert.equal(valid.payload.reason, 'Đã kiểm tra lại')
})
