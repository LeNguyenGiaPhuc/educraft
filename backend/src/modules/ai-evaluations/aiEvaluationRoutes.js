import { Router } from 'express'
import { AppError } from '../../common/errors.js'

import { requireRole } from '../../middleware/authorize.js'
import { validate } from '../../middleware/validate.js'
import { aiEvaluationParamsSchema } from './aiEvaluationValidators.js'

export function createAiEvaluationRouter({ controller, authenticate }) {
  const router = Router()

  router.use(authenticate, requireRole('TEACHER'))
  router.post(
    '/submissions/:submissionId/ai-evaluation',
    validate(aiEvaluationParamsSchema),
    () => { throw new AppError(409, 'AI_BACKGROUND_ONLY', 'AI chạy tự động sau khi học sinh nộp bài.') },
  )
  router.get(
    '/submissions/:submissionId/ai-evaluation',
    validate(aiEvaluationParamsSchema),
    controller.get,
  )

  return router
}
