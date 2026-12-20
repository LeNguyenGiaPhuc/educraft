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
    { studentNumber: '01', name: 'Nguyễn An Bình', email: 'binh@example.com', rowNumber: 2 },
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
