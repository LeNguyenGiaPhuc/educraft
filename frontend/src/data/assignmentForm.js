import { toCanonicalDeadline } from './assignmentDeadline.js'
import { validateAssignmentTitle } from './assignmentTitle.js'

export function validateAssignmentThreshold(value) {
  const threshold = String(value ?? '').trim()
  return threshold !== '' && Number.isInteger(Number(threshold))
    && Number(threshold) >= 0 && Number(threshold) <= 100
}

export function validateAssignmentForm(form = {}, classrooms = [], now = Date.now()) {
  const errors = {}
  const classId = String(form.classId ?? '').trim()
  const dueAt = String(form.dueAt ?? '').trim()
  const threshold = String(form.threshold ?? '').trim()

  const titleError = validateAssignmentTitle(form.title)
  if (titleError) errors.title = titleError

  if (!classrooms.some((classroom) => classroom.id === classId && classroom.status !== 'ARCHIVED')) {
    errors.classId = 'Chọn lớp học.'
  }

  if (!dueAt) {
    errors.dueAt = 'Chọn hạn nộp.'
  } else if (!toCanonicalDeadline(dueAt)) {
    errors.dueAt = 'Hạn nộp không hợp lệ.'
  } else if (Date.parse(toCanonicalDeadline(dueAt)) <= now) {
    errors.dueAt = 'Hạn nộp phải ở tương lai.'
  }

  if (!threshold) {
    errors.threshold = 'Nhập ngưỡng đạt.'
  } else if (!validateAssignmentThreshold(threshold)) {
    errors.threshold = 'Ngưỡng đạt phải từ 0 đến 100%.'
  }

  return errors
}
