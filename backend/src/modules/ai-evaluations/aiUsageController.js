import { sendData } from '../../common/response.js'

export function createAiUsageController({ aiUsageService }) {
  return {
    async getFilterOptions(request, response) {
      return sendData(response, await aiUsageService.getFilterOptions(request.auth))
    },
    async getSummary(request, response) {
      const summary = await aiUsageService.getSummary(request.auth, request.query)
      return sendData(response, summary)
    },
  }
}
