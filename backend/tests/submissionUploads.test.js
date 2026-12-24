import assert from 'node:assert/strict'
import test from 'node:test'
import request from 'supertest'
import { validImages } from './fixtures/images.js'

import { createApp } from '../src/app.js'
import { createSubmissionUploadRouter } from '../src/modules/submissions/submissionUploadRoutes.js'
import { createRequiredImageUpload } from '../src/modules/storage/imageUpload.js'

const assignmentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const uploadId = '11111111-1111-4111-8111-111111111111'
const fileId = '22222222-2222-4222-8222-222222222222'
const fileKey = '44444444-4444-4444-8444-444444444444'

function appFor(role = 'STUDENT') {
  const service = {
    async start() { return { id: uploadId, status: 'OPEN' } },
    async addFile() { return { id: fileId, original_filename: 'note.png' } },
    async get() { return { id: uploadId, files: [{ id: fileId }] } },
    async complete() { return { id: '55555555-5555-4555-8555-555555555555', attempt_number: 1 } },
  }
  const authenticate = (req, _res, next) => {
    req.auth = { profile: { id: '33333333-3333-4333-8333-333333333333', role }, supabase: {} }
    next()
  }
  return createApp({
    frontendOrigin: 'http://localhost:5173',
    logger: { error() {} },
    registerRoutes(expressApp) {
      expressApp.use('/api', createSubmissionUploadRouter({
        service, authenticate, imageUpload: createRequiredImageUpload(),
      }))
    },
  })
}

test('student can start, upload one page, inspect, and complete one attempt', async () => {
  const app = appFor()
  const started = await request(app).post(`/api/assignments/${assignmentId}/submission-uploads`)
    .set('Origin', 'http://localhost:5173')
  assert.equal(started.status, 201)
  assert.equal(started.body.data.id, uploadId)

  const page = await request(app).post(`/api/submission-uploads/${uploadId}/files`)
    .set('Origin', 'http://localhost:5173')
    .field('client_file_key', fileKey)
    .attach('file', validImages['image/png'],
      { filename: 'note.png', contentType: 'image/png' })
  assert.equal(page.status, 201)
  assert.equal(page.body.data.id, fileId)

  const draft = await request(app).get(`/api/submission-uploads/${uploadId}`)
    .set('Origin', 'http://localhost:5173')
  assert.equal(draft.status, 200)
  assert.equal(draft.body.data.files.length, 1)

  const completed = await request(app).post(`/api/submission-uploads/${uploadId}/complete`)
    .set('Origin', 'http://localhost:5173')
    .send({ ordered_file_ids: [fileId] })
  assert.equal(completed.status, 201)
  assert.equal(completed.body.data.attempt_number, 1)
})

test('teacher cannot use student upload endpoints', async () => {
  const response = await request(appFor('TEACHER'))
    .post(`/api/assignments/${assignmentId}/submission-uploads`)
    .set('Origin', 'http://localhost:5173')
  assert.equal(response.status, 403)
})

test('complete rejects an empty page list before calling the service', async () => {
  const response = await request(appFor()).post(`/api/submission-uploads/${uploadId}/complete`)
    .set('Origin', 'http://localhost:5173')
    .send({ ordered_file_ids: [] })
  assert.equal(response.status, 400)
})
