import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

let vite, Panel
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('../../..', import.meta.url)), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
  Panel = (await vite.ssrLoadModule('/src/components/assignment-detail/PublishedResultPanel.jsx')).default
})
after(async () => { await vite?.close() })

test('published result is read-only by default, warns on duplicate and keeps correction available', () => {
  const html = renderToStaticMarkup(React.createElement(Panel, { submission: {
    id: 's', studentName: 'Học sinh A', duplicateNote: 'Nghi trùng — giáo viên kiểm tra',
    publishedResult: { source: 'AI', coverage_score: 72, final_status: 'COMPLETED',
      feedback: 'Đạt nội dung.', note: 'Kiểm tra chéo đề nghị xem lại.', is_updating: true, version: 1 },
  } }))
  assert.match(html, /72%/)
  assert.match(html, /Nghi trùng — giáo viên kiểm tra/)
  assert.match(html, /Đang cập nhật theo bài mẫu mới/)
  assert.match(html, /Sửa kết quả/)
  assert.doesNotMatch(html, /Phân tích bằng AI|Chốt kết quả/)
})
