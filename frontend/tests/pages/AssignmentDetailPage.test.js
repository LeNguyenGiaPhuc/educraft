import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

import { mapTeacherSubmission } from '../../src/data/teacherSubmissionView.js'

let vite

before(async () => {
  vite = await createServer({
    appType: 'custom',
    logLevel: 'silent',
    root: fileURLToPath(new URL('../..', import.meta.url)),
    server: { middlewareMode: true },
  })
})

after(async () => {
  await vite.close()
})

function submission(id, attemptNumber) {
  return mapTeacherSubmission({
    id,
    student_id: 'student-profile-1',
    attempt_number: attemptNumber,
    status: 'SUBMITTED',
    submitted_at: '2026-09-17T13:00:00Z',
    student: {
      full_name: 'Nguyen An Binh',
      student_code: 'student01',
    },
    files: [{ original_filename: 'notes.png' }],
  })
}

function reference(id, fileName) {
  return {
    id,
    fileName,
    uploadedAt: '2026-09-17T13:00:00Z',
    url: `https://example.test/private/${id}?token=signed`,
  }
}

async function renderReferenceCard(references, assignment = { id: 'assignment-1' }) {
  const { ReferenceCard } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  return renderToStaticMarkup(React.createElement(ReferenceCard, {
    assignment,
    onChanged() {},
    references,
  }))
}

test('reference panel shows its empty state and first-upload control', async () => {
  const markup = await renderReferenceCard([])

  assert.match(markup, /Chưa có bài mẫu cho bài kiểm tra này/)
  assert.match(markup, /\+ Thêm bài mẫu/)
  assert.doesNotMatch(markup, /type="file"/)
})

test('reference panel renders one compact reference while keeping add available', async () => {
  const markup = await renderReferenceCard([reference('reference-a', 'a.png')])

  assert.match(markup, /a\.png/)
  assert.match(markup, /Tạo lúc/)
  assert.doesNotMatch(markup, /Đã thêm/)
  assert.match(markup, /aria-label="Thay bài mẫu"/)
  assert.match(markup, /aria-label="Xóa bài mẫu"/)
  assert.match(markup, /\+ Thêm bài mẫu/)
  assert.doesNotMatch(markup, /type="file"/)
})

test('reference panel preserves a long original filename in text and tooltip metadata', async () => {
  const longFileName = 'bai-mau-van-ban-nghi-luan-rat-dai-ban-chinh-thuc.webp'
  const markup = await renderReferenceCard([reference('reference-long', longFileName)])

  assert.match(markup, new RegExp(`title="${longFileName}"`))
  assert.match(markup, new RegExp(`>${longFileName}</strong>`))
  assert.match(markup, /aria-label="Thay bài mẫu"/)
  assert.match(markup, /aria-label="Xóa bài mẫu"/)
})

test('reference panel renders every filename and signed private view URL', async () => {
  const references = [
    reference('reference-a', 'a.png'),
    reference('reference-b', 'b.webp'),
    reference('reference-c', 'c.jpg'),
  ]
  const markup = await renderReferenceCard(references)

  for (const item of references) {
    assert.match(markup, new RegExp(item.fileName.replace('.', '\\.')))
    assert.match(markup, new RegExp(item.url.replace('?', '\\?')))
  }
  assert.equal((markup.match(/aria-label="Thay bài mẫu"/g) ?? []).length, 3)
  assert.equal((markup.match(/aria-label="Xóa bài mẫu"/g) ?? []).length, 3)
  assert.doesNotMatch(markup, /type="file"/)
})

test('archived class reference panel keeps history readable and hides all changes', async () => {
  const markup = await renderReferenceCard([reference('reference-a', 'a.png')], {
    id: 'assignment-1', classStatus: 'ARCHIVED',
  })
  assert.match(markup, /Lớp đã kết thúc\. Bài mẫu chỉ xem được\./)
  assert.match(markup, /Xem bài mẫu/)
  assert.doesNotMatch(markup, /aria-label="Thay bài mẫu"|aria-label="Xóa bài mẫu"|\+ Thêm bài mẫu/)
})

test('published result panel offers a manual fallback only after AI failure', async () => {
  const { default: PublishedResultPanel } = await vite.ssrLoadModule('/src/components/assignment-detail/PublishedResultPanel.jsx')
  const failedMarkup = renderToStaticMarkup(React.createElement(PublishedResultPanel, {
    submission: { id: 'submission-1', studentName: 'Nguyen An Binh', publishedResult: null, aiJob: { status: 'FAILED' } },
    classStatus: 'ACTIVE',
  }))
  const processingMarkup = renderToStaticMarkup(React.createElement(PublishedResultPanel, {
    submission: { id: 'submission-1', studentName: 'Nguyen An Binh', publishedResult: null, aiJob: { status: 'RUNNING' } },
    classStatus: 'ACTIVE',
  }))
  const archivedMarkup = renderToStaticMarkup(React.createElement(PublishedResultPanel, {
    submission: { id: 'submission-1', studentName: 'Nguyen An Binh', publishedResult: null, aiJob: { status: 'FAILED' } },
    classStatus: 'ARCHIVED',
  }))

  assert.match(failedMarkup, /Nhập nhận xét thủ công/)
  assert.doesNotMatch(processingMarkup, /Nhập nhận xét thủ công/)
  assert.doesNotMatch(archivedMarkup, /Nhập nhận xét thủ công/)
})

test('replace editor identifies only the selected reference and exposes cancel and save', async () => {
  const { ReferenceEditor } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const markup = renderToStaticMarkup(React.createElement(ReferenceEditor, {
    editor: {
      mode: 'replace',
      referenceId: 'reference-b',
      file: null,
      error: '',
      status: 'idle',
      message: '',
    },
    onCancel() {},
    onFileChange() {},
    onSubmit() {},
  }))

  assert.match(markup, /id="reference-file-reference-b"/)
  assert.match(markup, /Chọn file thay thế/)
  assert.match(markup, /Hủy/)
  assert.match(markup, /Lưu thay đổi/)
  assert.equal((markup.match(/type="file"/g) ?? []).length, 1)
})

test('add editor renders exactly one file input with cancel and add actions', async () => {
  const { ReferenceEditor } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const markup = renderToStaticMarkup(React.createElement(ReferenceEditor, {
    editor: {
      mode: 'add',
      referenceId: null,
      file: null,
      error: '',
      status: 'idle',
      message: '',
    },
    onCancel() {},
    onFileChange() {},
    onSubmit() {},
  }))

  assert.match(markup, /id="reference-file-add"/)
  assert.match(markup, /Chọn bài mẫu mới/)
  assert.match(markup, /Hủy/)
  assert.match(markup, /Thêm bài mẫu/)
  assert.match(markup, /image\/webp/)
  assert.equal((markup.match(/type="file"/g) ?? []).length, 1)
})

test('reference operation errors render without removing existing reference UI', async () => {
  const { ReferenceFeedback } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const referenceMarkup = await renderReferenceCard([reference('reference-a', 'a.png')])
  const errorMarkup = renderToStaticMarkup(React.createElement(ReferenceFeedback, {
    state: { status: 'error', message: 'Không thể thay bài mẫu.' },
    successMessage: 'Đã thay bài mẫu.',
  }))

  assert.match(errorMarkup, /Không thể thay bài mẫu/)
  assert.match(referenceMarkup, /a\.png/)
})

test('Teacher submission list renders full name and distinct backend attempt numbers', async () => {
  const { SubmissionList } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const markup = renderToStaticMarkup(React.createElement(SubmissionList, {
    onSelect() {},
    selectedId: 'submission-2',
    submissions: [submission('submission-1', 1), submission('submission-2', 2)],
  }))

  assert.match(markup, /Nguyen An Binh/)
  assert.match(markup, /student01/)
  assert.match(markup, /Lần 1/)
  assert.match(markup, /Lần 2/)
})

test('selected review panel keeps the Student name and attempt visible', async () => {
  const { SubmissionReviewPanel } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const markup = renderToStaticMarkup(React.createElement(SubmissionReviewPanel, {
    onReviewed() {},
    submission: submission('submission-2', 2),
  }))

  assert.match(markup, /Nguyen An Binh/)
  assert.match(markup, /student01 · Lần 2/)
})

test('assignment edit cancel button keeps readable ink text on the light hero', async () => {
  const css = await readFile(new URL('../../src/styles/teacher.css', import.meta.url), 'utf8')

  assert.match(
    css,
    /\.teacher-assignment-hero \.teacher-edit-form \.button-outline\s*\{[^}]*color:\s*var\(--ink\)/s,
  )
})

test('assignment editor keeps fields inside a padded responsive grid', async () => {
  const css = await readFile(new URL('../../src/styles/teacher.css', import.meta.url), 'utf8')

  assert.match(css, /\.teacher-edit-form\s*\{[^}]*padding:\s*28px/s)
  assert.match(
    css,
    /\.teacher-edit-form \.teacher-fields-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.8fr\)\s+minmax\(150px, 0\.6fr\)\s+minmax\(170px, 0\.7fr\)/s,
  )
  assert.match(
    css,
    /\.teacher-edit-form \.teacher-field-narrow\s*\{[^}]*max-width:\s*none/s,
  )
  assert.match(
    css,
    /\.teacher-edit-form \.teacher-fields-grid\s*\{[^}]*grid-template-columns:\s*1fr/s,
  )
})

test('AI result card discloses teacher ownership, transcriptions, and uncertain segments', async () => {
  const { AiResultCard } = await vite.ssrLoadModule('/src/pages/AssignmentDetailPage.jsx')
  const evaluation = {
    provider: 'gemini',
    coverage_score: 82,
    confidence: 0.84,
    suggestedStatus: 'REQUIRES_TEACHER_REVIEW',
    strengths: ['Độ bao phủ nội dung: 82%'],
    weaknesses: ['Bổ sung kết luận'],
    feedbackDraft: 'Cần xem lại phần kết luận.',
    referenceTranscription: 'Bản chép bài mẫu',
    studentTranscription: 'Bản chép bài nộp',
    uncertainContent: [{
      source: 'submission',
      page: 2,
      text: 'ma sát?',
      reason: 'Nét chữ bị mờ',
    }],
  }
  const markup = renderToStaticMarkup(React.createElement(AiResultCard, { evaluation }))

  assert.match(markup, /Gợi ý AI/)
  assert.match(markup, /Bản chép bài mẫu/)
  assert.match(markup, /Bản chép bài nộp/)
  assert.match(markup, /Đoạn AI chưa chắc chắn/)
  assert.match(markup, /Bài nộp · trang 2/)
  assert.match(markup, /Giáo viên quyết định kết quả cuối cùng/)
  assert.doesNotMatch(markup, /Kết quả mô phỏng/)
})
