import assert from 'node:assert/strict'
import test from 'node:test'
import request from 'supertest'
import { AppError } from '../src/common/errors.js'
import { createApp } from '../src/app.js'
import { createStagedImages } from '../src/modules/storage/stagedImages.js'
import { createRequiredImageUpload } from '../src/modules/storage/imageUpload.js'
import { createReferenceRouter } from '../src/modules/assignments/referenceRoutes.js'
import { createSubmissionUploadRouter } from '../src/modules/submissions/submissionUploadRoutes.js'
import { validImages } from './fixtures/images.js'

const origin = 'http://localhost:5173'
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const reference = '/api/assignments/' + id + '/references'
const pages = '/api/submission-uploads/' + id + '/files'

function setup(role, bytes, blocked = false) {
  async function checkAccess() {
    if (blocked) throw new AppError(409, 'BLOCKED', 'Không thể tải ảnh.')
  }
  const removed = []
  const signed = []
  const storage = { from() { return {
    async createSignedUploadUrl(path) {
      signed.push(path)
      return { data: { signedUrl: 'https://storage.test/' + path } }
    },
    async download(path) {
      if (!signed.includes(path)) return { error: {} }
      return { data: new Blob([bytes], { type: 'image/png' }) }
    },
    async remove(paths) { removed.push(...paths); return {} },
    async list() { return { data: [
      { name: 'old', created_at: '2000-01-01' }, { name: 'new', created_at: new Date().toISOString() },
    ] } },
  } } }
  const stagedImages = createStagedImages({ storage })
  const shared = { imageUpload: createRequiredImageUpload(), stagedImages,
    authenticate(req, res, next) {
      req.auth = { profile: { id: req.get('User') ?? 'owner', role } }
      next()
    } }
  const respond = (req, res) => res.status(201).json({ size: req.file.size })
  const app = createApp({ frontendOrigin: origin, logger: { error() {} }, registerRoutes(server) {
    server.use('/api', createReferenceRouter({ ...shared, assignmentService: { assertAssignmentWritable: checkAccess },
      controller: { create: respond, replace: respond, remove: respond, list: respond } }))
    server.use('/api', createSubmissionUploadRouter({ ...shared, service: {
      assertOpen: checkAccess,
      async addFile(auth, uploadId, file, key) { return { size: file.size, key } },
    } }))
  } })
  const post = path => request(app).post(path).set('Origin', origin)
  return { post, removed, signed, stagedImages }
}

for (const [role, path, size] of [['TEACHER', reference, 5100000], ['STUDENT', pages, 5242880]]) {
  test(role + ' staged upload binds user and resource, checks bytes and removes only its own file', async () => {
    const bytes = Buffer.alloc(size)
    validImages['image/png'].copy(bytes)
    const { post, removed, signed } = setup(role, bytes)
    await post((role === 'TEACHER' ? pages : reference) + '/upload-url').send({}).expect(403)
    const result = await post(path + '/upload-url').send({}).expect(200)
    const body = { staging_id: result.body.data.staging_id, filename: 'ảnh.png', mime_type: 'image/png' }
    if (role === 'STUDENT') body.client_file_key = id
    await post(path).set('User', 'other').send(body).expect(400)
    await post(path).send({ ...body, staging_id: '../bad' }).expect(400)
    const saved = await post(path).send(body).expect(201)
    assert.equal((saved.body.data ?? saved.body).size, size)
    if (role === 'STUDENT') assert.equal(saved.body.data.key, id)
    assert.deepEqual(removed, signed)
  })
}

test('staged invalid and oversized images are discarded, cleanup retains active uploads', async () => {
  for (const bytes of [validImages['image/png'].subarray(0, -12), Buffer.alloc(5242881)]) {
    const { post, removed, signed, stagedImages } = setup('TEACHER', bytes)
    const result = await post(reference + '/upload-url').send({}).expect(200)
    await post(reference).send({ staging_id: result.body.data.staging_id, filename: 'a.png', mime_type: 'image/png' }).expect(400)
    assert.deepEqual(removed, signed)
    await stagedImages.cleanupExpired()
    assert.deepEqual(removed, [...signed, 'old'])
  }
})

test('unwritable assignments and closed upload sessions do not receive a signed URL', async () => {
  for (const [role, path] of [['TEACHER', reference], ['STUDENT', pages]]) {
    const { post, signed } = setup(role, null, true)
    await post(path + '/upload-url').send({}).expect(409)
    assert.deepEqual(signed, [])
  }
})
