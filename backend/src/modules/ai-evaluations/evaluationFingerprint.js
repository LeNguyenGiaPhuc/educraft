import { createHash } from 'node:crypto'

import { AI_PROMPT_VERSION, CHECKER_PROMPT_VERSION } from './aiEvaluationSchema.js'

export function createOrderedImageHasher() {
  const hash = createHash('sha256')
  let count = 0
  return {
    update(image) {
      const bytes = Buffer.from(image)
      const size = Buffer.alloc(8)
      size.writeBigUInt64BE(BigInt(bytes.length))
      hash.update(size).update(bytes)
      count++
    },
    finish() { return { digest: hash.digest('hex'), count } },
  }
}

export function evaluationFingerprintFromDigests({ referenceDigest, studentDigest, referenceCount, studentCount,
  referenceRevision, modelName, assignmentScope, promptVersion = AI_PROMPT_VERSION,
  checkerVersion = CHECKER_PROMPT_VERSION }) {
  const fingerprint = createHash('sha256').update(JSON.stringify({
    referenceDigest, studentDigest, referenceRevision, modelName, assignmentScope, promptVersion, checkerVersion,
  })).digest('hex')
  return {
    fingerprint,
    exactMatch: referenceCount === studentCount && referenceCount > 0 && referenceDigest === studentDigest,
  }
}

export function evaluationFingerprint({ referenceImages, studentImages, ...context }) {
  const references = createOrderedImageHasher()
  const students = createOrderedImageHasher()
  for (const image of referenceImages) references.update(image)
  for (const image of studentImages) students.update(image)
  const reference = references.finish()
  const student = students.finish()
  return evaluationFingerprintFromDigests({
    referenceDigest: reference.digest, studentDigest: student.digest,
    referenceCount: reference.count, studentCount: student.count, ...context,
  })
}
