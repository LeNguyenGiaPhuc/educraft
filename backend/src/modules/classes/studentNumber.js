const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })

export function canonicalStudentNumber(value) {
  const text = String(value ?? '').trim()
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text
}

export function sortMembersByStudentNumber(rows = []) {
  return [...(rows ?? [])].sort((a, b) => collator.compare(a.student_number, b.student_number))
}
