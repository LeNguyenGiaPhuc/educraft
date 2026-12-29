import { apiClient } from './apiClient.js'

export function createAiUsageService({ api = apiClient } = {}) {
  const pending = new Map()
  return {
    getFilterOptions() { return api.get('/api/admin/ai-usage/options') },
    getSummary(filters = {}) {
      // Share concurrent loads, including StrictMode effect replay; allow later refreshes.
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value))
      const suffix = query.size ? `?${query}` : ''
      if (!pending.has(suffix)) pending.set(suffix, Promise.resolve()
        .then(() => api.get(`/api/admin/ai-usage${suffix}`))
        .finally(() => { pending.delete(suffix) }))
      return pending.get(suffix)
    },
  }
}

export const aiUsageService = createAiUsageService()
