import { MULTI_PAGE_NOTE, evaluationNote } from './evaluationNote.js'
import { AppError } from '../../common/errors.js'
import { createOrderedImageHasher, evaluationFingerprintFromDigests } from './evaluationFingerprint.js'
import { parseCheckerResult, parseProviderResult, CHECKER_PROMPT_VERSION } from './aiEvaluationSchema.js'
import { applyCoveragePolicy } from './coveragePolicy.js'
import { REFERENCE_MATERIALS_BUCKET, STUDENT_SUBMISSIONS_BUCKET } from '../storage/storageService.js'

function requireData(result) {
  if (result.error) throw result.error
  return result.data
}

function splitPages(pages, size = 3800) {
  return pages.flatMap(page => {
    const parts = []
    for (let start = 0; start < page.length; start += size) parts.push(page.slice(start, start + size))
    return parts
  })
}

async function compareTranscriptions({ provider, input, onInteraction }) {
  const referenceText = input.referencePages.join('\n\n')
  const studentText = input.studentPages.join('\n\n')
  const referenceChunks = splitPages(input.referencePages)
  const studentChunks = splitPages(input.studentPages)
  if (!referenceChunks.length || !studentChunks.length) {
    throw new AppError(502, 'AI_EMPTY_TRANSCRIPTION', 'Không có nội dung đọc được để đối chiếu.')
  }
  const compare = (referenceTranscription, studentTranscription) => provider.evaluateTranscriptions({
    assignmentTitle: input.assignmentTitle,
    coverageThreshold: input.coverageThreshold,
    referenceTranscription, studentTranscription,
    uncertainContent: input.uncertainContent.slice(0, 50),
  }, { onInteraction })
  if (referenceText.length + studentText.length <= 8000) {
    return { result: parseProviderResult(await compare(referenceText, studentText)), checkerInputs: null }
  }

  const bestResults = []
  for (const reference of referenceChunks) {
    let best = null
    for (const student of studentChunks) {
      const value = parseProviderResult(await compare(reference, student))
      if (!best || value.coverage_score > best.coverage_score) best = value
      if (best.coverage_score === 100) break
    }
    bestResults.push({ weight: reference.length, value: best })
  }
  const totalWeight = bestResults.reduce((total, entry) => total + entry.weight, 0)
  const score = Math.round(bestResults.reduce((total, entry) => total + entry.weight * entry.value.coverage_score, 0)
    / totalWeight * 100) / 100
  const exemplar = bestResults[0].value
  const combined = {
    ...exemplar,
    coverage_score: score,
    confidence: Math.min(...bestResults.map(entry => entry.value.confidence)),
    feedback_draft: bestResults.map(entry => entry.value.feedback_draft).join(' ').slice(0, 2000),
    missing_content: [...new Set(bestResults.flatMap(entry => entry.value.missing_content))].slice(0, 20),
    reference_transcription: input.referencePages.join('\n\n').slice(0, 30000),
    student_transcription: input.studentPages.join('\n\n').slice(0, 30000),
    uncertain_content: input.uncertainContent.slice(0, 50),
    latency_ms: bestResults.reduce((total, entry) => total + entry.value.latency_ms, 0),
  }
  return { result: parseProviderResult(combined), checkerInputs: bestResults.map(entry => entry.value) }
}

export function createBackgroundEvaluationService({
  adminClient, storageService, provider, usageRecorder = { async record() {} }, logger = console,
  resultCache = null, modelName = 'unknown',
}) {
  async function readAssignment(id) {
    return requireData(await adminClient.from('assignments')
      .select('id,title,coverage_threshold,reference_revision').eq('id', id).maybeSingle())
  }

  async function download(bucket, path) {
    return storageService.downloadPrivateImage({ client: adminClient, bucket, path })
  }

  async function prepare(assignmentId, revision) {
    const assignment = await readAssignment(assignmentId)
    if (!assignment || assignment.reference_revision !== revision) return false
    const files = requireData(await adminClient.from('reference_files')
      .select('id,storage_path,mime_type,created_at').eq('assignment_id', assignmentId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })) ?? []
    if (!files.length) throw new AppError(422, 'AI_REFERENCE_REQUIRED', 'Chưa có bài mẫu để phân tích.')
    const saved = requireData(await adminClient.from('reference_analysis_pages')
      .select('reference_file_id').eq('assignment_id', assignmentId).eq('reference_revision', revision)) ?? []
    const readyIds = new Set(saved.map(page => page.reference_file_id))
    for (const [index, file] of files.entries()) {
      if (readyIds.has(file.id)) continue
      const buffer = await download(REFERENCE_MATERIALS_BUCKET, file.storage_path)
      const interactions = []
      let result
      try {
        result = await provider.transcribePage({ buffer, mimeType: file.mime_type, order: index + 1 },
          'reference', interaction => interactions.push(interaction), true)
      } finally {
        await usageRecorder.record({ submissionId: null, interactions })
      }
      if (!result?.transcription?.trim()) throw new AppError(502, 'AI_REFERENCE_UNREADABLE', 'AI không đọc được bài mẫu.')
      requireData(await adminClient.from('reference_analysis_pages').upsert({
        assignment_id: assignmentId, reference_revision: revision, reference_file_id: file.id,
        page_order: index + 1, transcription: result.transcription,
        uncertain_content: result.uncertain_content ?? [], model_name: result.model_name ?? null,
      }, { onConflict: 'assignment_id,reference_revision,reference_file_id' }))
    }
    if ((await readAssignment(assignmentId))?.reference_revision !== revision) return false
    return true
  }

  async function evaluate(submissionId, revision, job) {
    const submission = requireData(await adminClient.from('submissions')
      .select('id,assignment_id').eq('id', submissionId).maybeSingle())
    if (!submission) return false
    const assignment = await readAssignment(submission.assignment_id)
    if (!assignment || assignment.reference_revision !== revision) return false
    const references = requireData(await adminClient.from('reference_analysis_pages')
      .select('transcription,uncertain_content').eq('assignment_id', assignment.id)
      .eq('reference_revision', revision).order('page_order', { ascending: true })) ?? []
    if (!references.length) throw new AppError(422, 'AI_REFERENCE_NOT_READY', 'Bài mẫu chưa được phân tích.')
    const files = requireData(await adminClient.from('submission_files')
      .select('id,storage_path,mime_type,page_order').eq('submission_id', submissionId)
      .order('page_order', { ascending: true })) ?? []
    if (!files.length) throw new AppError(422, 'AI_SUBMISSION_IMAGE_REQUIRED', 'Bài nộp chưa có ảnh.')

    async function saveAndPublish(evaluated, checker, note, interactions = []) {
      const saved = requireData(await adminClient.from('ai_evaluations').upsert({
        submission_id: submissionId, ...evaluated,
        checker_status: checker?.status ?? null, checker_summary: checker?.summary ?? null,
        checker_findings: checker?.findings ?? [], checker_prompt_version: checker ? CHECKER_PROMPT_VERSION : null,
      }, { onConflict: 'submission_id' }).select('id').single())
      try { await usageRecorder.record({ submissionId, evaluationId: saved?.id, interactions }) }
      catch (error) { logger.error({ event: 'ai_usage_log_failed', submissionId, code: error?.code }) }
      const published = requireData(await adminClient.rpc('publish_ai_result', {
        target_job_id: job.id, worker_id: job.lease_owner,
        target_submission_id: submissionId, target_revision: revision,
        result: {
          coverage_score: evaluated.coverage_score,
          final_status: evaluated.suggested_status,
          feedback: evaluated.feedback_draft,
          note: evaluationNote(note, files.length),
        },
      }))
      return published === true
    }

    let fingerprint = null
    let exactMatch = false
    if (resultCache) {
      try {
        const referenceFiles = requireData(await adminClient.from('reference_files')
          .select('id,storage_path').eq('assignment_id', assignment.id)
          .order('created_at', { ascending: true }).order('id', { ascending: true })) ?? []
        const referenceHasher = createOrderedImageHasher()
        const studentHasher = createOrderedImageHasher()
        for (const file of referenceFiles) referenceHasher.update(await download(REFERENCE_MATERIALS_BUCKET, file.storage_path))
        for (const file of files) studentHasher.update(await download(STUDENT_SUBMISSIONS_BUCKET, file.storage_path))
        const reference = referenceHasher.finish()
        const student = studentHasher.finish()
        ;({ fingerprint, exactMatch } = evaluationFingerprintFromDigests({
          referenceDigest: reference.digest, studentDigest: student.digest,
          referenceCount: reference.count, studentCount: student.count,
          referenceRevision: revision, modelName,
          assignmentScope: { id: assignment.id, title: assignment.title, threshold: assignment.coverage_threshold },
        }))
        const cached = await resultCache.find(fingerprint)
        if (cached) return saveAndPublish(cached.evaluated, cached.checker, cached.note)
      } catch (error) {
        fingerprint = null
        exactMatch = false
        logger.error({ event: 'ai_result_cache_unavailable', submissionId, code: error?.code })
      }
    }

    const interactions = []
    const transcriptions = []
    const uncertain = []
    const previous = requireData(await adminClient.from('submission_analysis_pages')
      .select('submission_file_id,transcription,uncertain_content')
      .eq('submission_id', submissionId)) ?? []
    const priorPages = new Map(previous.map(page => [page.submission_file_id, page]))
    let unreadable = 0
    for (const file of files) {
      try {
        let page = priorPages.get(file.id)
        if (!page) {
          const buffer = await download(STUDENT_SUBMISSIONS_BUCKET, file.storage_path)
          page = await provider.transcribePage({ buffer, mimeType: file.mime_type, order: file.page_order },
            'submission', interaction => interactions.push(interaction), true)
          requireData(await adminClient.from('submission_analysis_pages').upsert({
            submission_id: submissionId,
            submission_file_id: file.id, page_order: file.page_order,
            transcription: page.transcription, uncertain_content: page.uncertain_content ?? [],
          }, { onConflict: 'submission_id,submission_file_id' }))
        }
        if (!page?.transcription?.trim()) throw new Error('Empty transcription')
        transcriptions.push(page.transcription)
        uncertain.push(...(page.uncertain_content ?? []))
      } catch (error) {
        unreadable++
        logger.error({ event: 'ai_student_page_unreadable', submissionId, pageOrder: file.page_order, code: error?.code })
      }
    }
    if (!transcriptions.length) {
      await usageRecorder.record({ submissionId, interactions })
      throw new AppError(502, 'AI_ALL_PAGES_UNREADABLE', 'AI không đọc được ảnh nào của bài nộp.')
    }
    const input = {
      assignmentTitle: assignment.title,
      coverageThreshold: assignment.coverage_threshold,
      referencePages: references.map(page => page.transcription),
      studentPages: transcriptions,
      uncertainContent: [...references.flatMap(page => page.uncertain_content ?? []), ...uncertain],
    }
    let comparison
    try {
      comparison = exactMatch
        ? { result: {
          coverage_score: 100, confidence: 1, suggested_status: 'COMPLETED',
          missing_content: [], feedback_draft: 'Bài nộp trùng khớp toàn bộ ảnh bài mẫu.',
          reference_transcription: input.referencePages.join('\n\n'),
          student_transcription: input.studentPages.join('\n\n'),
          uncertain_content: input.uncertainContent,
          provider: 'exact-image-match', model_name: modelName, model_version: modelName,
          prompt_version: 'exact-image-match-v1', latency_ms: 0,
        }, checkerInputs: [] }
        : await compareTranscriptions({
          provider, input, onInteraction: interaction => interactions.push(interaction),
        })
    } catch (error) {
      await usageRecorder.record({ submissionId, interactions })
      throw error
    }
    const evaluated = applyCoveragePolicy(comparison.result, assignment.coverage_threshold)
    let checker = null
    let checkerFailed = false
    const checked = []
    for (const candidate of comparison.checkerInputs ?? [evaluated]) {
      try {
        checked.push(parseCheckerResult(await provider.check(candidate, {
          onInteraction: interaction => interactions.push(interaction),
        })))
      } catch (error) {
        checkerFailed = true
        logger.error({ event: 'ai_background_checker_failed', submissionId, code: error?.code })
      }
    }
    if (checked.length) checker = {
      status: checked.some(item => item.status !== 'PASSED') || checkerFailed ? 'NEEDS_TEACHER_REVIEW' : 'PASSED',
      summary: checked.map(item => item.summary).join(' ').slice(0, 1000),
      findings: checked.flatMap(item => item.findings).slice(0, 20),
    }
    const notes = []
    if (unreadable) notes.push(`${unreadable}/${files.length} trang chưa đọc được; cần xem ảnh gốc.`)
    if (checkerFailed) notes.push('Bước kiểm tra chéo chưa hoàn tất; nên xem lại.')
    if (files.length > 1 && comparison.checkerInputs?.length) notes.push(MULTI_PAGE_NOTE)
    else if (checker?.status && checker.status !== 'PASSED') notes.push('Kiểm tra chéo đề nghị giáo viên xem lại.')
    const payload = { evaluated, checker, note: notes.join(' ') }
    let canonical = payload
    if (fingerprint && !checkerFailed) {
      try { canonical = await resultCache.save(fingerprint, payload) }
      catch (error) { logger.error({ event: 'ai_result_cache_save_failed', submissionId, code: error?.code }) }
    }
    return saveAndPublish(canonical.evaluated, canonical.checker, canonical.note, interactions)
  }

  return { prepare, evaluate }
}
