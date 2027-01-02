import { apiClient, ApiError } from './apiClient.js'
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
      let networkError
      try {
        const receipt = await api.delete(collection + '/' + pathSegment(referenceId))
        if (receipt?.deleted === true && receipt.referenceId === referenceId) return
      } catch (error) {
        if (error?.code !== 'NETWORK_ERROR') throw error
        networkError = error
      }

      // A dropped response or a legacy 204 needs confirmation, never another DELETE.
      const remaining = await api.get(collection)
      if (!Array.isArray(remaining) || remaining.some(item => !item?.id || item.id === referenceId)) {
        throw networkError ?? new ApiError({
          code: 'DELETE_UNCONFIRMED',
          message: 'Chưa thể xác nhận đã xóa bài mẫu. Vui lòng tải lại danh sách.',
        })
      }
    },
  }
}

export const referenceService = createReferenceService()
