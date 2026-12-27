import assert from 'node:assert/strict'
import test from 'node:test'
import { createDuplicateReviewService } from '../src/modules/submissions/duplicateReviewService.js'

function makeClient(saved, pageCount = 2, sameStudent = false) {
  const rows = {
    submissions: [{ id: 'a', assignment_id: 'assignment', student_id: 'student-a' }, { id: 'b', assignment_id: 'assignment', student_id: sameStudent ? 'student-a' : 'student-b' }],
    submission_files: [
      { id: 'a1', submission_id: 'a', storage_path: 'a/1.png', mime_type: 'image/png', page_order: 1 },
      { id: 'a2', submission_id: 'a', storage_path: 'a/2.png', mime_type: 'image/png', page_order: 2 },
      { id: 'b1', submission_id: 'b', storage_path: 'b/1.png', mime_type: 'image/png', page_order: 1 },
      { id: 'b2', submission_id: 'b', storage_path: 'b/2.png', mime_type: 'image/png', page_order: 2 },
    ],
    duplicate_page_signatures: ['a1', 'a2', 'b1', 'b2'].map(id => ({
      submission_file_id: id, assignment_id: 'assignment', visual_signature: 'aaaaaaaaaaaaaaaa',
    })),
  }
  if (pageCount === 1) {
    rows.submission_files = rows.submission_files.filter(file => file.page_order === 1)
  }
  return {
    from(table) {
      const filters = []
      const builder = {
        select() { return this },
        eq(key, value) { filters.push(row => row[key] === value); return this },
        in(key, values) { filters.push(row => values.includes(row[key])); return this },
        range(start, end) { return Promise.resolve({ data: (rows[table] ?? []).filter(row => filters.every(filter => filter(row))).slice(start, end + 1), error: null }) },
        maybeSingle() { return Promise.resolve({ data: (rows[table] ?? []).find(row => filters.every(filter => filter(row))) ?? null, error: null }) },
        upsert(value) { saved.push({ table, value }); return Promise.resolve({ data: null, error: null }) },
      }
      return builder
    },
  }
}

for (const same of [true, false]) test(`two visual page comparisons ${same ? 'warn' : 'do not warn'} after model check`, async () => {
  const saved = []
  const service = createDuplicateReviewService({
    adminClient: makeClient(saved),
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: { async compareHandwrittenPages() { return { visually_same_work: same, confidence: 0.9, evidence: 'Nét chữ và vị trí sửa giống nhau.' } } },
  })
  await service.check('a')
  assert.equal(saved.length, 1)
  assert.equal(saved[0].value.status, same ? 'SUSPECTED' : 'NOT_SUSPECTED')
  assert.equal(saved[0].value.first_submission_id, 'a')
  assert.equal(saved[0].value.second_submission_id, 'b')
})

test('attempts from the same student are not compared or flagged', async () => {
  const saved = []
  let comparisons = 0
  const service = createDuplicateReviewService({
    adminClient: makeClient(saved, 1, true),
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: { async compareHandwrittenPages() { comparisons++; return { visually_same_work: true, confidence: 0.9, evidence: 'Same' } } },
  })
  await service.check('a')
  assert.equal(comparisons, 0)
  assert.equal(saved.filter(entry => entry.table === 'duplicate_checks').length, 0)
})

test('one-page submissions from two students are compared and can be flagged', async () => {
  const saved = []
  const service = createDuplicateReviewService({
    adminClient: makeClient(saved, 1),
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: { async compareHandwrittenPages() { return { visually_same_work: true, confidence: 0.9, evidence: 'Cùng trang viết.' } } },
  })
  await service.check('b')
  assert.equal(saved.length, 1)
  assert.equal(saved[0].value.status, 'SUSPECTED')
})

test('duplicate evidence presents the selected submission first even when UUID order is reversed', async () => {
  const rows = {
    duplicate_checks: [{ first_submission_id: 'a', second_submission_id: 'b', status: 'SUSPECTED',
      matching_pages: [{ first: 'a1', second: 'b1', evidence: 'Cùng nét chữ.', confidence: 0.9 }] }],
    submission_files: [
      { id: 'a1', submission_id: 'a', storage_path: 'a/1.png', page_order: 3,
        submission: { assignment_id: 'assignment', student_id: 'a', student: { full_name: 'Student a' }, attempt_number: 2 } },
      { id: 'b1', submission_id: 'b', storage_path: 'b/1.png', page_order: 1 },
    ],
  }
  const adminClient = { from(table) { return {
    select() { return this }, eq() { return this }, or() { return Promise.resolve({ data: rows[table], error: null }) },
    in() { return Promise.resolve({ data: rows[table], error: null }) },
  } } }
  const service = createDuplicateReviewService({ adminClient,
    submissionService: { async getSubmission(_auth, id) { return { assignment_id: 'assignment', student_id: id, student: { full_name: 'Student ' + id }, attempt_number: 2 } } },
    storageService: { async createSignedUrl({ path }) { return `https://signed.test/${path}` } },
  })
  const [pair] = await service.getTeacherEvidence({}, 'b')
  assert.equal(pair.other_submission_id, 'a')
  assert.equal(pair.other_student_name, 'Student a')
  assert.equal(pair.other_attempt_number, 2)
  assert.equal(pair.evidence[0].first_url, 'https://signed.test/b/1.png')
  assert.equal(pair.evidence[0].second_url, 'https://signed.test/a/1.png')
  assert.equal(pair.evidence[0].first_page, 1)
  assert.equal(pair.evidence[0].second_page, 3)
  rows.submission_files[0].submission.student_id = 'b'
  assert.deepEqual(await service.getTeacherEvidence({}, 'b'), [])
  rows.submission_files[0].submission.student_id = 'a'
  rows.submission_files[0].submission.assignment_id = 'another'
  assert.deepEqual(await service.getTeacherEvidence({}, 'b'), [])
})
