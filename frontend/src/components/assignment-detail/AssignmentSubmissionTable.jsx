import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildSubmissionArchive } from '../../data/submissionArchive.js'
import { formatSubmissionAttempt } from '../../data/teacherSubmissionView.js'
import { finalStatusLabel, formatSubmissionDate } from './assignmentDetailView.js'

function briefFeedback(submission) {
  const feedback = submission.publishedResult?.feedback?.trim()
  if (!feedback) return submission.aiJob?.status === 'FAILED'
    ? 'AI chưa tạo được nhận xét.' : 'AI đang phân tích bài nộp.'
  const firstSentence = feedback.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? feedback
  return firstSentence.length > 170 ? `${firstSentence.slice(0, 167).trimEnd()}…` : firstSentence
}

export default function AssignmentSubmissionTable({ assignmentId, classId, submissions }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const model = useMemo(() => buildSubmissionArchive({ submissions, query, page }), [submissions, query, page])
  const base = `/classes/${classId}/assignments/${assignmentId}/submissions`

  return <div className="tk-attempts">
    <div className="tk-attempts-heading">
      <div><h2>Lượt nộp của học sinh</h2><p>{submissions.length} lượt đã tải · mỗi lần nộp là một hồ sơ riêng.</p></div>
    </div>
    <div className="tk-attempts-tools">
      <label htmlFor="attempt-search">Tìm lượt nộp</label>
      <input id="attempt-search" type="search" value={query}
        placeholder="Tên, mã học sinh, lần nộp hoặc tên file"
        onChange={event => { setQuery(event.target.value); setPage(1) }} />
    </div>
    {submissions.length === 0 ? <p className="table-empty">Chưa có bài nộp nào.</p> : <>
      <div className="tk-attempts-scroll">
        <table className="tk-attempts-table">
          <thead><tr><th scope="col">Học sinh</th><th scope="col">Thời gian nộp</th>
            <th scope="col">Độ bao phủ</th><th scope="col">Nhận xét tổng quát</th>
            <th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
          <tbody>{model.items.map((item, index) => <tr key={item.id}>
            <td data-label="Học sinh"><span className="tk-record-position">{String(model.start + index + 1).padStart(2, '0')}</span>
              <strong>{item.studentName}</strong><span>{item.studentCode ? `${item.studentCode} · ` : ''}{formatSubmissionAttempt(item.attemptNumber)}</span></td>
            <td data-label="Thời gian nộp">{formatSubmissionDate(item.submittedAt)}</td>
            <td data-label="Độ bao phủ"><strong>{item.coverageScore == null ? '—' : `${item.coverageScore}%`}</strong></td>
            <td data-label="Nhận xét tổng quát"><span>{briefFeedback(item)}</span>
              {item.duplicateNote && <small>{item.duplicateNote}</small>}</td>
            <td data-label="Trạng thái">{item.publishedResult
              ? <><span>{finalStatusLabel(item.finalStatus)}</span>{item.isUpdating && <small>Đang cập nhật bài mẫu</small>}</>
              : item.aiJob?.status === 'FAILED' ? 'AI xử lý lỗi'
                : item.aiJob?.status === 'WAITING_REFERENCE' ? 'Chờ bài mẫu' : 'AI đang phân tích'}</td>
            <td data-label="Thao tác"><Link className="tk-record-link" to={`${base}/${item.id}`}>Xem chi tiết →</Link></td>
          </tr>)}</tbody>
        </table>
      </div>
      {model.items.length === 0 && <p role="status">Không có lượt nộp phù hợp.</p>}
      <div className="tk-attempts-pagination"><span>{model.matchCount ? `${model.start + 1}–${model.end} / ${model.matchCount}` : '0'} kết quả</span>
        {model.pageCount > 1 && <nav aria-label="Phân trang lượt nộp">
          <button type="button" disabled={model.page === 1} onClick={() => setPage(model.page - 1)}>Trước</button>
          <span>Trang {model.page}/{model.pageCount}</span>
          <button type="button" disabled={model.page === model.pageCount} onClick={() => setPage(model.page + 1)}>Sau</button>
        </nav>}</div>
    </>}
  </div>
}
