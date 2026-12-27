import { uploadImage } from './imageUpload.js'
import { apiClient } from './apiClient.js'
import { createFileFormData, pathSegment } from './serviceUtils.js'

export function createSubmissionService({ api = apiClient } = {}) {
  return {
    createSubmission(assignmentId, file, fileName) {
      const formData = createFileFormData(file, fileName)
      return api.upload(`/api/assignments/${pathSegment(assignmentId)}/submissions`, formData)
    },

    startUpload(assignmentId) {
      return api.post(`/api/assignments/${pathSegment(assignmentId)}/submission-uploads`, {})
    },

    uploadPage(uploadId, file, clientFileKey, fileName = file.name) {
      return uploadImage(api, '/api/submission-uploads/' + pathSegment(uploadId) + '/files', file, fileName, {
        fields: { client_file_key: clientFileKey },
      })
    },

    getUpload(uploadId) {
      return api.get(`/api/submission-uploads/${pathSegment(uploadId)}`)
    },

    completeUpload(uploadId, orderedFileIds) {
      return api.post(`/api/submission-uploads/${pathSegment(uploadId)}/complete`, {
        ordered_file_ids: orderedFileIds,
      })
    },

    listMySubmissions(assignmentId) {
      return api.get(`/api/assignments/${pathSegment(assignmentId)}/my-submissions`)
    },

    listSubmissions(assignmentId) {
      return api.get(`/api/assignments/${pathSegment(assignmentId)}/submissions`)
    },

    getSubmission(submissionId) {
      return api.get(`/api/submissions/${pathSegment(submissionId)}`)
    },
    getDuplicateEvidence(submissionId) {
      return api.get(`/api/submissions/${pathSegment(submissionId)}/duplicate-evidence`)
    },

    finalizeSubmission(submissionId, input) {
      return api.patch(`/api/submissions/${pathSegment(submissionId)}/review`, input)
    },
    correctResult(submissionId, input) {
      return api.patch(`/api/submissions/${pathSegment(submissionId)}/result`, input)
    },
    createManualResult(submissionId, input) {
      return api.post(`/api/submissions/${pathSegment(submissionId)}/result`, input)
    },
  }
}

export const submissionService = createSubmissionService()
