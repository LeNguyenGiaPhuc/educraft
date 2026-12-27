export const MULTI_PAGE_NOTE = 'Bài nhiều trang được đối chiếu từng phần; giáo viên nên xem lại kết quả tổng hợp.'

// Cached and previously published results may still contain the old diagnostic.
export function evaluationNote(note, pageCount) {
  if (pageCount !== 1 || !note?.includes(MULTI_PAGE_NOTE)) return note
  return note.replace(MULTI_PAGE_NOTE, '').trim() || null
}
