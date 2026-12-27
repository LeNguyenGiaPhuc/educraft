import { Router } from 'express'

import { sendData } from '../../common/response.js'
import { requireRole } from '../../middleware/authorize.js'
import { validate } from '../../middleware/validate.js'
import {
  referenceAssignmentParamsSchema,
  referenceParamsSchema,
} from './referenceValidators.js'

export function createReferenceRouter({ controller, authenticate, imageUpload, stagedImages, assignmentService }) {
  const router = Router()
  const receive = stagedImages ? stagedImages.receive(imageUpload) : imageUpload

  router.post('/assignments/:assignmentId/references/upload-url',
    authenticate, requireRole('TEACHER'), validate(referenceAssignmentParamsSchema),
    async (request, response) => {
      await assignmentService.assertAssignmentWritable(request.auth, request.validated.params.assignmentId)
      return sendData(response, await stagedImages.sign(request))
    })

  router.get(
    '/assignments/:assignmentId/references',
    authenticate,
    requireRole('TEACHER'),
    validate(referenceAssignmentParamsSchema),
    controller.list,
  )
  router.post(
    '/assignments/:assignmentId/references',
    authenticate,
    requireRole('TEACHER'),
    validate(referenceAssignmentParamsSchema),
    receive,
    controller.create,
  )
  router.put(
    '/assignments/:assignmentId/references/:referenceId',
    authenticate,
    requireRole('TEACHER'),
    validate(referenceParamsSchema),
    receive,
    controller.replace,
  )
  router.delete(
    '/assignments/:assignmentId/references/:referenceId',
    authenticate,
    requireRole('TEACHER'),
    validate(referenceParamsSchema),
    controller.remove,
  )

  return router
}
