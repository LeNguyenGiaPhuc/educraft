import { Fragment, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useOutletContext } from 'react-router-dom'

import PageErrorState from '../components/PageErrorState.jsx'
import { formatAssignmentDeadline, getAssignmentAvailability } from '../data/assignmentDeadline.js'
import {
  validateSubmissionFileContents,
  validateSubmissionForm,
} from '../data/submissionValidation.js'
import { submissionService } from '../services/submissionService.js'
import { mapStudentSubmission } from '../services/studentSubmissionAdapter.js'
import { createStudentSubmissionSession } from '../data/studentSubmissionSession.js'
import { studentPage } from '../data/studentArchive.js'
import StudentPagination from '../components/student/StudentPagination.jsx'
import PaperEdge from '../components/kinetic/PaperEdge.jsx'
import '../styles/student-folio.css'
import AuthContext from '../contexts/AuthContext.js'

function getFinalReviewStatusLabel(status) {
  return { completed: 'Hoàn thành', needs_completion: 'Cần bổ sung', requires_teacher_review: 'Cần giáo viên xem lại' }[status] ?? 'Cần giáo viên xem lại'
}

const submissionDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
})

function FieldError({ id, message }) {
  if (!message) {
    return null
  }

  return (
    <p className="form-field-error" id={id} role="alert">
      {message}
    </p>
  )
}

function SubmissionError({ message }) {
  return (
    <PageErrorState
      message={message}
      title="Không thể mở bài kiểm tra"
      returnTo="/student"
    />
  )
}

function SubmissionSuccess({ assignment, canResubmit, onSubmitAnother, request }) {
  return (
    <section className="assignment-success student-success-panel" role="status" aria-live="polite">
      <PaperEdge trigger={request.data.id} />
      <div className="sf-receipt-heading"><span className="sf-receipt-fold" aria-hidden="true" /><h2>Nộp bài thành công</h2></div>
      <p>
        File <strong>{request.data.fileName}</strong> đã được ghi nhận cho bài
        “{assignment.title}”.
      </p>
      <div className="assignment-success-actions student-success-actions">
        {canResubmit && <button className="button button-primary" type="button" onClick={onSubmitAnother}>Nộp lại</button>}
        <Link
          className="button button-outline"
          to="/student"
        >
          Về tổng quan học sinh
        </Link>
      </div>
    </section>
  )
}

function formatSubmissionDate(value) {
  const submittedAt = Date.parse(value)

  if (!Number.isFinite(submittedAt)) return 'Không xác định'

  return submissionDateFormatter.format(submittedAt)
}

function submissionStatusLabel(item) {
  if (item.result) return 'Kết quả'
  if (item.aiJob?.status === 'FAILED') return 'AI chưa tạo được kết quả'
  if (item.aiJob?.status === 'WAITING_REFERENCE') return 'Chờ bài mẫu'
  if (item.status === 'processing') return 'Đang xử lý'
  return item.status === 'submitted' ? 'Đã nộp' : 'Chưa xác định'
}

function getLatestSubmission(submissions) {
  return submissions.reduce((latest, submission) => (
    !latest || submission.attemptNumber > latest.attemptNumber ? submission : latest
  ), null)
}

function getCurrentProgressStep(history, availability, latestSubmission) {
  if (history.status !== 'success') return null
  if (!latestSubmission) return availability.isOpen ? 'Bài kiểm tra' : null
  return latestSubmission.result ? null : 'Kết quả đánh giá'
}

function getSubmissionProgressStep(history, availability, latestSubmission) {
  if (history.status === 'error') {
    return { state: 'error', status: 'Chưa tải được', detail: 'Lỗi này không làm thay đổi trạng thái mở hoặc đóng ở trên.' }
  }

  if (history.status !== 'success') {
    return { state: 'loading', status: 'Đang tải', detail: 'Đang kiểm tra lịch sử nộp bài.' }
  }

  if (!latestSubmission) {
    return {
      state: 'upcoming',
      status: 'Chưa nộp',
      detail: availability.isOpen ? 'Chọn ảnh bài ghi để gửi trước hạn.' : 'Bài đã đóng nên không nhận thêm bài nộp.',
    }
  }

  return {
    state: 'complete',
    status: `${history.submissions.length} lượt đã tải`,
    detail: `Đang theo dõi lần nộp ${latestSubmission.attemptNumber}.`,
  }
}

function getReviewProgressStep(history, latestSubmission) {
  if (history.status === 'error') {
    return { state: 'error', status: 'Chưa xác định', detail: 'Không thể xác nhận kết quả khi lịch sử chưa tải được.' }
  }

  if (history.status !== 'success') {
    return { state: 'loading', status: 'Đang tải', detail: 'Đang kiểm tra kết quả bài nộp.' }
  }

  if (!latestSubmission) {
    return { state: 'upcoming', status: 'Chưa có kết quả', detail: 'Kết quả xuất hiện sau khi AI phân tích bài nộp.' }
  }

  if (!latestSubmission.result) {
    if (latestSubmission.aiJob?.status === 'FAILED') return {
      state: 'error', status: 'AI chưa tạo được kết quả', detail: 'Bài nộp vẫn được lưu. Giáo viên có thể xem ảnh gốc.',
    }
    return {
      state: 'waiting',
      status: 'AI đang phân tích',
      detail: 'Kết quả sẽ xuất hiện trong lịch sử khi phân tích xong.',
    }
  }

  return {
    state: 'complete',
    status: getFinalReviewStatusLabel(latestSubmission.result.finalStatus),
    detail: latestSubmission.result.source === 'AI' ? 'AI đã công bố kết quả cho lần nộp gần nhất.' : 'Giáo viên đã cập nhật kết quả cho lần nộp gần nhất.',
  }
}

function StudentProgress({ assignment, availability, history }) {
  const latestSubmission = getLatestSubmission(history.submissions)
  const currentStep = getCurrentProgressStep(history, availability, latestSubmission)
  const submissionStep = getSubmissionProgressStep(history, availability, latestSubmission)
  const reviewStep = getReviewProgressStep(history, latestSubmission)

  const steps = [
    {
      title: 'Bài kiểm tra',
      state: availability.isOpen ? 'ready' : 'closed',
      current: currentStep === 'Bài kiểm tra',
      status: availability.isOpen ? 'Đang mở' : 'Đã đóng',
      detail: availability.isOpen
        ? `Hạn nộp ${formatAssignmentDeadline(assignment)}.`
        : availability.message,
    },
    { title: 'Bài nộp', ...submissionStep },
    { title: 'Kết quả đánh giá', current: currentStep === 'Kết quả đánh giá', ...reviewStep },
  ]

  return (
    <section className="sf-assignment-context" aria-labelledby="sf-assignment-title">
      <div className="sf-context-identity"><h1 id="sf-assignment-title">{assignment.title}</h1><p>{assignment.classroom.name}</p></div>
      <dl className="sf-context-facts"><div><dt>Hạn nộp</dt><dd>{formatAssignmentDeadline(assignment)}</dd></div><div><dt>Trạng thái bài</dt><dd>{availability.isOpen ? 'Đang mở' : 'Đã đóng'}</dd></div></dl>
      <ul className="sf-status-ledger" aria-label="Trạng thái bài làm" aria-live="polite">
        {steps.map(step => (
          <li
            aria-current={step.current ? 'true' : undefined}
            className={`sf-ledger-entry sf-ledger-${step.state}`}
            key={step.title}
          >
            <div>
              <h3>{step.title}</h3>
              <p>{step.detail}</p>
            </div>
            <strong>{step.status}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function SubmissionHistory({ submissions, status, message }) {
  const [page, setPage] = useState(1)
  const [pagesBySubmission, setPagesBySubmission] = useState({})
  const [pageErrors, setPageErrors] = useState({})
  const view = studentPage(submissions, page, 20)
  async function loadPages(id) {
    setPagesBySubmission(current => ({ ...current, [id]: { loading: true } }))
    try {
      const detail = mapStudentSubmission(await submissionService.getSubmission(id))
      setPagesBySubmission(current => ({ ...current, [id]: { files: detail.files } }))
      setPageErrors(current => ({ ...current, [id]: '' }))
    } catch (error) {
      setPagesBySubmission(current => ({ ...current, [id]: null }))
      setPageErrors(current => ({ ...current, [id]: error?.message ?? 'Không thể mở ảnh lúc này.' }))
    }
  }
  return (
    <section className="student-submission-history" aria-labelledby="submission-history-title">
      <div className="detail-section-heading student-history-heading">
        <div>
          <h2 id="submission-history-title">Lịch sử nộp bài</h2>
          <p>
            Mỗi lần nộp được lưu riêng. Kết quả sẽ xuất hiện sau khi AI đánh giá xong.
          </p>
        </div>
        <span className="sf-history-count">{submissions.length} lượt đã tải</span>
      </div>

      {status === 'loading' && <p className="sf-history-notice" role="status">Đang tải lịch sử nộp bài…</p>}
      {status === 'error' && <p className="sf-history-notice" role="alert">{message} Những lượt vừa được xác nhận vẫn hiển thị bên dưới.</p>}
      {submissions.length === 0 ? (
        status === 'success' ? <div className="table-empty">Bạn chưa nộp bài cho hoạt động này.</div> : null
      ) : (
        <div className="data-table-wrap student-history-wrap">
          <table className="data-table student-submission-table student-history-table">
            <thead>
              <tr>
                <th scope="col">Lần nộp</th>
                <th scope="col">Tên file</th>
                <th scope="col">Thời gian nộp</th>
                <th scope="col">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {view.items.map((item) => (
                <Fragment key={item.id}>
                  <tr data-submission-id={item.id}>
                    <td className="table-primary-cell" data-label="Lần nộp"><span className="sf-attempt-number">{String(item.attemptNumber).padStart(2, '0')}</span><span>Lần {item.attemptNumber}</span></td>
                    <td data-label="Tên file">{item.pageCount > 1 ? `${item.pageCount} ảnh` : item.fileName}
                      {(pagesBySubmission[item.id]?.files ?? item.files)?.length > 0 && <ol aria-label={`Ảnh của lần nộp ${item.attemptNumber}`}>
                        {(pagesBySubmission[item.id]?.files ?? item.files).map((file, index) => <li key={`${item.id}:${file.pageOrder}:${file.fileName}`}>
                          {file.url ? <a href={file.url} target="_blank" rel="noreferrer">Trang {index + 1}: {file.fileName}</a> : `Trang ${index + 1}: ${file.fileName}`}
                        </li>)}
                      </ol>}
                      {item.pageCount > 0 && <button className="sf-view-pages-button" type="button" disabled={pagesBySubmission[item.id]?.loading}
                        onClick={() => loadPages(item.id)}>{pagesBySubmission[item.id]?.loading ? 'Đang mở ảnh…' : 'Mở ảnh bài nộp'}</button>}
                      {pageErrors[item.id] && <p role="alert">{pageErrors[item.id]}</p>}
                    </td>
                    <td className="table-muted-cell" data-label="Thời gian nộp">{formatSubmissionDate(item.submittedAt)}</td>
                    <td data-label="Trạng thái">
                      <span className="table-status table-status-active student-history-status">
                        <span aria-hidden="true" />
                        {submissionStatusLabel(item)}
                      </span>
                    </td>
                  </tr>
                  {item.result && (
                    <tr className="student-submission-result-row">
                      <td className="student-history-result-cell" colSpan="4">
                        <details className="student-submission-result">
                          <summary className="student-final-result-heading">
                            <span>{item.result.source === 'AI' ? 'Kết quả AI đã công bố' : 'Kết quả do giáo viên cập nhật'}</span>
                            <strong>{getFinalReviewStatusLabel(item.result.finalStatus)}</strong>
                            <span className="student-result-expand">Xem nhận xét</span>
                            <span className="student-result-collapse">Thu gọn</span>
                          </summary>
                          {item.result.coverageScore != null && <p>Độ bao phủ nội dung: {item.result.coverageScore}%</p>}
                          {item.result.isUpdating && <p role="status">Đang cập nhật theo bài mẫu mới.</p>}
                          {item.result.isUpdating && item.aiJob?.status === 'FAILED' && <p role="alert">Chưa cập nhật được theo bài mẫu mới; kết quả cũ vẫn được giữ.</p>}
                          {item.result.note && <p>{item.result.source === 'TEACHER' ? 'Ghi chú giáo viên' : 'Ghi chú AI'}: {item.result.note}</p>}
                          <p className="sf-teacher-annotation">
                            <strong>Nhận xét:</strong> {item.result.feedback}
                          </p>
                        </details>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {submissions.length > 0 && <StudentPagination view={view} onPage={setPage} label="Phân trang lịch sử nộp bài" />}
    </section>
  )
}

export function StudentSubmissionForm({ assignment, availability, form, hasPreviousSubmissions, errors, request, onFileChange, onMoveFile, onRemoveFile, onCancel, onSubmit }) {
  const isSubmitting = request.status === 'loading'
  const hasValidationErrors = Object.keys(errors).length > 0

  return (
    <section className="assignment-form-card student-submit-card" aria-labelledby="submission-form-title">
      <PaperEdge trigger={form.fileName} />
      <div className="assignment-form-heading student-submit-heading">
        <h2 id="submission-form-title">Nộp bài ghi</h2>
        <p>{assignment.classroom.name} · Hạn nộp: {formatAssignmentDeadline(assignment)}</p>
        <span className={`table-status table-status-${availability.isOpen ? 'active' : 'closed'} student-submit-status`}>
          <span aria-hidden="true" />
          {availability.isOpen ? 'Đang mở' : 'Đã đóng'}
        </span>
      </div>

      {!availability.isOpen ? (
        <>
          <p className="form-submit-message student-submit-closed-message" role="status">{availability.message}</p>
          <div className="assignment-form-actions student-form-actions">
            <Link className="button button-primary" to="/student">
              Về tổng quan học sinh
            </Link>
          </div>
        </>
      ) : (
      <form className="student-submit-form" noValidate onSubmit={onSubmit}>
        {hasValidationErrors && (
          <div className="form-error-summary student-form-error-summary" role="alert">
            <strong>Chưa thể nộp bài.</strong>{' '}
            <span>Kiểm tra file bài ghi rồi thử lại.</span>
          </div>
        )}

        {request.status === 'error' && (
          <div className="form-submit-message form-submit-error student-form-submit-error" role="alert">
            {request.message}
          </div>
        )}

        <div className="form-fields student-fields-grid">
          <div className="form-field form-field-wide student-field">
            <label htmlFor="note-file">
              {hasPreviousSubmissions ? 'Ảnh bài ghi mới' : 'Ảnh bài ghi'} <span aria-hidden="true">*</span>
            </label>
            <div className="sf-upload-control"><svg aria-hidden="true" width="40" height="48" viewBox="0 0 40 48" fill="none"><path d="M5 1h21l9 9v37H5zM26 1v10h9M12 20h16M12 27h16M12 34h9" stroke="currentColor" strokeWidth="1.5" /></svg><span aria-hidden="true">Chọn ảnh bài ghi</span><input
              accept="image/png,image/jpeg,image/webp"
              aria-describedby={errors.file ? 'note-file-help note-file-error' : 'note-file-help'}
              aria-invalid={Boolean(errors.file)}
              id="note-file"
              disabled={isSubmitting}
              name="file"
              multiple
              onChange={onFileChange}
              type="file"
            /></div>
            <p className="form-field-help student-field-help" id="note-file-help">
              Chọn ảnh JPG, JPEG, PNG hoặc WebP; mỗi ảnh tối đa 5 MiB. Các trang được gửi theo thứ tự bên dưới.
            </p>
            {!form.files && form.fileName && (
              <p className="form-field-help student-field-help student-selected-file">Đã chọn: {form.fileName}</p>
            )}
            {form.files?.length > 0 && <ol className="student-selected-pages" aria-label="Thứ tự ảnh bài ghi">
              {form.files.map((file, index) => <li key={`${file.name}-${index}`}>
                <span>Trang {index + 1}: {file.name}</span>
                <button type="button" disabled={isSubmitting || index === 0} onClick={() => onMoveFile?.(index, -1)}>Chuyển lên</button>
                <button type="button" disabled={isSubmitting || index === form.files.length - 1} onClick={() => onMoveFile?.(index, 1)}>Chuyển xuống</button>
                <button type="button" disabled={isSubmitting} onClick={() => onRemoveFile?.(index)}>Bỏ ảnh</button>
              </li>)}
            </ol>}
            {isSubmitting && request.totalCount > 0 && <p role="status">Đã tải {request.uploadedCount ?? 0}/{request.totalCount} ảnh. Đang hoàn tất bài nộp.</p>}
            <FieldError id="note-file-error" message={errors.file} />
          </div>
        </div>

        <div className="assignment-form-actions student-form-actions">
          <button className="button button-outline" type="button" disabled={isSubmitting} onClick={onCancel}>
            Hủy
          </button>
          <button
            aria-busy={isSubmitting}
            className="button button-primary"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? 'Đang nộp...' : hasPreviousSubmissions ? 'Nộp lại' : 'Nộp bài'}
          </button>
        </div>
      </form>
      )}
    </section>
  )
}

export function StudentSubmissionWorkspace({ assignment, service = submissionService }) {
  const auth = useContext(AuthContext)
  const [form, setForm] = useState({ assignmentId: assignment.id, files: [], file: null, fileName: '', fileSizeBytes: 0 })
  const [errors, setErrors] = useState({})
  const [checking, setChecking] = useState(false)
  const [session] = useState(() => createStudentSubmissionSession(assignment.id, service, { studentId: auth?.user?.id ?? 'anonymous' }))
  const { history: historyRequest, submit: submitRequest } = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const [now, setNow] = useState(Date.now)
  const availability = getAssignmentAvailability(assignment, now)
  const submissionHistory = historyRequest.data

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    session.loadHistory()
    return () => session.deactivate()
  }, [session])
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && session.getSnapshot().submit.status !== 'loading') session.loadHistory()
    }, 10000)
    return () => clearInterval(timer)
  }, [session])

  function handleFileChange(event) {
    if (submitRequest.status === 'loading') return
    const selected = Array.from(event.target.files ?? [])
    setForm(current => {
      const files = [...current.files, ...selected]
      return { ...current, files, fileName: files.length === 1 ? files[0].name : `${files.length} ảnh`, fileSizeBytes: files.reduce((total, file) => total + file.size, 0) }
    })
    event.target.value = ''
    setErrors({})
    session.resetSubmit()
  }
  function handleMoveFile(index, direction) {
    setForm(current => {
      const files = [...current.files]
      const [file] = files.splice(index, 1)
      files.splice(index + direction, 0, file)
      return { ...current, files }
    })
  }
  function handleRemoveFile(index) {
    setForm(current => {
      const files = current.files.filter((_, position) => position !== index)
      return { ...current, files, fileName: files.length === 1 ? files[0].name : files.length ? `${files.length} ảnh` : '' }
    })
  }
  async function handleSubmit(event) {
    event.preventDefault()
    if (checking || submitRequest.status === 'loading') return
    const currentAvailability = getAssignmentAvailability(assignment)
    setNow(Date.now())
    if (!currentAvailability.isOpen) { setErrors({ file: currentAvailability.message }); return }
    const nextErrors = validateSubmissionForm(form)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    setChecking(true)
    const contentErrors = await validateSubmissionFileContents(form.files)
    setChecking(false)
    if (Object.keys(contentErrors).length) { setErrors(contentErrors); return }
    await session.submit({ files: form.files, fileName: form.fileName })
  }
  function handleSubmitAnother() {
    setForm(current => ({ ...current, files: [], fileName: '', file: null, fileSizeBytes: 0 }))
    setErrors({})
    session.resetSubmit()
  }
  return <>
    <nav className="breadcrumb" aria-label="Đường dẫn trang"><Link to="/student">Tổng quan học sinh</Link><span aria-hidden="true">/</span><span>Nộp bài ghi</span></nav>
    <StudentProgress assignment={assignment} availability={availability} history={{ status: historyRequest.status, submissions: submissionHistory }} />
    <div className="student-submission-layout sf-submission-folio">
      <div className="student-submit-column">
        {submitRequest.status === 'success' ? <SubmissionSuccess assignment={assignment} canResubmit={availability.isOpen} onSubmitAnother={handleSubmitAnother} request={submitRequest} /> :
          <StudentSubmissionForm assignment={assignment} availability={availability} errors={errors} form={form} hasPreviousSubmissions={submissionHistory.length > 0} onFileChange={handleFileChange} onMoveFile={handleMoveFile} onRemoveFile={handleRemoveFile} onCancel={handleSubmitAnother} onSubmit={handleSubmit} request={checking ? { status: 'loading' } : submitRequest} />}
      </div>
      <div className="student-history-column"><SubmissionHistory message={historyRequest.message} status={historyRequest.status} submissions={submissionHistory} /></div>
    </div>
  </>
}

function StudentSubmissionPage({ currentUser }) {
  const { assignment } = useOutletContext() ?? {}

  if (!assignment) {
    return <SubmissionError message="Bài kiểm tra không khả dụng." />
  }

  return (
    <main className="page-content assignment-page student-page student-submission-page">
      <div className="page-container">
        <StudentSubmissionWorkspace
          key={`${currentUser?.id ?? 'student'}:${assignment.id}`}
          assignment={assignment}
        />
      </div>
    </main>
  )
}

export default StudentSubmissionPage
