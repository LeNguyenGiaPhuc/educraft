import assert from 'node:assert/strict'
import test from 'node:test'

import {
  REFERENCE_MATERIALS_BUCKET,
  STUDENT_SUBMISSIONS_BUCKET,
  createStorageService,
} from '../src/modules/storage/storageService.js'

const assignmentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const submissionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const fileId = 'generated-file-id'
const signatures = {
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/webp': Buffer.from('RIFF0000WEBP'),
}

function imageFile(mimeType, originalname = 'student note.jpg') {
  return {
    buffer: signatures[mimeType],
    mimetype: mimeType,
    originalname,
    size: signatures[mimeType].length,
  }
}

function createFakeClient({
  uploadError = null,
  removeError = null,
  signedUrlError = null,
  downloadError = null,
  downloadData = Buffer.from('downloaded image'),
} = {}) {
  const calls = []

  return {
    calls,
    storage: {
      from(bucket) {
        return {
          async upload(path, buffer, options) {
            calls.push({ operation: 'upload', bucket, path, buffer, options })
            return { data: uploadError ? null : { path }, error: uploadError }
          },
          async remove(paths) {
            calls.push({ operation: 'remove', bucket, paths })
            return { data: removeError ? null : paths, error: removeError }
          },
          async createSignedUrl(path, expiresIn) {
            calls.push({ operation: 'createSignedUrl', bucket, path, expiresIn })
            return {
              data: signedUrlError ? null : { signedUrl: `https://signed.test/${bucket}/${path}` },
              error: signedUrlError,
            }
          },
          async download(path) {
            calls.push({ operation: 'download', bucket, path })
            return {
              data: downloadError ? null : new Blob([downloadData]),
              error: downloadError,
            }
          },
        }
      },
    },
  }
}

function buildService(adminClient = createFakeClient()) {
  return createStorageService({
    adminClient,
    createFileId: () => fileId,
  })
}

test('reference upload generates a private reference path and metadata', async () => {
  const client = createFakeClient()
  const service = buildService()

  const result = await service.uploadReferenceFile({
    client,
    assignmentId,
    file: imageFile('image/jpeg', 'teacher-reference.jpeg'),
  })

  assert.deepEqual(result, {
    bucket: REFERENCE_MATERIALS_BUCKET,
    path: `${assignmentId}/${fileId}.jpg`,
    fullPath: `${REFERENCE_MATERIALS_BUCKET}/${assignmentId}/${fileId}.jpg`,
    fileName: `${fileId}.jpg`,
    originalFilename: 'teacher-reference.jpeg',
    mimeType: 'image/jpeg',
    sizeBytes: signatures['image/jpeg'].length,
  })
  assert.equal(client.calls[0].bucket, REFERENCE_MATERIALS_BUCKET)
  assert.deepEqual(client.calls[0].options, {
    contentType: 'image/jpeg',
    upsert: false,
  })
})

test('submission upload uses its own bucket and an extension derived from content type', async () => {
  const client = createFakeClient()
  const service = buildService()

  const result = await service.uploadSubmissionFile({
    client,
    submissionId,
    file: imageFile('image/webp', 'notes.anything'),
  })

  assert.equal(result.bucket, STUDENT_SUBMISSIONS_BUCKET)
  assert.equal(result.path, `${submissionId}/${fileId}.webp`)
  assert.equal(result.fullPath, `${STUDENT_SUBMISSIONS_BUCKET}/${submissionId}/${fileId}.webp`)
  assert.equal(client.calls[0].bucket, STUDENT_SUBMISSIONS_BUCKET)
})

test('expired upload cleanup can list every page across Storage pages', async () => {
  const offsets = []
  const client = {
    storage: {
      from(bucket) {
        assert.equal(bucket, STUDENT_SUBMISSIONS_BUCKET)
        return {
          async list(prefix, { offset }) {
            assert.equal(prefix, submissionId)
            offsets.push(offset)
            const names = Array.from({ length: offset === 0 ? 100 : 1 }, (_, index) => ({
              name: `page-${offset + index}.jpg`,
            }))
            return { data: names, error: null }
          },
        }
      },
    },
  }
  const paths = await buildService().listSubmissionSessionFiles({ client, uploadId: submissionId })
  assert.equal(paths.length, 101)
  assert.equal(paths.at(-1), `${submissionId}/page-100.jpg`)
  assert.deepEqual(offsets, [0, 100])
})

test('client paths are rejected and original filenames cannot traverse directories', async () => {
  const client = createFakeClient()
  const service = buildService()

  await assert.rejects(
    service.uploadReferenceFile({
      client,
      assignmentId,
      file: imageFile('image/png'),
      path: '../../chosen-by-client.png',
    }),
    (error) => error.code === 'CLIENT_STORAGE_PATH_FORBIDDEN',
  )
  await assert.rejects(
    service.uploadReferenceFile({
      client,
      assignmentId,
      file: imageFile('image/png', '../../escape.png'),
    }),
    (error) => error.code === 'INVALID_IMAGE_FILENAME',
  )
  assert.equal(client.calls.length, 0)
})

test('Supabase upload failure is surfaced without returning raw details', async () => {
  const client = createFakeClient({ uploadError: new Error('private provider detail') })
  const service = buildService()

  await assert.rejects(
    service.uploadReferenceFile({
      client,
      assignmentId,
      file: imageFile('image/png', 'reference.png'),
    }),
    (error) => (
      error.status === 500
      && error.code === 'STORAGE_UPLOAD_FAILED'
      && !error.message.includes('provider')
    ),
  )
})

test('reference and submission removal use the requested private bucket', async () => {
  const client = createFakeClient()
  const service = buildService()
  const referencePath = `${assignmentId}/${fileId}.png`
  const submissionPath = `${submissionId}/${fileId}.webp`

  const referenceResult = await service.removeReferenceFile({ client, path: referencePath })
  const submissionResult = await service.removeSubmissionFile({ client, path: submissionPath })

  assert.equal(referenceResult.fullPath, `${REFERENCE_MATERIALS_BUCKET}/${referencePath}`)
  assert.equal(submissionResult.fullPath, `${STUDENT_SUBMISSIONS_BUCKET}/${submissionPath}`)
  assert.deepEqual(client.calls.map((call) => call.bucket), [
    REFERENCE_MATERIALS_BUCKET,
    STUDENT_SUBMISSIONS_BUCKET,
  ])
})

test('bulk cleanup validates paths and removes each bucket in one request', async () => {
  const client = createFakeClient()
  const service = buildService()
  const referencePaths = [
    `${assignmentId}/reference-1.png`,
    `${assignmentId}/reference-2.jpg`,
  ]
  const submissionPaths = [
    `${submissionId}/submission-1.webp`,
    `${submissionId}/submission-2.jpg`,
  ]

  assert.equal(typeof service.removeReferenceFiles, 'function')
  assert.equal(typeof service.removeSubmissionFiles, 'function')
  await service.removeReferenceFiles({ client, paths: referencePaths })
  await service.removeSubmissionFiles({ client, paths: submissionPaths })

  assert.deepEqual(client.calls, [
    { operation: 'remove', bucket: REFERENCE_MATERIALS_BUCKET, paths: referencePaths },
    { operation: 'remove', bucket: STUDENT_SUBMISSIONS_BUCKET, paths: submissionPaths },
  ])
})

test('cleanup removes more than 100 pages in bounded storage requests', async () => {
  const client = createFakeClient()
  const paths = Array.from({ length: 205 }, (_, index) => `${submissionId}/page-${index}.png`)
  await buildService().removeSubmissionFiles({ client, paths })
  assert.deepEqual(client.calls.filter(call => call.operation === 'remove').map(call => call.paths.length), [100, 100, 5])
})

test('private file access returns a short-lived signed URL', async () => {
  const client = createFakeClient()
  const service = buildService()
  const path = `${submissionId}/${fileId}.webp`

  const signedUrl = await service.createSignedUrl({
    client,
    bucket: STUDENT_SUBMISSIONS_BUCKET,
    path,
  })

  assert.equal(signedUrl, `https://signed.test/${STUDENT_SUBMISSIONS_BUCKET}/${path}`)
  assert.deepEqual(client.calls.at(-1), {
    operation: 'createSignedUrl',
    bucket: STUDENT_SUBMISSIONS_BUCKET,
    path,
    expiresIn: 300,
  })
})

test('private file download returns an in-memory Buffer for an allowed bucket', async () => {
  const client = createFakeClient({ downloadData: Buffer.from('image bytes') })
  const service = buildService()
  const path = `${submissionId}/${fileId}.webp`

  const result = await service.downloadPrivateImage({
    client,
    bucket: STUDENT_SUBMISSIONS_BUCKET,
    path,
  })

  assert.deepEqual(result, Buffer.from('image bytes'))
  assert.deepEqual(client.calls.at(-1), {
    operation: 'download',
    bucket: STUDENT_SUBMISSIONS_BUCKET,
    path,
  })
})

test('private file download maps storage failures to a safe AI input error', async () => {
  const client = createFakeClient({ downloadError: new Error('private provider detail') })
  const service = buildService()

  await assert.rejects(
    service.downloadPrivateImage({
      client,
      bucket: REFERENCE_MATERIALS_BUCKET,
      path: `${assignmentId}/${fileId}.jpg`,
    }),
    (error) => (
      error.status === 502
      && error.code === 'AI_INPUT_READ_FAILED'
      && !error.message.includes('provider')
    ),
  )
})

test('private file download rejects invalid paths before contacting Storage', async () => {
  const client = createFakeClient()
  const service = buildService()

  await assert.rejects(
    service.downloadPrivateImage({
      client,
      bucket: STUDENT_SUBMISSIONS_BUCKET,
      path: '../../escape.png',
    }),
    (error) => error.code === 'INVALID_STORAGE_PATH',
  )
  assert.equal(client.calls.length, 0)
})

test('signed URL failures use a safe storage error', async () => {
  const client = createFakeClient({ signedUrlError: new Error('provider detail') })
  const service = buildService()

  await assert.rejects(
    service.createSignedUrl({
      client,
      bucket: STUDENT_SUBMISSIONS_BUCKET,
      path: `${submissionId}/${fileId}.webp`,
    }),
    (error) => (
      error.status === 500
      && error.code === 'STORAGE_SIGNED_URL_FAILED'
      && !error.message.includes('provider')
    ),
  )
})

test('removal failure is surfaced and never reported as successful cleanup', async () => {
  const client = createFakeClient({ removeError: new Error('remove failed') })
  const service = buildService()

  await assert.rejects(
    service.removeSubmissionFile({
      client,
      path: `${submissionId}/${fileId}.jpg`,
    }),
    (error) => error.status === 500 && error.code === 'STORAGE_REMOVE_FAILED',
  )
})

test('explicit rollback uses the injected admin client', async () => {
  const userClient = createFakeClient()
  const adminClient = createFakeClient()
  const service = buildService(adminClient)
  const uploaded = await service.uploadSubmissionFile({
    client: userClient,
    submissionId,
    file: imageFile('image/jpeg'),
  })

  const result = await service.rollbackUploadedFile(uploaded)

  assert.equal(userClient.calls.length, 1)
  assert.equal(adminClient.calls.length, 1)
  assert.equal(adminClient.calls[0].operation, 'remove')
  assert.equal(adminClient.calls[0].bucket, STUDENT_SUBMISSIONS_BUCKET)
  assert.equal(result.path, uploaded.path)
})
