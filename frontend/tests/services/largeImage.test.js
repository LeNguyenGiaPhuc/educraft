import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceService } from '../../src/services/referenceService.js'
import { createSubmissionService } from '../../src/services/submissionService.js'

test('large images bypass proxy for create, replace and submission, final requests contain metadata only', async t => {
  const calls = []
  const api = {
    async post(url) {
      assert.match(url, /\/(references|files)\/upload-url$/)
      return { staging_id: 'key', signed_url: 'https://storage.test/object' }
    },
    request(url, options) { calls.push([url, options]) },
  }
  const file = new File([new Uint8Array(5100000)], 'ảnh.png', { type: 'image/png' })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://storage.test/object')
    assert.equal(options.body, file)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.method, 'PUT')
    return { ok: true }
  })
  const teacher = createReferenceService({ api })
  await teacher.uploadReference('a', file)
  await teacher.replaceReference('a', 'b', file)
  await createSubmissionService({ api }).uploadPage('s', file, 'client-key')
  assert.equal(fetch.mock.callCount(), 3)
  assert.deepEqual(calls.map(([, options]) => options.method), ['POST', 'PUT', 'POST'])
  assert.equal(calls[2][1].body.client_file_key, 'client-key')
  assert.equal(calls[1][0], '/api/assignments/a/references/b')
  for (const [, { body }] of calls) {
    assert.equal(body.staging_id, 'key')
    assert.equal(body.filename, file.name)
    assert.ok(JSON.stringify(body).length < 500)
  }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 413 }))
  await assert.rejects(teacher.uploadReference('a', file), /5 MiB/)
  assert.equal(calls.length, 3)
})
