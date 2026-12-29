import assert from 'node:assert/strict'
import test from 'node:test'
import * as XLSX from 'xlsx'

test('reports the missing STT column in the legacy format', async () => {
  const importApi = await import('../../src/data/studentImport.js').catch(() => ({}))

  assert.equal(typeof importApi.parseStudentRows, 'function')

  const result = importApi.parseStudentRows([
    ['Mã học sinh', 'Họ và tên', 'Email'],
    ['HS260104', 'Lê Cẩm Chi', 'chi@example.com'],
  ])

  assert.deepEqual(result, { rows: [], errors: [{ rowNumber: 1, message: 'File phải có cột STT.' }] })
})

test('reads a valid xlsx file and rejects unsupported extensions', async () => {
  const importApi = await import('../../src/data/studentImport.js').catch(() => ({}))

  assert.equal(typeof importApi.readStudentExcel, 'function')

  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    ['STT', 'Họ và tên', 'Email'],
    [1, 'Lê Cẩm Chi', 'chi@example.com'],
  ])
  XLSX.utils.book_append_sheet(workbook, sheet, 'Danh sách')
  const fileData = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
  const file = {
    name: 'danh-sach.xlsx',
    async arrayBuffer() {
      return fileData
    },
  }

  const result = await importApi.readStudentExcel(file)
  assert.deepEqual(result, { rows: [{ studentNumber: '1', name: 'Lê Cẩm Chi', email: 'chi@example.com', rowNumber: 2 }], errors: [] })

  await assert.rejects(
    () => importApi.readStudentExcel({ name: 'danh-sach.pdf', arrayBuffer: async () => fileData }),
    /chỉ hỗ trợ file Excel định dạng .xlsx/i,
  )
})

test('requires STT, name, and email for the class roster format', async () => {
  const importApi = await import('../../src/data/studentImport.js')

  const result = importApi.parseStudentRows([
    ['STT', 'Họ tên', 'Email'],
    [1, 'Nguyễn An Bình', ' Binh@Example.com '],
    [2, 'Trần Hoàng Bảo', ''],
  ])

  assert.deepEqual(result.rows, [
    { studentNumber: '1', name: 'Nguyễn An Bình', email: 'binh@example.com', rowNumber: 2 },
  ])
  assert.deepEqual(result.errors, [
    { rowNumber: 3, message: 'Email là bắt buộc.' },
  ])
})

test('rejects duplicate roster emails and STT values', async () => {
  const importApi = await import('../../src/data/studentImport.js')

  const result = importApi.parseStudentRows([
    ['STT', 'Họ và tên', 'Email'],
    ['01', 'Nguyễn An Bình', 'binh@example.com'],
    ['1', 'Trần Hoàng Bảo', 'binh@example.com'],
  ])

  assert.deepEqual(result.rows, [
    { studentNumber: '1', name: 'Nguyễn An Bình', email: 'binh@example.com', rowNumber: 2 },
  ])
  assert.deepEqual(result.errors, [
    { rowNumber: 3, message: 'STT 1 bị trùng trong file.' },
    { rowNumber: 3, message: 'Email binh@example.com bị trùng trong file.' },
  ])
})

test('preview skips existing members and identifies the actual STT conflict row', async () => {
  const { planRosterImport } = await import('../../src/data/studentImport.js')
  const result = planRosterImport([
    { studentNumber: '9', email: 'already@example.com', rowNumber: 2 },
    { studentNumber: '1', email: 'new@example.com', rowNumber: 3 },
  ], [{ email: 'already@example.com', student_number: '1' }])

  assert.deepEqual(result.entries.map((entry) => entry.kind), ['skip', 'conflict'])
  assert.deepEqual(result.errors, [
    { rowNumber: 3, message: 'Số thứ tự học sinh đã tồn tại trong lớp.' },
  ])
})

test('roster preview applies the backend limits before import', async () => {
  const { parseStudentRows, planRosterImport } = await import('../../src/data/studentImport.js')
  const roster = Array.from({ length: 101 }, (_, index) => [index + 1, `Học sinh ${index + 1}`, `student${index + 1}@example.com`])
  assert.match(parseStudentRows([['STT', 'Họ và tên', 'Email'], ...roster]).errors[0].message, /100/)
  const invalid = parseStudentRows([['STT', 'Họ và tên', 'Email'],
    ['1'.repeat(21), 'A'.repeat(121), 'user@domain..com'],
    ['01', '=CMD("calc")', 'safe@example.com'],
  ])
  assert.deepEqual(invalid.errors.map((item) => item.rowNumber), [2, 2, 2, 3])
  assert.deepEqual(planRosterImport([{ studentNumber: '1', email: 'new@example.com', rowNumber: 2 }],
    [{ student_number: '01', email: 'old@example.com' }]).entries[0].kind, 'conflict')
})

test('Excel reader reports formulas and warns when other sheets are ignored', async () => {
  const { readStudentExcel } = await import('../../src/data/studentImport.js')
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([['STT', 'Họ và tên', 'Email'], [1, 'Alice', 'alice@example.com']])
  sheet.B2.f = 'CMD("calc")'
  XLSX.utils.book_append_sheet(workbook, sheet, 'Roster')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['ignored']]), 'Extra')
  const fileData = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
  const result = await readStudentExcel({ name: 'roster.xlsx', arrayBuffer: async () => fileData })
  assert.match(result.errors[0].message, /công thức/)
  assert.match(result.warnings[0].message, /sheet đầu tiên/)
  await assert.rejects(() => readStudentExcel({ name: 'broken.xlsx', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }), /Không thể đọc file Excel/)
})

test('mixed preview keeps skipped, invalid, ready and conflicting rows in Excel order', async () => {
  const { parseStudentRows, buildRosterPreview } = await import('../../src/data/studentImport.js')
  const parsed = parseStudentRows([
    ['STT', 'Họ tên', 'Email'],
    [1, 'An', 'an@example.com'],
    ['01', 'Bình', 'an@example.com'],
    [],
    [3, 'Chi', 'chi@example.com'],
    [4, 'Duy', 'duy@example.com'],
  ])
  const preview = buildRosterPreview(parsed, [
    { student_number: '1', email: 'an@example.com' },
    { student_number: '04', email: 'existing@example.com' },
  ])
  assert.deepEqual(preview.entries.map(row => [row.rowNumber, row.kind]), [
    [2, 'skip'], [3, 'invalid'], [5, 'ready'], [6, 'conflict'],
  ])
  assert.deepEqual(preview.errors.map(error => error.rowNumber), [3, 3, 6])
  assert.equal(preview.entries[1].name, 'Bình')
  assert.match(preview.entries[1].message, /STT 1.*Email/)
  assert.equal(preview.canImport, false)
})

test('only clean files enable import, including after errors on later rows', async () => {
  const { parseStudentRows, buildRosterPreview } = await import('../../src/data/studentImport.js')
  const header = ['STT', 'Họ tên', 'Email']
  const rows = Array.from({ length: 10 }, (_, i) => [i + 1, 'An', 'an' + i + '@example.com'])
  assert.equal(buildRosterPreview(parseStudentRows([header])).canImport, false)
  assert.equal(buildRosterPreview(parseStudentRows([header, ...rows])).canImport, true)
  const parsed = parseStudentRows([header, ...rows, [11, '', '']])
  parsed.errors.push({ rowNumber: 2, message: 'Công thức Excel' })
  const preview = buildRosterPreview(parsed)
  assert.equal(preview.entries[0].kind, 'invalid')
  assert.equal(preview.entries[10].kind, 'invalid')
  assert.equal(preview.canImport, false)
})

test('preview keeps worksheet row numbers when the header starts below row one', async () => {
  const { readStudentExcel, buildRosterPreview } = await import('../../src/data/studentImport.js')
  for (const start of ['A1', 'A3']) {
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([
      [], [], ['STT', 'Họ tên', 'Email'], [1, 'An', 'an@example.com'], [], [1, 'Bình', 'binh@example.com'],
    ])
    sheet['!ref'] = start + ':C6'
    XLSX.utils.book_append_sheet(workbook, sheet, 'Roster')
    const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })
    const preview = buildRosterPreview(await readStudentExcel({ name: 'roster.xlsx', arrayBuffer: async () => data }))
    assert.deepEqual(preview.entries.map(entry => entry.rowNumber), [4, 6])
    assert.deepEqual(preview.errors.map(error => error.rowNumber), [6])
  }
})
