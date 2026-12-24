import { AppError } from './errors.js'

// Restrict PostgREST filter syntax and quote the literal search pattern.
export function searchFilter(columns, value) {
  if (/[%,()*:"\\]/u.test(value) || value.length > 200) {
    throw new AppError(400, 'INVALID_SEARCH', 'Từ khóa tìm kiếm chứa ký tự không được phép.', { search: 'Từ khóa tìm kiếm chứa ký tự không được phép.' })
  }
  const literal = value.replaceAll('_', '\\_')
  return columns.map(column => `${column}.ilike."%${literal}%"`).join(',')
}
