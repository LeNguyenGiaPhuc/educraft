const EMAIL_PATTERN = /^[^\s@.]+(?:\.[^\s@.]+)*@[^\s@.]+(?:\.[^\s@.]+)+$/

function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function findColumn(headers, aliases) {
  return headers.findIndex((header) => aliases.includes(normalizeHeader(header)))
}

export function parseStudentRows(rows = [], firstRow = 1) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'File Excel không có dữ liệu.' }],
    }
  }

  const headerIndex = rows.findIndex(row => row.some(cell => String(cell ?? '').trim()))
  if (headerIndex < 0) return { rows: [], errors: [{ rowNumber: firstRow, message: 'File Excel không có dữ liệu.' }] }
  const headerNumber = firstRow + headerIndex
  const headerRow = rows[headerIndex]
  const dataRows = rows.slice(headerIndex + 1)
  const numberColumn = findColumn(headerRow, [
    'stt',
    'so thu tu',
    'number',
    'no',
  ])
  const nameColumn = findColumn(headerRow, [
    'ho va ten',
    'ho ten',
    'full name',
    'name',
  ])
  const emailColumn = findColumn(headerRow, ['email', 'e mail'])

  const headerErrors = []
  if (nameColumn === -1) {
    headerErrors.push({ rowNumber: headerNumber, message: 'File phải có cột Họ và tên.' })
  }

  if (numberColumn === -1) {
    headerErrors.push({ rowNumber: headerNumber, message: 'File phải có cột STT.' })
  }
  if (emailColumn === -1) headerErrors.push({ rowNumber: headerNumber, message: 'File phải có cột Email.' })

  if (headerErrors.length > 0) {
    return { rows: [], errors: headerErrors }
  }

  const parsedRows = dataRows.map((row, index) => ({
    studentNumber: row[numberColumn],
    name: row[nameColumn],
    email: row[emailColumn],
    rowNumber: headerNumber + index + 1,
  }))
  return validateRosterRows(parsedRows)
}

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase()
}

function normalizeStudentNumber(value) {
  const normalized = String(value ?? '').trim()

  if (!/^\d+$/.test(normalized)) {
    return normalized
  }

  return normalized.replace(/^0+(?=\d)/, '')
}

function validateRosterRows(rows = []) {
  const normalizedRows = []
  const invalidRows = []
  const errors = []
  const seenNumbers = new Set()
  const seenEmails = new Set()

  rows.forEach((row, index) => {
    const studentNumber = normalizeStudentNumber(row.studentNumber)
    const name = String(row.name ?? '').trim()
    const email = normalizeEmail(row.email)
    const rowNumber = Number(row.rowNumber) || index + 2

    if (!studentNumber && !name && !email) {
      return
    }

    const rowErrors = []
    const numberKey = normalizeStudentNumber(studentNumber)

    if (!studentNumber) {
      rowErrors.push('STT là bắt buộc.')
    } else if (!/^\d+$/.test(studentNumber) || Number(studentNumber) < 1) {
      rowErrors.push('STT phải là số nguyên dương.')
    } else if (studentNumber.length > 20) {
      rowErrors.push('STT không được vượt quá 20 ký tự.')
    } else if (seenNumbers.has(numberKey)) {
      rowErrors.push(`STT ${studentNumber} bị trùng trong file.`)
    }

    if (!name) {
      rowErrors.push('Họ và tên là bắt buộc.')
    } else if (name.length > 120) {
      rowErrors.push('Họ và tên không được vượt quá 120 ký tự.')
    } else if (/^[=+@-]/.test(name)) {
      rowErrors.push('Họ và tên không được bắt đầu bằng công thức Excel.')
    }

    if (!email) {
      rowErrors.push('Email là bắt buộc.')
    } else if (!EMAIL_PATTERN.test(email) || email.includes('..')) {
      rowErrors.push('Email không hợp lệ.')
    } else if (seenEmails.has(email)) {
      rowErrors.push(`Email ${email} bị trùng trong file.`)
    }

    if (rowErrors.length > 0) {
      invalidRows.push({ studentNumber, name, email, rowNumber })
      rowErrors.forEach((message) => errors.push({ rowNumber, message }))
      return
    }

    seenNumbers.add(numberKey)
    seenEmails.add(email)
    normalizedRows.push({ studentNumber, name, email, rowNumber })
  })

  if (normalizedRows.length + invalidRows.length > 100) {
    errors.push({ rowNumber: 1, message: 'Mỗi lần chỉ được import tối đa 100 học sinh.' })
  }
  return { rows: normalizedRows, errors, ...(invalidRows.length ? { invalidRows } : {}) }
}

export function planRosterImport(rows, students = []) {
  const memberEmails = new Set(students.map((student) => String(student.email ?? '').trim().toLowerCase()))
  const usedNumbers = new Set(students.map((student) => normalizeStudentNumber(student.student_number)))
  const errors = []
  const entries = rows.map((row) => {
    const kind = memberEmails.has(row.email)
      ? 'skip'
      : usedNumbers.has(normalizeStudentNumber(row.studentNumber)) ? 'conflict' : 'ready'
    if (kind === 'conflict') {
      errors.push({ rowNumber: row.rowNumber, message: 'Số thứ tự học sinh đã tồn tại trong lớp.' })
    }
    return { ...row, kind }
  })
  return { entries, errors }
}

export function buildRosterPreview({ rows, invalidRows = [], errors, warnings = [] }, students = []) {
  const plan = planRosterImport(rows, students)
  const allErrors = [...errors, ...plan.errors]
  if (!rows.length && !allErrors.length) {
    allErrors.push({ rowNumber: 1, message: 'File không có học sinh để import.' })
  }

  // A repeated email or STT cannot identify a row in a mixed file.
  const messages = new Map()
  for (const { rowNumber, message } of errors) {
    if (!messages.has(rowNumber)) messages.set(rowNumber, [])
    messages.get(rowNumber).push(message)
  }
  const entries = [...plan.entries, ...invalidRows]
    .sort((a, b) => a.rowNumber - b.rowNumber)
    .map(row => messages.has(row.rowNumber)
      ? { ...row, kind: 'invalid', message: messages.get(row.rowNumber).join(' ') }
      : row)

  return { entries, errors: allErrors, warnings, canImport: rows.length > 0 && !allErrors.length }
}

export async function readStudentExcel(file) {
  const fileName = String(file?.name ?? '').toLocaleLowerCase('vi-VN')

  if (!fileName.endsWith('.xlsx')) {
    throw new Error('Chỉ hỗ trợ file Excel định dạng .xlsx.')
  }

  const XLSX = await import('xlsx')
  let workbook
  try {
    const bytes = await file.arrayBuffer()
    const header = new Uint8Array(bytes)
    if (header[0] !== 0x50 || header[1] !== 0x4b) throw new Error('Invalid XLSX container')
    workbook = XLSX.read(bytes, { type: 'array' })
  } catch {
    throw new Error('Không thể đọc file Excel. Hãy chọn file .xlsx hợp lệ.')
  }
  const firstSheetName = workbook.SheetNames[0]

  if (!firstSheetName) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'File Excel không có sheet dữ liệu.' }],
    }
  }

  const sheet = workbook.Sheets[firstSheetName]
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
  })

  const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null
  const result = parseStudentRows(rows, (range?.s.r ?? 0) + 1)
  if (range) {
    for (let row = range.s.r + 1; row <= range.e.r; row += 1) {
      for (let col = range.s.c; col <= range.e.c; col += 1) {
        if (sheet[XLSX.utils.encode_cell({ r: row, c: col })]?.f) {
          result.errors.push({ rowNumber: row + 1, message: 'File chứa công thức Excel; hãy thay bằng giá trị văn bản.' })
        }
      }
    }
  }
  if (workbook.SheetNames.length > 1) {
    result.warnings = [{ rowNumber: 1, message: 'Chỉ sheet đầu tiên được import; các sheet còn lại sẽ bị bỏ qua.' }]
  }
  return result
}
