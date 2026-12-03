import { Router } from 'express'
import { requireRole } from '../../middleware/authorize.js'
import { validate } from '../../middleware/validate.js'
import { sendData } from '../../common/response.js'
import { submissionDetailParamsSchema } from './submissionValidators.js'

export function createDuplicateRouter({ service, authenticate }) {
  const router = Router()
  router.get('/submissions/:submissionId/duplicate-evidence',
    authenticate, requireRole('TEACHER'), validate(submissionDetailParamsSchema),
    async (request, response) => sendData(response, await service.getTeacherEvidence(
      request.auth, request.validated.params.submissionId,
    )))
  return router
}
