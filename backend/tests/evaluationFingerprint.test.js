import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluationFingerprint } from '../src/modules/ai-evaluations/evaluationFingerprint.js'

const image = value => Buffer.from(value)
const base = {
  referenceImages: [image('page-1'), image('page-2')],
  studentImages: [image('page-1'), image('page-2')],
  referenceRevision: 1,
  modelName: 'model-a',
  assignmentScope: { id: 'assignment', title: 'Địa lí', threshold: 60 },
}

test('identical ordered image bytes produce a stable fingerprint and full exact match', () => {
  const first = evaluationFingerprint(base)
  const second = evaluationFingerprint({ ...base, referenceImages: base.referenceImages.map(Buffer.from) })
  assert.deepEqual(first, second)
  assert.equal(first.exactMatch, true)
})

test('page order, revision, model, prompt and assignment context invalidate reuse', () => {
  const first = evaluationFingerprint(base).fingerprint
  for (const changed of [
    { studentImages: [...base.studentImages].reverse() },
    { referenceRevision: 2 },
    { modelName: 'model-b' },
    { promptVersion: 'prompt-b' },
    { checkerVersion: 'checker-b' },
    { assignmentScope: { ...base.assignmentScope, threshold: 80 } },
  ]) assert.notEqual(evaluationFingerprint({ ...base, ...changed }).fingerprint, first)
})

test('partial image match does not trigger the exact match rule', () => {
  assert.equal(evaluationFingerprint({ ...base, studentImages: [base.studentImages[0]] }).exactMatch, false)
})
