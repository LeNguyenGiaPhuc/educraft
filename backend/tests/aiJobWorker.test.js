import assert from 'node:assert/strict'
import test from 'node:test'
import { createAiJobWorker } from '../src/modules/ai-evaluations/aiJobWorker.js'

test('worker claims and completes a prepared job once', async () => {
  const calls = []
  const job = { id: 'j1', kind: 'PREPARE_REFERENCE', target_id: 'a1', reference_revision: 2, attempts: 1 }
  const worker = createAiJobWorker({
    adminClient: { async rpc(name, args) { calls.push([name, args]); return { data: name === 'claim_ai_jobs' ? [job] : true, error: null } } },
    handlers: { PREPARE_REFERENCE: async received => assert.equal(received, job) },
    leaseSeconds: 60,
  })
  await worker.runOnce()
  assert.deepEqual(calls.map(call => call[0]), ['claim_ai_jobs', 'finish_ai_job'])
})

test('worker retries a failed AI call without marking it done', async () => {
  const calls = []
  const worker = createAiJobWorker({
    adminClient: { async rpc(name, args) { calls.push([name, args]); return { data: name === 'claim_ai_jobs' ? [{ id: 'j2', kind: 'EVALUATE_SUBMISSION', attempts: 1 }] : true, error: null } } },
    handlers: { EVALUATE_SUBMISSION: async () => { throw Object.assign(new Error('timeout'), { code: 'AI_TIMEOUT' }) } },
    leaseSeconds: 60,
  })
  await worker.runOnce()
  assert.deepEqual(calls.map(call => call[0]), ['claim_ai_jobs', 'fail_ai_job'])
  assert.equal(calls[1][1].error_code, 'AI_TIMEOUT')
  assert.ok(calls[1][1].retry_at)
})
