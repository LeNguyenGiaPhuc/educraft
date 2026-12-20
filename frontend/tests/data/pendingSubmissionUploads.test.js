import assert from 'node:assert/strict'
import test from 'node:test'
import { clearPendingSubmissionUploads } from '../../src/data/pendingSubmissionUploads.js'

test('logout clears pending upload records but leaves unrelated session state', () => {
  const values = new Map([
    ['other', 'keep'],
    ['educraft-upload:student-a:assignment', 'one'],
    ['educraft-upload:student-b:assignment', 'two'],
  ])
  const storage = {
    get length() { return values.size },
    key(index) { return [...values.keys()][index] },
    removeItem(key) { values.delete(key) },
  }
  clearPendingSubmissionUploads(storage)
  assert.deepEqual([...values], [['other', 'keep']])
})
