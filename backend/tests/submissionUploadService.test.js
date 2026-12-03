import assert from 'node:assert/strict'
import test from 'node:test'

import { createSubmissionUploadService } from '../src/modules/submissions/submissionUploadService.js'

const assignmentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const studentId = '33333333-3333-4333-8333-333333333333'
const uploadId = '11111111-1111-4111-8111-111111111111'
const fileId = '22222222-2222-4222-8222-222222222222'
const fileKey = '44444444-4444-4444-8444-444444444444'
const submissionId = '55555555-5555-4555-8555-555555555555'
const image = { buffer: Buffer.from([0xff, 0xd8, 0xff]), mimetype: 'image/jpeg', originalname: 'bai.jpg', size: 3 }

function createClient() {
  const session = { id: uploadId, assignment_id: assignmentId, student_id: studentId, status: 'OPEN', expires_at: '2099-01-01T00:00:00Z' }
  const files = []
  const calls = []
  return {
    files,
    calls,
    async rpc(name, params) {
      calls.push({ name, params })
      if (name === 'start_submission_upload') return { data: session, error: null }
      if (name === 'complete_submission_upload') return {
        data: { id: submissionId, assignment_id: assignmentId, student_id: studentId, attempt_number: 1, status: 'SUBMITTED' },
        error: null,
      }
      throw new Error(`Unknown RPC ${name}`)
    },
    from(table) {
      const query = { filters: [] }
      const builder = {
        select() { return this },
        eq(column, value) { query.filters.push([column, value]); return this },
        order() { return this },
        async maybeSingle() {
          const rows = table === 'submission_upload_sessions' ? [session] : files
          return { data: rows.find(row => query.filters.every(([key, value]) => row[key] === value)) ?? null, error: null }
        },
        async then(resolve) {
          const rows = table === 'submission_upload_sessions' ? [session] : files
          return resolve({ data: rows.filter(row => query.filters.every(([key, value]) => row[key] === value)), error: null })
        },
        insert(value) {
          assert.equal(table, 'submission_upload_files')
          const row = { id: fileId, ...value }
          files.push(row)
          return { select() { return { async single() { return { data: row, error: null } } } } }
        },
      }
      return builder
    },
  }
}

function createService(client) {
  const storage = {
    uploads: [],
    async uploadSubmissionFile({ submissionId: resourceId, file }) {
      this.uploads.push(resourceId)
      return { path: `${resourceId}/saved.jpg`, originalFilename: file.originalname, mimeType: file.mimetype, sizeBytes: file.size, bucket: 'student-submissions' }
    },
    async rollbackUploadedFile() {},
  }
  const service = createSubmissionUploadService({
    storageService: storage,
    adminClient: {},
    submissionService: { async getSubmission() { return { id: submissionId, attempt_number: 1, files: [{ id: fileId, page_order: 1 }] } } },
  })
  const auth = { profile: { id: studentId, role: 'STUDENT' }, supabase: client }
  return { service, auth, storage }
}

test('retrying a page with the same client key returns one stored file', async () => {
  const client = createClient()
  const { service, auth, storage } = createService(client)
  const first = await service.addFile(auth, uploadId, image, fileKey)
  const second = await service.addFile(auth, uploadId, image, fileKey)
  assert.equal(first.id, second.id)
  assert.equal(client.files.length, 1)
  assert.deepEqual(storage.uploads, [uploadId])
})

test('a completed upload returns one submission with the chosen file order', async () => {
  const client = createClient()
  const { service, auth } = createService(client)
  await service.addFile(auth, uploadId, image, fileKey)
  const result = await service.complete(auth, uploadId, [fileId])
  assert.equal(result.id, submissionId)
  assert.deepEqual(client.calls.at(-1), {
    name: 'complete_submission_upload',
    params: { target_upload_id: uploadId, ordered_file_ids: [fileId] },
  })
})

test('teacher cannot start a student upload session', async () => {
  const client = createClient()
  const { service, auth } = createService(client)
  auth.profile.role = 'TEACHER'
  await assert.rejects(service.start(auth, assignmentId), { status: 403 })
  assert.equal(client.calls.length, 0)
})

test('archived class cannot start a new upload session', async () => {
  const client = { async rpc() { return { data: null, error: { message: 'CLASS_ARCHIVED' } } } }
  const { service, auth } = createService(client)

  await assert.rejects(service.start(auth, assignmentId), error => (
    error.status === 409 && error.code === 'CLASS_ARCHIVED'
  ))
})

test('cleanup keeps submitted pages and removes only unselected uploads', async () => {
  const deleted = []
  const updates = []
  const adminClient = {
    from(table) {
      if (table === 'submission_upload_sessions') return {
        select() { return this }, is() { return this }, or() { return this }, limit() { return Promise.resolve({ data: [{ id: uploadId, status: 'COMPLETED', submission_id: submissionId }], error: null }) },
        update(value) { updates.push(value); return { eq() { return this }, then(resolve) { return resolve({ error: null }) } } },
      }
      if (table === 'submission_files') return {
        select() { return this }, eq() { return Promise.resolve({ data: [{ storage_path: `${uploadId}/kept.jpg` }], error: null }) },
      }
      throw new Error(table)
    },
  }
  const service = createSubmissionUploadService({
    adminClient,
    storageService: {
      async listSubmissionSessionFiles() { return [`${uploadId}/kept.jpg`, `${uploadId}/discarded.jpg`] },
      async removeSubmissionFiles({ paths }) { deleted.push(...paths) },
    },
  })
  await service.cleanupExpired()
  assert.deepEqual(deleted, [`${uploadId}/discarded.jpg`])
  assert.equal(updates[0].status, 'COMPLETED')
  assert.ok(updates[0].cleaned_at)
})
