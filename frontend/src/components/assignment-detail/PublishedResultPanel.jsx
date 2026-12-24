import { useRef, useState } from 'react'
import { submissionService } from '../../services/submissionService.js'
import { prepareResultCorrection } from '../../data/resultCorrection.js'
import { finalStatusLabel } from './assignmentDetailView.js'

export default function PublishedResultPanel({ submission, classStatus = 'ACTIVE', onReviewed }) {
  const result = submission.publishedResult
  const canCreateManual = !result && classStatus !== 'ARCHIVED' && submission.aiJob?.status === 'FAILED'
  const [editing, setEditing] = useState(false)
  const editVersion = useRef(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [duplicateEvidence, setDuplicateEvidence] = useState(null)
  const [evidenceError, setEvidenceError] = useState('')
  const [form, setForm] = useState(() => ({
    final_status: result?.final_status ?? 'NEEDS_COMPLETION',
    coverage_score: result?.coverage_score ?? 0,
    feedback: result?.feedback ?? '', reason: '',
  }))

  async function save(event) {
    event.preventDefault()
    if (saving) return
    const { errors, payload } = prepareResultCorrection(form, {
      expectedVersion: editVersion.current, hasPublishedResult: Boolean(result),
    })
    setFieldErrors(errors)
    if (Object.keys(errors).length) return
    setSaving(true); setError('')
    try {
      if (result) {
        await submissionService.correctResult(submission.id, payload)
      } else {
        const manualInput = {
          final_status: payload.final_status,
          coverage_score: payload.coverage_score,
          feedback: payload.feedback,
        }
        await submissionService.createManualResult(submission.id, manualInput)
      }
      setEditing(false)
      await onReviewed?.()
    } catch (cause) {
      setError(cause?.message ?? 'Không thể sửa kết quả. Vui lòng thử lại.')
    } finally { setSaving(false) }
  }

  async function loadDuplicateEvidence() {
    setEvidenceError('')
    try { setDuplicateEvidence(await submissionService.getDuplicateEvidence(submission.id)) }
    catch (cause) { setEvidenceError(cause?.message ?? 'Không thể tải ảnh đối chiếu.') }
  }

  function beginEdit() {
    editVersion.current = result?.version ?? null
    setForm(result ? {
      final_status: result.final_status,
      coverage_score: result.coverage_score,
      feedback: result.feedback,
      reason: '',
    } : { final_status: 'NEEDS_COMPLETION', coverage_score: 0, feedback: '', reason: '' })
    setError('')
    setFieldErrors({})
    setEditing(true)
  }

  return <section className="tk-review-workspace" aria-label="Kết quả bài nộp">
    <section className="tk-insights" aria-label="Kết quả đánh giá">
      <h3>{submission.studentName}</h3>
      {submission.duplicateNote && <div role="note">
        <strong>{submission.duplicateNote}</strong>
        <p>Đây chỉ là cảnh báo để xem lại ảnh, không tự kết luận học sinh sao chép.</p>
        <button className="tk-secondary-action" type="button" onClick={loadDuplicateEvidence}>Xem ảnh nghi trùng</button>
        {evidenceError && <p role="alert">{evidenceError}</p>}
        {duplicateEvidence?.map(pair => <div key={pair.other_submission_id}>
          <p>Đối chiếu với lượt nộp {pair.other_submission_id}</p>
          {pair.evidence.map((match, index) => <figure key={index}>
            <figcaption>{match.evidence}</figcaption>
            <a href={match.first_url} target="_blank" rel="noreferrer">Mở ảnh thứ nhất</a>{' · '}
            <a href={match.second_url} target="_blank" rel="noreferrer">Mở ảnh thứ hai</a>
          </figure>)}
        </div>)}
      </div>}
      {!result ? <p role={submission.aiJob?.status === 'FAILED' ? 'alert' : 'status'}>
        {submission.aiJob?.status === 'FAILED' ? 'AI đã thử lại nhưng chưa tạo được kết quả. Giáo viên có thể xem ảnh và nhận xét thủ công.'
          : submission.aiJob?.status === 'WAITING_REFERENCE' ? 'Đang chờ phân tích bài mẫu.'
            : 'AI đang phân tích bài nộp. Kết quả sẽ được công bố khi xử lý xong.'}
      </p> : <>
        <p><strong>{result.coverage_score}%</strong> · {finalStatusLabel(result.final_status)}</p>
        <p>{result.feedback}</p>
        {result.note && <p role="note">{result.source === 'TEACHER' ? 'Ghi chú giáo viên' : 'Ghi chú AI'}: {result.note}</p>}
        {result.is_updating && <p role="status">Đang cập nhật theo bài mẫu mới. Kết quả trên thuộc bài mẫu trước.</p>}
        <p>{result.source === 'TEACHER' ? 'Kết quả do giáo viên nhập hoặc chỉnh sửa.' : 'Kết quả AI đã được công bố tự động.'}</p>
        {!editing && classStatus !== 'ARCHIVED' && <button className="tk-secondary-action" type="button" onClick={beginEdit}>Sửa kết quả</button>}
      </>}
      {canCreateManual && !editing && <button className="tk-secondary-action" type="button" onClick={beginEdit}>Nhập nhận xét thủ công</button>}
    </section>
    {editing && (result || canCreateManual) && <form className="tk-review-form" onSubmit={save}>
      <div className="tk-review-field"><label htmlFor="correct-status">Kết quả cuối</label>
        <select id="correct-status" value={form.final_status} onChange={event => setForm(current => ({ ...current, final_status: event.target.value }))}>
          <option value="COMPLETED">Hoàn thành</option><option value="NEEDS_COMPLETION">Cần bổ sung</option>
        </select></div>
      <div className="tk-review-field"><label htmlFor="correct-score">Độ bao phủ (%)</label>
        <input id="correct-score" type="number" min="0" max="100" step="0.01" required aria-invalid={Boolean(fieldErrors.coverage_score)} value={form.coverage_score} onChange={event => setForm(current => ({ ...current, coverage_score: event.target.value }))} />
        {fieldErrors.coverage_score && <p role="alert">{fieldErrors.coverage_score}</p>}</div>
      <div className="tk-review-field"><label htmlFor="correct-feedback">Nhận xét</label>
        <textarea id="correct-feedback" required maxLength="2000" aria-invalid={Boolean(fieldErrors.feedback)} value={form.feedback} onChange={event => setForm(current => ({ ...current, feedback: event.target.value }))} />
        {fieldErrors.feedback && <p role="alert">{fieldErrors.feedback}</p>}</div>
      {result && <div className="tk-review-field"><label htmlFor="correct-reason">Lý do sửa</label>
        <textarea id="correct-reason" required maxLength="500" aria-invalid={Boolean(fieldErrors.reason)} value={form.reason} onChange={event => setForm(current => ({ ...current, reason: event.target.value }))} />
        {fieldErrors.reason && <p role="alert">{fieldErrors.reason}</p>}</div>}
      {error && <p role="alert">{error}</p>}
      <div className="tk-folio-actions">
        <button className="tk-secondary-action" type="button" disabled={saving} onClick={() => setEditing(false)}>Hủy</button>
        <button className="tk-primary-action" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : result ? 'Lưu kết quả sửa' : 'Công bố nhận xét'}</button>
      </div>
    </form>}
  </section>
}
