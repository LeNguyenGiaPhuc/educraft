import assert from 'node:assert/strict'
import test from 'node:test'
import * as XLSX from 'xlsx'

test('parses the first Excel sheet using Vietnamese student headers', async () => {
  const importApi = await import('../../src/data/studentImport.js').catch(() => ({}))

  assert.equal(typeof importApi.parseStudentRows, 'function')

  const result = importApi.parseStudentRows([
    ['Mã học sinh', 'Họ và tên', 'Email'],
    ['HS260104', 'Lê Cẩm Chi', 'chi@example.com'],
  ])

  assert.deepEqual(result, {
    rows: [
      { code: 'HS260104', name: 'Lê Cẩm Chi', email: 'chi@example.com' },
    ],
    errors: [],
  })
})

test('reads a valid xlsx file and rejects unsupported extensions', async () => {
  const importApi = await import('../../src/data/studentImport.js').catch(() => ({}))

  assert.equal(typeof importApi.readStudentExcel, 'function')

  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Mã học sinh', 'Họ và tên'],
    ['HS260104', 'Lê Cẩm Chi'],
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
  assert.deepEqual(result.rows, [
    { code: 'HS260104', name: 'Lê Cẩm Chi', email: '' },
  ])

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
