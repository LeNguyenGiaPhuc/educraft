import { createVisualSignature, isSuspectedDuplicate, signatureDistance } from './duplicateCandidateService.js'
import { parseDuplicateComparison, DUPLICATE_PROMPT_VERSION } from '../ai-evaluations/aiEvaluationSchema.js'
import { STUDENT_SUBMISSIONS_BUCKET } from '../storage/storageService.js'

function data(result) {
  if (result.error) throw result.error
  return result.data ?? []
}

export function createDuplicateReviewService({
  adminClient, storageService, provider, submissionService,
  usageRecorder = { async record() {} }, logger = console,
}) {
  async function allRows(table, columns, column, value) {
    const rows = []
    for (let start = 0; ; start += 500) {
      const page = data(await adminClient.from(table).select(columns).eq(column, value).range(start, start + 499))
      rows.push(...page)
      if (page.length < 500) break
    }
    return rows
  }

  async function image(file) {
    return {
      buffer: await storageService.downloadPrivateImage({
        client: adminClient, bucket: STUDENT_SUBMISSIONS_BUCKET, path: file.storage_path,
      }),
      mimeType: file.mime_type,
    }
  }

  async function check(submissionId) {
    const submission = data(await adminClient.from('submissions')
      .select('id,assignment_id,student_id').eq('id', submissionId).maybeSingle())
    if (!submission?.id) return false
    const submissions = await allRows('submissions', 'id,student_id', 'assignment_id', submission.assignment_id)
    const files = []
    for (let start = 0; start < submissions.length; start += 100) {
      const ids = submissions.slice(start, start + 100).map(row => row.id)
      for (let offset = 0; ; offset += 500) {
        const page = data(await adminClient.from('submission_files')
          .select('id,submission_id,storage_path,mime_type,page_order')
          .in('submission_id', ids).range(offset, offset + 499))
        files.push(...page)
        if (page.length < 500) break
      }
    }
    const own = files.filter(file => file.submission_id === submissionId)
    if (own.length < 1) return true
    const signatures = await allRows('duplicate_page_signatures', 'submission_file_id,visual_signature', 'assignment_id', submission.assignment_id)
    const byId = new Map(signatures.map(row => [row.submission_file_id, row.visual_signature]))
    for (const file of files) {
      if (byId.has(file.id)) continue
      try {
        const signature = await createVisualSignature((await image(file)).buffer)
        data(await adminClient.from('duplicate_page_signatures').upsert({
          submission_file_id: file.id, assignment_id: submission.assignment_id,
          visual_signature: signature,
        }))
        byId.set(file.id, signature)
      } catch (error) {
        logger.error({ event: 'duplicate_signature_failed', fileId: file.id, code: error?.code })
      }
    }
    const imageCache = new Map()
    async function cachedImage(file) {
      if (!imageCache.has(file.id)) imageCache.set(file.id, await image(file))
      return imageCache.get(file.id)
    }
    for (const other of submissions) {
      if (other.id === submissionId || other.student_id === submission.student_id) continue
      const otherFiles = files.filter(file => file.submission_id === other.id)
      if (otherFiles.length < 1) continue
      const pairs = []
      for (const first of own) for (const second of otherFiles) {
        if (!byId.has(first.id) || !byId.has(second.id)) continue
        const distance = signatureDistance(byId.get(first.id), byId.get(second.id))
        if (distance <= 28) pairs.push({ first, second, distance })
      }
      pairs.sort((a, b) => a.distance - b.distance)
      const usedFirst = new Set(), usedSecond = new Set(), candidates = []
      for (const pair of pairs) {
        if (usedFirst.has(pair.first.id) || usedSecond.has(pair.second.id)) continue
        usedFirst.add(pair.first.id); usedSecond.add(pair.second.id); candidates.push(pair)
      }
      if (!isSuspectedDuplicate(own.length, otherFiles.length, candidates)) continue
      const matches = []
      let inconclusive = false
      for (const pair of candidates) {
        const interactions = []
        try {
          const result = parseDuplicateComparison(await provider.compareHandwrittenPages({
            firstImage: await cachedImage(pair.first), secondImage: await cachedImage(pair.second),
          }, { onInteraction: interaction => interactions.push(interaction) }))
          if (result.visually_same_work && result.confidence >= 0.8) matches.push({
            first: pair.first.id, second: pair.second.id,
            evidence: result.evidence, confidence: result.confidence,
          })
        } catch (error) {
          inconclusive = true
          logger.error({ event: 'duplicate_visual_check_failed', submissionId, otherId: other.id, code: error?.code })
        } finally {
          await usageRecorder.record({ submissionId, interactions })
        }
      }
      const suspected = isSuspectedDuplicate(own.length, otherFiles.length, matches)
      const canonical = [submissionId, other.id].sort()
      const orderedMatches = canonical[0] === submissionId ? matches : matches.map(match => ({
        first: match.second, second: match.first,
        evidence: match.evidence, confidence: match.confidence,
      }))
      data(await adminClient.from('duplicate_checks').upsert({
        assignment_id: submission.assignment_id,
        first_submission_id: canonical[0], second_submission_id: canonical[1],
        status: suspected ? 'SUSPECTED' : inconclusive ? 'INCONCLUSIVE' : 'NOT_SUSPECTED',
        matching_pages: orderedMatches, method_version: DUPLICATE_PROMPT_VERSION,
        checked_at: new Date().toISOString(),
      }, { onConflict: 'first_submission_id,second_submission_id' }))
    }
    return true
  }

  async function getTeacherEvidence(auth, submissionId) {
    const selected = await submissionService.getSubmission(auth, submissionId)
    const checks = data(await adminClient.from('duplicate_checks')
      .select('first_submission_id,second_submission_id,status,matching_pages,checked_at')
      .eq('assignment_id', selected.assignment_id)
      .eq('status', 'SUSPECTED')
      .or(`first_submission_id.eq.${submissionId},second_submission_id.eq.${submissionId}`))
    const pairs = []
    for (const check of checks) {
      const selectedFirst = check.first_submission_id === submissionId
      const otherId = selectedFirst ? check.second_submission_id : check.first_submission_id
      const ids = check.matching_pages.flatMap(pair => [pair.first, pair.second])
      if (!ids.length) continue
      const files = data(await adminClient.from('submission_files')
        .select('id,submission_id,storage_path,page_order,submission:submissions!submission_files_submission_id_fkey(assignment_id,student_id,attempt_number,student:profiles!submissions_student_id_fkey(full_name))')
        .in('id', ids))
      const other = files.find(file => file.submission_id === otherId)?.submission
      if (!other || other.assignment_id !== selected.assignment_id || other.student_id === selected.student_id) continue
      const byId = new Map(files.map(file => [file.id, file]))
      const evidence = []
      for (const pair of check.matching_pages) {
        const first = byId.get(pair.first), second = byId.get(pair.second)
        if (first?.submission_id !== check.first_submission_id || second?.submission_id !== check.second_submission_id) continue
        const pages = selectedFirst ? [first, second] : [second, first]
        const [first_url, second_url] = await Promise.all(pages.map(page => storageService.createSignedUrl({
          client: adminClient, bucket: STUDENT_SUBMISSIONS_BUCKET, path: page.storage_path,
        })))
        evidence.push({
          evidence: pair.evidence, confidence: pair.confidence, first_url, second_url,
          first_page: pages[0].page_order, second_page: pages[1].page_order,
        })
      }
      if (evidence.length) pairs.push({
        other_submission_id: otherId,
        other_student_name: other.student?.full_name ?? 'Học sinh khác',
        other_attempt_number: other.attempt_number,
        evidence,
      })
    }
    return pairs
  }

  return { check, getTeacherEvidence }
}
