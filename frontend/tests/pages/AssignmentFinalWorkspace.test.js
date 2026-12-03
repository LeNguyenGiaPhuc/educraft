import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
let vite, Workspace, Pending, Evidence
before(async () => {
  vite = await createServer({ appType: 'custom', logLevel: 'silent', root: fileURLToPath(new URL('../..', import.meta.url)), server: { middlewareMode: true } })
  Workspace = (await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')).AssignmentDetailWorkspace
  Pending = (await vite.ssrLoadModule('/src/components/teacher/TeacherPendingState.jsx')).default
  Evidence = (await vite.ssrLoadModule('/src/components/assignment-detail/SubmissionEvidence.jsx')).default
})
after(async () => { await vite?.close() })
const render = element => renderToStaticMarkup(React.createElement(MemoryRouter, null, element))
const submission = i => ({ id: `attempt-${i}`, studentName: 'Nguyễn Văn An', studentCode: 'HS-1', attemptNumber: i + 1, fileName: `tài liệu dài ${i}.png`, fileUrl: `https://example.test/attempt-${i}.png`, status: 'submitted' })
test('assignment list at 0/1/30/300/1000 keeps a bounded table without loading evidence images', () => {
  for (const count of [0,1,30,300,1000]) {
    const detail = { id: 'assignment-A', title: 'Bài kiểm tra', classroom: { id: 'class-A', name: 'Lịch sử' }, threshold: '80%', coverageThreshold: 80, references: Array.from({length: 100}, (_, i) => ({ id: `reference-${i}`, fileName: `mẫu-${i}.png`, url: `https://example.test/ref-${i}.png` })), submissions: Array.from({length: count}, (_, i) => submission(i)) }
    const html = render(React.createElement(Workspace, { detail, onRefresh() {} }))
    assert.equal((html.match(/<tr>/g) ?? []).length, count ? Math.min(30,count) + 1 : 0)
    assert.doesNotMatch(html, /<img /)
    if (count) { assert.match(html, /href="\/classes\/class-A\/assignments\/assignment-A\/submissions\/attempt-0"/); assert.match(html, /AI đang phân tích/); assert.doesNotMatch(html, /Phân tích bằng AI/) }
    else assert.match(html, /Chưa có bài nộp nào/)
    assert.match(html, /Không thể xóa bài kiểm tra đã có bài mẫu hoặc bài nộp/)
    assert.match(html, /href="\/classes\/class-A"/)
    assert.doesNotMatch(html, /Mỗi lớp học|một hồ sơ\./)
  }
})

test('one submission route renders only its own evidence and a return link', () => {
  const detail = { id: 'assignment-A', title: 'Bài kiểm tra', classroom: { id: 'class-A', name: 'Lịch sử' }, threshold: '80%', coverageThreshold: 80,
    references: [{ id: 'ref-1', fileName: 'mẫu.png', url: 'https://example.test/ref.png' }],
    submissions: [submission(0), submission(1)] }
  const html = render(React.createElement(Workspace, { detail, submissionId: 'attempt-0', onRefresh() {} }))
  assert.match(html, /Về danh sách lượt nộp/)
  assert.doesNotMatch(html, /href="\/classes\/class-A\/assignments\/assignment-A\/submissions\/attempt-1"/)
  assert.doesNotMatch(html, /src="https:\/\/example.test\/attempt-1.png/)
  assert.doesNotMatch(html, /Lượt nộp của học sinh/)
})

test('loaded submission detail shows its image and full result without another attempt', async () => {
  const { AssignmentSubmissionDetail } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const detail = { id: 'assignment-A', references: [], coverageThreshold: 80 }
  const selected = { ...submission(0), files: [{ id: 'file-0', signed_url: 'https://example.test/attempt-0.png', original_filename: 'bài.png' }],
    publishedResult: { source: 'AI', coverage_score: 75, final_status: 'NEEDS_COMPLETION', feedback: 'Nhận xét đầy đủ của AI.', version: 1 } }
  const html = render(React.createElement(AssignmentSubmissionDetail, { detail, submission: selected, onRefresh() {} }))
  assert.match(html, /src="https:\/\/example.test\/attempt-0.png/)
  assert.match(html, /Nhận xét đầy đủ của AI/)
  assert.match(html, /Sửa kết quả/)
  assert.doesNotMatch(html, /attempt-1.png/)
})

test('attempt table shows only a general sentence from the saved AI feedback', async () => {
  const Table = (await vite.ssrLoadModule('/src/components/assignment-detail/AssignmentSubmissionTable.jsx')).default
  const item = { ...submission(0), coverageScore: 75, finalStatus: 'COMPLETED',
    publishedResult: { source: 'AI', feedback: 'Đã nêu được các ý chính. Cần bổ sung ví dụ chi tiết ở trang hai.' } }
  const html = render(React.createElement(Table, { classId: 'class-A', assignmentId: 'assignment-A', submissions: [item] }))
  assert.match(html, /Đã nêu được các ý chính\./)
  assert.doesNotMatch(html, /Cần bổ sung ví dụ chi tiết/)
  assert.match(html, /75%/)
})
test('neutral auth pending state contains no class, student or account identity', () => {
  const html = render(React.createElement(Pending, { standalone: true }))
  assert.match(html, /aria-busy="true"/)
  assert.match(html, /teacher-kinetic-shell/)
  assert.doesNotMatch(html, /class-A|HS-1|Nguyễn|Đăng xuất|<img/)
})
test('missing evidence URL shows honest unavailable state while references remain accessible', () => {
  const html = render(React.createElement(Evidence, { submission: { ...submission(0), fileUrl: '' }, references: [] }))
  assert.match(html, /Không có đường dẫn ảnh/)
  assert.match(html, /Chưa có ảnh bài mẫu/)
  assert.doesNotMatch(html, /<img/)
})
test('final state and detail stylesheet selectors stay Teacher-scoped; fixtures are absent from production bootstrap', async () => {
  for (const name of ['teacher-final-states.css','teacher-assignment-detail.css']) {
    const css = await readFile(new URL(`../../src/styles/${name}`, import.meta.url), 'utf8')
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].map(m => m[1].trim()).filter(s => !s.startsWith('@'))
    assert.ok(rules.every(s => s.startsWith('.teacher-kinetic-shell')), name)
  }
  const app = await readFile(new URL('../../src/App.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /fixtures|synthetic|final-preview/)
})
