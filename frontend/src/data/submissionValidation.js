const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ACCEPTED_FILE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']

export const FINAL_REVIEW_STATUSES = Object.freeze([
  'completed',
  'needs_completion',
  'requires_teacher_review',
])

const FINAL_REVIEW_STATUS_LABELS = Object.freeze({
  completed: 'Hoàn thành',
  needs_completion: 'Cần bổ sung',
  requires_teacher_review: 'Cần giáo viên xem lại',
})

export function getFinalReviewStatusLabel(status) {
  return FINAL_REVIEW_STATUS_LABELS[status] ?? FINAL_REVIEW_STATUS_LABELS.requires_teacher_review
}

export function validateSubmissionForm(form = {}) {
  const errors = {}
  const files = Array.isArray(form.files)
    ? form.files
    : form.fileName ? [{ name: form.fileName, size: form.fileSizeBytes }] : []

  if (files.length === 0) {
    errors.file = 'Chọn ảnh bài ghi để nộp.'
  } else {
    for (const file of files) {
      const fileName = String(file.name ?? '').trim().toLowerCase()
      const fileSizeBytes = Number(file.size)
      if (!ACCEPTED_FILE_EXTENSIONS.some((extension) => fileName.endsWith(extension))) {
        errors.file = 'Chỉ nhận file JPG, JPEG, PNG hoặc WebP.'
      } else if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
        errors.file = 'File bài ghi không hợp lệ.'
      } else if (fileSizeBytes > MAX_FILE_SIZE_BYTES) {
        errors.file = 'Kích thước file không được vượt quá 5 MB.'
      }
      if (errors.file) break
    }
  }

  return errors
}

export function validateReviewForm(form = {}) {
  const errors = {}
  const finalStatus = String(form.finalStatus ?? '').trim()
  const feedback = String(form.feedback ?? '').trim()

  if (!finalStatus) {
    errors.finalStatus = 'Chọn kết quả cuối cùng.'
  } else if (!FINAL_REVIEW_STATUSES.includes(finalStatus)) {
    errors.finalStatus = 'Kết quả cuối cùng không hợp lệ.'
  }

  if (!feedback) {
    errors.feedback = 'Nhập nhận xét cho học sinh.'
  }

  return errors
}
