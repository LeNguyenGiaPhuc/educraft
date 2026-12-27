import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStudentSubmissionSession } from '../../src/data/studentSubmissionSession.js'

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const row = (id, attempt = 1) => ({ id, assignment_id: 'a', attempt_number: attempt, status: 'SUBMITTED', submitted_at: '2026-10-14T10:00:00Z', files: [{ original_filename: `${id}.png`, size_bytes: 50 }] })

test('late history GET merges the confirmed POST without dropping previous attempts or duplicating ID', async () => {
  const get = deferred(), post = deferred()
  const session = createStudentSubmissionSession('a', { listMySubmissions: () => get.promise, createSubmission: () => post.promise })
  const loading = session.loadHistory()
  const sending = session.submit({ file: {}, fileName: 'new.png' })
  post.resolve(row('new', 2)); await sending
  assert.deepEqual(session.getSnapshot().history.data.map(item => item.id), ['new'])
  assert.equal(session.getSnapshot().history.status, 'loading')
  get.resolve([row('old')]); await loading
  assert.deepEqual(session.getSnapshot().history.data.map(item => item.id), ['old', 'new'])
  assert.equal(session.getSnapshot().submit.status, 'success')
})

test('a GET containing the confirmed ID does not duplicate it and retains server feedback', async () => {
  const get = deferred()
  const session = createStudentSubmissionSession('a', { listMySubmissions: () => get.promise, createSubmission: async () => row('new') })
  const loading = session.loadHistory(); await session.submit({ file: {}, fileName: 'new.png' })
  get.resolve([{ ...row('new'), status: 'FINALIZED', teacher_result: { final_status: 'COMPLETED', feedback: 'Đã chốt thật' } }]); await loading
  assert.equal(session.getSnapshot().history.data.length, 1)
  assert.equal(session.getSnapshot().history.data[0].result.feedback, 'Đã chốt thật')
})

test('mismatched assignment responses cannot produce a receipt or leak another history', async () => {
  const session = createStudentSubmissionSession('a', { listMySubmissions: async () => [{ ...row('wrong'), assignment_id: 'b' }], createSubmission: async () => ({ ...row('wrong'), assignment_id: 'b' }) })
  await session.loadHistory()
  assert.equal(session.getSnapshot().history.status, 'error')
  assert.deepEqual(session.getSnapshot().history.data, [])
  await session.submit({ file: {}, fileName: 'file.png' })
  assert.equal(session.getSnapshot().submit.status, 'error')
  assert.deepEqual(session.getSnapshot().history.data, [])
})

test('late history failure retains confirmed submission and reports the history error honestly', async () => {
  const get = deferred()
  const session = createStudentSubmissionSession('a', { listMySubmissions: () => get.promise, createSubmission: async () => row('new') })
  const loading = session.loadHistory()
  await session.submit({ file: {}, fileName: 'new.png' })
  get.reject(new Error('Mất kết nối')); await loading
  assert.equal(session.getSnapshot().history.status, 'error')
  assert.equal(session.getSnapshot().history.message, 'Mất kết nối')
  assert.deepEqual(session.getSnapshot().history.data.map(item => item.id), ['new'])
})

test('pending lock prevents duplicate POST and error allows explicit retry with the same file', async () => {
  const post = deferred(); let calls = 0
  const file = { name: 'abc.png' }
  const session = createStudentSubmissionSession('a', { listMySubmissions: async () => [], createSubmission: (id, received, filename) => { calls++; assert.equal(id, 'a'); assert.equal(received, file); assert.equal(filename, 'abc.png'); return calls === 1 ? post.promise : Promise.resolve(row('ok')) } })
  const first = session.submit({ file, fileName: 'abc.png' })
  await session.submit({ file, fileName: 'abc.png' })
  assert.equal(calls, 1)
  post.reject(new Error('Lỗi')); await first
  assert.equal(session.getSnapshot().submit.status, 'error')
  await session.submit({ file, fileName: 'abc.png' })
  assert.equal(calls, 2)
  assert.equal(session.getSnapshot().submit.status, 'success')
})

test('unmount and a new assignment isolate pending GET/POST responses', async () => {
  const get = deferred(), post = deferred()
  const old = createStudentSubmissionSession('a', { listMySubmissions: () => get.promise, createSubmission: () => post.promise })
  const loading = old.loadHistory(), sending = old.submit({ file: {}, fileName: 'old.png' })
  old.deactivate()
  const fresh = createStudentSubmissionSession('b', { listMySubmissions: async () => [], createSubmission: async () => ({ ...row('b'), assignment_id: 'b' }) })
  await fresh.loadHistory()
  get.resolve([row('a')]); post.resolve(row('a')); await Promise.all([loading, sending])
  assert.deepEqual(fresh.getSnapshot().history.data, [])
  assert.equal(old.getSnapshot().submit.status, 'loading')
})

test('effect replay rejects the obsolete GET but accepts the latest lifecycle', async () => {
  const first = deferred(), second = deferred(); let calls = 0
  const session = createStudentSubmissionSession('a', { listMySubmissions: () => (++calls === 1 ? first : second).promise })
  const one = session.loadHistory(); session.deactivate(); const two = session.loadHistory()
  second.resolve([row('right')]); await two
  first.resolve([row('wrong')]); await one
  assert.deepEqual(session.getSnapshot().history.data.map(item => item.id), ['right'])
})

test('multiple images are uploaded separately in order before one attempt appears in history', async () => {
  const calls = []
  const service = {
    async startUpload() { calls.push('start'); return { id: 'upload-1' } },
    async uploadPage(_uploadId, file) {
      calls.push(file.name)
      return { id: `${file.name}-id` }
    },
    async completeUpload(_uploadId, ids) {
      calls.push(`complete:${ids.join(',')}`)
      return row('one-attempt')
    },
  }
  const session = createStudentSubmissionSession('a', service)
  const first = { name: 'page-1.png' }, second = { name: 'page-2.png' }
  const sent = await session.submit({ files: [first, second] })
  assert.equal(sent, true)
  assert.deepEqual(calls, ['start', 'page-1.png', 'page-2.png',
    'complete:page-1.png-id,page-2.png-id'])
  assert.deepEqual(session.getSnapshot().history.data.map(item => item.id), ['one-attempt'])
})

test('reselecting the same page after remount reuses its upload key', async () => {
  const keys = []
  const service = {
    async startUpload() { return { id: 'same-session' } },
    async uploadPage(_id, _file, key) { keys.push(key); return { id: 'page-id' } },
    async completeUpload() { throw new Error('offline') },
  }
  const file = () => ({ name: 'page.png', size: 3, lastModified: 42, async arrayBuffer() { return Uint8Array.from([1, 2, 3]).buffer } })
  await createStudentSubmissionSession('a', service).submit({ files: [file()] })
  await createStudentSubmissionSession('a', service).submit({ files: [file()] })
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
})

test('a lost completion response reconciles the completed attempt after remount', async () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  let starts = 0, uploads = 0, completes = 0
  const service = {
    async startUpload() { starts++; return { id: 'upload-1' } },
    async uploadPage() { uploads++; return { id: 'file-1' } },
    async completeUpload() { completes++; throw new Error('connection lost') },
    async getUpload() { return { status: 'COMPLETED', submission_id: 'submission-1' } },
    async getSubmission() { return row('submission-1') },
  }
  const file = { name: 'page.png' }
  assert.equal(await createStudentSubmissionSession('a', service, { storage }).submit({ files: [file] }), false)
  assert.equal(await createStudentSubmissionSession('a', service, { storage }).submit({ files: [file] }), true)
  assert.deepEqual([starts, uploads, completes], [1, 1, 1])
  assert.equal(values.size, 0)
})

test('a completed upload never claims a newly selected page', async () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  let starts = 0, uploaded = []
  const service = {
    async startUpload() { return { id: `upload-${++starts}` } },
    async uploadPage(_id, file) { uploaded.push(file.name); return { id: `${file.name}-id` } },
    async completeUpload() { if (starts === 1) throw new Error('lost response'); return row('new', 2) },
    async getUpload() { return { status: 'COMPLETED', submission_id: 'old', student_id: 'student-a' } },
    async getSubmission() { return row('old') },
  }
  await createStudentSubmissionSession('a', service, { storage, studentId: 'student-a' }).submit({ files: [{ name: 'old.png' }] })
  const sent = await createStudentSubmissionSession('a', service, { storage, studentId: 'student-a' }).submit({ files: [{ name: 'new.png' }] })
  assert.equal(sent, true)
  assert.equal(starts, 2)
  assert.deepEqual(uploaded, ['old.png', 'new.png'])
})

test('changing the selected page in the same mounted form starts a new upload', async () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  let starts = 0
  const uploaded = []
  const service = {
    async startUpload() { return { id: `upload-${++starts}` } },
    async getUpload() { return { status: 'OPEN', student_id: 'student-a' } },
    async uploadPage(id, file) { uploaded.push([id, file.name]); return { id: `${file.name}-id` } },
    async completeUpload() { throw new Error('offline') },
  }
  const session = createStudentSubmissionSession('a', service, { storage, studentId: 'student-a' })
  await session.submit({ files: [{ name: 'first.png' }] })
  await session.submit({ files: [{ name: 'second.png' }] })
  assert.equal(starts, 2)
  assert.deepEqual(uploaded, [['upload-1', 'first.png'], ['upload-2', 'second.png']])
})

test('a second student in the same tab cannot resume the first student upload', async () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  const started = []
  const service = {
    async startUpload() { const id = `upload-${started.length + 1}`; started.push(id); return { id } },
    async uploadPage() { return { id: 'file' } },
    async completeUpload() { throw new Error('offline') },
    async getUpload() { throw new Error('student B must never inspect A upload') },
  }
  await createStudentSubmissionSession('a', service, { storage, studentId: 'student-a' }).submit({ files: [{ name: 'page.png' }] })
  await createStudentSubmissionSession('a', service, { storage, studentId: 'student-b' }).submit({ files: [{ name: 'page.png' }] })
  assert.deepEqual(started, ['upload-1', 'upload-2'])
})

test('all twelve pages are sent in user order and finalized as one attempt', async () => {
  const files = Array.from({ length: 12 }, (_, i) => new File(['page'], 'page-' + i + '.png'))
  const completed = []
  const service = {
    async startUpload() { return { id: 'upload' } },
    async uploadPage(uploadId, file) { return { id: file.name } },
    async completeUpload(uploadId, ids) { completed.push(ids); return row('saved') },
  }
  const session = createStudentSubmissionSession('a', service)
  assert.equal(await session.submit({ files, fileName: '12 ảnh' }), true)
  assert.deepEqual(completed, [files.map(file => file.name)])
})
