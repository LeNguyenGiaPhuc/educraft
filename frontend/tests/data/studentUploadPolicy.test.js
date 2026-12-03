import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateSubmissionForm } from '../../src/data/submissionValidation.js'

test('Student file rules accept JPG JPEG PNG WebP up to 5MiB and reject invalid files', () => {
  for (const fileName of ['ảnh.JPG','ảnh.jpeg','bai.png','bai.webp']) assert.deepEqual(validateSubmissionForm({ fileName, fileSizeBytes: 5242880 }), {})
  for (const form of [{ fileName: '' }, { fileName:'a.png',fileSizeBytes:0 }, { fileName:'a.png',fileSizeBytes:5242881 }, { fileName:'a.pdf',fileSizeBytes:100 }]) assert.ok(validateSubmissionForm(form).file)
})
