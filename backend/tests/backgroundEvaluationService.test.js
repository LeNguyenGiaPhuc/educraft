import { evaluationNote, MULTI_PAGE_NOTE } from '../src/modules/ai-evaluations/evaluationNote.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundEvaluationService } from '../src/modules/ai-evaluations/backgroundEvaluationService.js'

function query(rows) {
  const builder = {
    select() { return this }, eq() { return this }, order() { return this },
    async maybeSingle() { return { data: rows[0] ?? null, error: null } },
    async then(resolve) { return resolve({ data: rows, error: null }) },
    upsert() { return this }, update() { return this }, in() { return this },
  }
  return builder
}

test('reference preparation reads and saves pages before evaluation', async () => {
  const saved = []
  const adminClient = {
    from(table) {
      if (table === 'assignments') return query([{ id: 'a', reference_revision: 2 }])
      if (table === 'reference_files') return query([{ id: 'r1', storage_path: 'a/1.jpg', mime_type: 'image/jpeg' }])
      if (table === 'reference_analysis_pages') return {
        ...query([]),
        upsert(value) { saved.push(value); return Promise.resolve({ error: null }) },
      }
      throw new Error(table)
    },
  }
  const service = createBackgroundEvaluationService({
    adminClient,
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: { async transcribePage() { return { transcription: 'Nội dung mẫu', uncertain_content: [] } } },
  })
  await service.prepare('a', 2)
  assert.equal(saved[0].transcription, 'Nội dung mẫu')
})

test('valid evaluation publishes a percentage with a checker warning and one unreadable page', async () => {
  let published = null
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 60, reference_revision: 3 }])
      if (table === 'reference_analysis_pages') return query([{ transcription: 'Mẫu', uncertain_content: [] }])
      if (table === 'submission_files') return query([
        { id: 'f1', storage_path: 's/1.jpg', mime_type: 'image/jpeg', page_order: 1 },
        { id: 'f2', storage_path: 's/2.jpg', mime_type: 'image/jpeg', page_order: 2 },
      ])
      if (table === 'submission_analysis_pages') return {
        ...query([]), upsert() { return Promise.resolve({ error: null }) },
      }
      if (table === 'ai_evaluations') return {
        upsert() { return { select() { return { async single() { return { data: { id: 'e' }, error: null } } } } } },
      }
      throw new Error(table)
    },
    async rpc(name, args) { assert.equal(name, 'publish_ai_result'); published = args.result; return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({
    adminClient,
    storageService: { async downloadPrivateImage({ path }) { if (path.endsWith('2.jpg')) throw new Error('bad image'); return Buffer.from('image') } },
    provider: {
      async transcribePage() { return { transcription: 'Bài học sinh', uncertain_content: [] } },
      async evaluateTranscriptions(input) { return {
        coverage_score: 70, confidence: 0.8, suggested_status: 'COMPLETED',
        missing_content: [], feedback_draft: 'Đạt phần lớn nội dung.',
        reference_transcription: input.referenceTranscription,
        student_transcription: input.studentTranscription,
        uncertain_content: [], provider: 'gemini', model_name: 'test', model_version: 'test',
        prompt_version: 'test', latency_ms: 1,
      } },
      async check() { throw new Error('checker unavailable') },
    },
    logger: { error() {} },
  })
  assert.equal(await service.evaluate('s', 3, { id: 'job', lease_owner: 'worker' }), true)
  assert.equal(published.coverage_score, 70)
  assert.match(published.note, /1\/2 trang chưa đọc được/)
  assert.match(published.note, /kiểm tra chéo/)
})

test('many pages are compared in bounded text chunks instead of one oversized request', async () => {
  let comparisons = 0, published = null
  const studentFiles = Array.from({ length: 8 }, (_, index) => ({
    id: `file-${index}`, storage_path: `s/${index}.png`, mime_type: 'image/png', page_order: index + 1,
  }))
  const references = Array.from({ length: 8 }, () => ({ transcription: 'Bài mẫu nhiều nội dung. '.repeat(220), uncertain_content: [] }))
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 60, reference_revision: 2 }])
      if (table === 'reference_analysis_pages') return query(references)
      if (table === 'submission_files') return query(studentFiles)
      if (table === 'submission_analysis_pages') return { ...query([]), upsert() { return Promise.resolve({ error: null }) } }
      if (table === 'ai_evaluations') return { upsert() { return { select() { return { async single() { return { data: { id: 'e' }, error: null } } } } } } }
      throw new Error(table)
    },
    async rpc(_name, args) { published = args.result; return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({
    adminClient,
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: {
      async transcribePage() { return { transcription: 'Nội dung học sinh. '.repeat(200), uncertain_content: [] } },
      async evaluateTranscriptions(input) {
        comparisons++
        assert.ok(input.referenceTranscription.length + input.studentTranscription.length <= 8000)
        return { coverage_score: 80, confidence: 0.9, suggested_status: 'COMPLETED',
          missing_content: [], feedback_draft: 'Đạt.', reference_transcription: input.referenceTranscription,
          student_transcription: input.studentTranscription, uncertain_content: [], provider: 'gemini',
          model_name: 'test', model_version: 'test', prompt_version: 'test', latency_ms: 1 }
      },
      async check() { return { status: 'PASSED', summary: 'Đã kiểm tra.', findings: [] } },
    },
  })
  assert.equal(await service.evaluate('s', 2, { id: 'job', lease_owner: 'worker' }), true)
  assert.ok(comparisons > 1)
  assert.equal(published.coverage_score, 80)
})

test('a new reference revision reuses the same student image transcription', async () => {
  let revision = 1, transcriptions = 0, publications = 0
  const savedPages = []
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 60, reference_revision: revision }])
      if (table === 'reference_analysis_pages') return query([{ transcription: 'Bài mẫu', uncertain_content: [] }])
      if (table === 'submission_files') return query([{ id: 'f', storage_path: 's/f.png', mime_type: 'image/png', page_order: 1 }])
      if (table === 'submission_analysis_pages') return {
        ...query(savedPages), upsert(page) { savedPages.push(page); return Promise.resolve({ error: null }) },
      }
      if (table === 'ai_evaluations') return {
        upsert() { return { select() { return { async single() { return { data: { id: 'e' }, error: null } } } } } },
      }
      throw new Error(table)
    },
    async rpc() { publications++; return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({
    adminClient,
    storageService: { async downloadPrivateImage() { return Buffer.from('image') } },
    provider: {
      async transcribePage() { transcriptions++; return { transcription: 'Bài học sinh', uncertain_content: [] } },
      async evaluateTranscriptions(input) { return {
        coverage_score: 80, confidence: 0.9, suggested_status: 'COMPLETED',
        missing_content: [], feedback_draft: 'Đạt.', reference_transcription: input.referenceTranscription,
        student_transcription: input.studentTranscription, uncertain_content: [],
        provider: 'gemini', model_name: 'test', model_version: 'test', prompt_version: 'test', latency_ms: 1,
      } },
      async check() { return { status: 'PASSED', summary: 'Đã kiểm tra.', findings: [] } },
    },
  })
  await service.evaluate('s', revision, { id: 'job', lease_owner: 'worker' })
  revision = 2
  await service.evaluate('s', revision, { id: 'job', lease_owner: 'worker' })
  assert.equal(transcriptions, 1)
  assert.equal(publications, 2)
})

test('identical image sets reuse the AI result across attempts and a new revision recalculates', async () => {
  let revision = 1, comparisons = 0
  const cache = new Map()
  const publications = []
  const resultCache = {
    async find(key) { return cache.get(key) ?? null },
    async save(key, value) { if (!cache.has(key)) cache.set(key, value); return cache.get(key) },
  }
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 60, reference_revision: revision }])
      if (table === 'reference_analysis_pages') return query([{ transcription: 'Mẫu', uncertain_content: [] }])
      if (table === 'reference_files') return query([{ id: 'r', storage_path: 'r.png' }])
      if (table === 'submission_files') return query([{ id: 'f', storage_path: 's.png', mime_type: 'image/png', page_order: 1 }])
      if (table === 'submission_analysis_pages') return { ...query([]), upsert() { return Promise.resolve({ error: null }) } }
      if (table === 'ai_evaluations') return { upsert() { return { select() { return { async single() { return { data: { id: 'e' }, error: null } } } } } } }
      throw new Error(table)
    },
    async rpc(_name, args) { publications.push(args.result); return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({ adminClient, resultCache, modelName: 'test-model',
    storageService: { async downloadPrivateImage({ path }) { return Buffer.from(path === 'r.png' ? 'reference' : 'student') } },
    provider: {
      async transcribePage() { return { transcription: 'Nội dung', uncertain_content: [] } },
      async evaluateTranscriptions(input) { comparisons++; return {
        coverage_score: 70 + comparisons, confidence: 0.8, suggested_status: 'COMPLETED',
        missing_content: [], feedback_draft: 'Đạt.', reference_transcription: input.referenceTranscription,
        student_transcription: input.studentTranscription, uncertain_content: [],
        provider: 'gemini', model_name: 'test-model', model_version: 'test-model', prompt_version: 'test', latency_ms: 1,
      } },
      async check() { return { status: 'PASSED', summary: 'Đã kiểm tra', findings: [] } },
    },
  })
  await service.evaluate('s', 1, { id: 'job', lease_owner: 'worker' })
  await service.evaluate('s', 1, { id: 'job', lease_owner: 'worker' })
  assert.equal(comparisons, 1)
  assert.equal(publications[1].coverage_score, publications[0].coverage_score)
  revision = 2
  await service.evaluate('s', 2, { id: 'job', lease_owner: 'worker' })
  assert.equal(comparisons, 2)
})

test('full byte-identical reference and submission images receive exact 100 coverage', async () => {
  let published, comparisons = 0
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 80, reference_revision: 1 }])
      if (table === 'reference_analysis_pages') return query([{ transcription: 'Mẫu', uncertain_content: [] }])
      if (table === 'reference_files') return query([{ id: 'r', storage_path: 'ref.png' }])
      if (table === 'submission_files') return query([{ id: 'f', storage_path: 'student.png', mime_type: 'image/png', page_order: 1 }])
      if (table === 'submission_analysis_pages') return { ...query([]), upsert() { return Promise.resolve({ error: null }) } }
      if (table === 'ai_evaluations') return { upsert() { return { select() { return { async single() { return { data: { id: 'e' }, error: null } } } } } } }
      throw new Error(table)
    },
    async rpc(_name, args) { published = args.result; return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({ adminClient,
    resultCache: { async find() { return null }, async save(_key, value) { return value } },
    storageService: { async downloadPrivateImage() { return Buffer.from('same-image') } },
    provider: {
      async transcribePage() { return { transcription: 'Mẫu', uncertain_content: [] } },
      async evaluateTranscriptions() { comparisons++; throw new Error('should use exact image rule') },
    },
  })
  assert.equal(await service.evaluate('s', 1, { id: 'job', lease_owner: 'worker' }), true)
  assert.equal(comparisons, 0)
  assert.doesNotMatch(published.note ?? '', /nhiều trang/)
  assert.equal(published.coverage_score, 100)
  assert.equal(published.final_status, 'COMPLETED')
})

test('all unreadable student pages fail without publishing a result', async () => {
  let publications = 0
  const adminClient = {
    from(table) {
      if (table === 'submissions') return query([{ id: 's', assignment_id: 'a' }])
      if (table === 'assignments') return query([{ id: 'a', title: 'Địa lí', coverage_threshold: 60, reference_revision: 1 }])
      if (table === 'reference_analysis_pages') return query([{ transcription: 'Mẫu', uncertain_content: [] }])
      if (table === 'submission_files') return query([{ id: 'f', storage_path: 'bad.png', mime_type: 'image/png', page_order: 1 }])
      if (table === 'submission_analysis_pages') return query([])
      throw new Error(table)
    },
    async rpc() { publications++; return { data: true, error: null } },
  }
  const service = createBackgroundEvaluationService({ adminClient, logger: { error() {} },
    storageService: { async downloadPrivateImage() { throw new Error('unreadable') } }, provider: {} })
  await assert.rejects(service.evaluate('s', 1, { id: 'job', lease_owner: 'worker' }),
    error => error.code === 'AI_ALL_PAGES_UNREADABLE')
  assert.equal(publications, 0)
})

test('legacy one-page feedback loses only the incorrect multi-page diagnostic', () => {
  const message = 'Cần xem lại ảnh gốc.'
  assert.equal(evaluationNote(MULTI_PAGE_NOTE, 1), null)
  assert.equal(evaluationNote(message + ' ' + MULTI_PAGE_NOTE, 1), message)
  assert.equal(evaluationNote(MULTI_PAGE_NOTE, 2), MULTI_PAGE_NOTE)
})
