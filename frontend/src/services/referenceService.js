import { apiClient } from './apiClient.js'
import { uploadImage } from './imageUpload.js'
import { pathSegment } from './serviceUtils.js'

export function createReferenceService({ api = apiClient } = {}) {
  return {
    listReferences(assignmentId) {
      return api.get(`/api/assignments/${pathSegment(assignmentId)}/references`)
    },

    uploadReference(assignmentId, file, fileName) {
      return uploadImage(api, '/api/assignments/' + pathSegment(assignmentId) + '/references', file, fileName)
    },

    replaceReference(assignmentId, referenceId, file, fileName) {
      const collection = '/api/assignments/' + pathSegment(assignmentId) + '/references'
      return uploadImage(api, collection + '/' + pathSegment(referenceId), file, fileName, { method: 'PUT', collection })
    },

    async deleteReference(assignmentId, referenceId) {
      const collection = '/api/assignments/' + pathSegment(assignmentId) + '/references'
      try {
        return await api.delete(collection + '/' + pathSegment(referenceId))
      } catch (error) {
        // A proxy can drop the response after commit. Confirm the deletion without repeating it.
        if (error?.code !== 'NETWORK_ERROR') throw error
        const remaining = await api.get(collection)
        if (!Array.isArray(remaining) || remaining.some(item => item.id === referenceId)) throw error
      }
    },
  }
}

export const referenceService = createReferenceService()
