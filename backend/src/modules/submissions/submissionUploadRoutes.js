import { Router } from 'express'

import { sendData } from '../../common/response.js'
import { requireRole } from '../../middleware/authorize.js'
import { validate } from '../../middleware/validate.js'
import {
  completeUploadSchema,
  submissionParamsSchema,
  uploadPageSchema,
  uploadSessionParamsSchema,
} from './submissionValidators.js'

export function createSubmissionUploadRouter({ service, authenticate, imageUpload }) {
  const router = Router()
  const student = requireRole('STUDENT')

  router.post('/assignments/:assignmentId/submission-uploads',
    authenticate, student, validate(submissionParamsSchema),
    async (request, response) => {
      const result = await service.start(request.auth, request.validated.params.assignmentId)
      return sendData(response, result, 201)
    })

  router.post('/submission-uploads/:uploadId/files',
    authenticate, student, validate(uploadSessionParamsSchema), imageUpload,
    validate(uploadPageSchema),
    async (request, response) => {
      const result = await service.addFile(
        request.auth, request.params.uploadId, request.file, request.validated.body.client_file_key,
      )
      return sendData(response, result, 201)
    })

  router.get('/submission-uploads/:uploadId',
    authenticate, student, validate(uploadSessionParamsSchema),
    async (request, response) => {
      const result = await service.get(request.auth, request.validated.params.uploadId)
      return sendData(response, result)
    })

  router.post('/submission-uploads/:uploadId/complete',
    authenticate, student, validate(completeUploadSchema),
    async (request, response) => {
      const result = await service.complete(
        request.auth, request.validated.params.uploadId,
        request.validated.body.ordered_file_ids,
      )
      return sendData(response, result, 201)
    })

  return router
}
