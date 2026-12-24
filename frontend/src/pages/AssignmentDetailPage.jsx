import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'

import AiResultCard from '../components/assignment-detail/AiResultCard.jsx'
import AssignmentEditor from '../components/assignment-detail/AssignmentEditor.jsx'
import {
  ReferenceCard,
  ReferenceEditor,
  ReferenceFeedback,
} from '../components/assignment-detail/ReferenceCard.jsx'
import SubmissionList from '../components/assignment-detail/SubmissionList.jsx'
import SubmissionReviewPanel from '../components/assignment-detail/SubmissionReviewPanel.jsx'
import SubmissionEvidence from '../components/assignment-detail/SubmissionEvidence.jsx'
import AssignmentSubmissionTable from '../components/assignment-detail/AssignmentSubmissionTable.jsx'
import { assignmentDetailFailure } from '../data/assignmentDetailState.js'
import '../styles/teacher-assignment-detail.css'
import PageErrorState from '../components/PageErrorState.jsx'
import { formatAssignmentDeadline } from '../data/assignmentDeadline.js'
import {
  mapTeacherSubmission,
} from '../data/teacherSubmissionView.js'
import { assignmentService } from '../services/assignmentService.js'
import { referenceService } from '../services/referenceService.js'
import { submissionService } from '../services/submissionService.js'

export {
  AiResultCard,
  ReferenceCard,
  ReferenceEditor,
  ReferenceFeedback,
  SubmissionList,
  SubmissionReviewPanel,
}

function mapAssignment(assignment = {}, classroom) {
  const statusLabels = {
    OPEN: { label: 'Đang mở', tone: 'active' },
    CLOSED: { label: 'Đã đóng', tone: 'closed' },
    DRAFT: { label: 'Bản nháp', tone: 'warning' },
  }
  const status = statusLabels[assignment.status] ?? statusLabels.DRAFT

  return {
    id: assignment.id,
    classId: assignment.class_id,
    title: assignment.title ?? 'Chưa có tên',
    dueAt: assignment.due_at,
    dueDate: formatAssignmentDeadline({ dueAt: assignment.due_at }),
    threshold: `${Number(assignment.coverage_threshold ?? 0)}%`,
    coverageThreshold: Number(assignment.coverage_threshold ?? 0),
    status: assignment.status ?? 'DRAFT',
    classStatus: assignment.class_status ?? classroom?.status ?? 'ACTIVE',
    statusLabel: status.label,
    statusTone: status.tone,
    referenceAiJob: assignment.reference_ai_job ?? null,
    classroom,
  }
}

function mapReference(reference = {}) {
  return {
    id: reference.id,
    fileName: reference.original_filename ?? 'Bài mẫu',
    uploadedAt: reference.created_at,
    url: reference.signed_url ?? '',
  }
}

function AssignmentDetailError({ message }) {
  return (
    <PageErrorState
      kicker="Chi tiết bài kiểm tra"
      message={message}
      title="Không thể mở bài kiểm tra"
    />
  )
}

export function AssignmentSubmissionDetail({ detail, submission, onRefresh }) {
  return <div className="tk-detail-review-grid">
    <SubmissionEvidence submission={submission} references={detail.references} />
    <SubmissionReviewPanel key={submission.id} assignmentId={detail.id}
      coverageThreshold={detail.coverageThreshold} onReviewed={onRefresh}
      submission={submission} classStatus={detail.classStatus} backgroundMode />
  </div>
}

export function AssignmentDetailWorkspace({ detail, onRefresh, submissionId = null }) {
  const navigate = useNavigate()
  const [selectedDetail, setSelectedDetail] = useState(null)
  const [detailError, setDetailError] = useState('')
  const [isEditing, setIsEditing] = useState(false)
  const [deleteState, setDeleteState] = useState({ status: 'idle' })
  const [section, setSection] = useState('review')
  const hasProtectedData = detail.references.length > 0 || detail.submissions.length > 0
  const selectedRow = submissionId ? detail.submissions.find(row => row.id === submissionId) : null
  const selectedSubmission = selectedRow && selectedDetail?.id === selectedRow.id
    ? { ...selectedRow, files: selectedDetail.files, fileUrl: selectedDetail.fileUrl }
    : selectedRow
  useEffect(() => {
    if (!selectedRow?.id) return undefined
    let active = true
    submissionService.getSubmission(selectedRow.id)
      .then(value => { if (active) setSelectedDetail(mapTeacherSubmission(value)) })
      .catch(() => { if (active) { setSelectedDetail(null); setDetailError('Không thể tải lượt nộp này.') } })
    return () => { active = false }
  }, [selectedRow?.id])
  function handleFolderKey(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'review' : event.key === 'End' ? 'references' : section === 'review' ? 'references' : 'review'
    setSection(next)
    document.getElementById(next === 'review' ? 'assignment-review-tab' : 'assignment-references-tab')?.focus()
  }

  async function handleDeleteAssignment() {
    if (typeof window !== 'undefined' && !window.confirm('Bạn có chắc muốn xóa bài kiểm tra này không?')) return
    setDeleteState({ status: 'loading' })
    try {
      await assignmentService.deleteAssignment(detail.id)
      navigate(`/classes/${detail.classroom.id}`)
    } catch (error) {
      setDeleteState({ status: 'error', message: error?.message ?? 'Không thể xóa bài kiểm tra.' })
    }
  }

  return (
    <div className="tk-assignment-detail">
      <nav className="breadcrumb teacher-breadcrumb" aria-label="Đường dẫn trang">
        <Link to={`/classes/${detail.classroom.id}`}>{detail.classroom.name}</Link>
        <span aria-hidden="true">/</span>
        {submissionId ? <><Link to={`/classes/${detail.classroom.id}/assignments/${detail.id}`}>{detail.title}</Link><span aria-hidden="true">/</span><span>Chi tiết lượt nộp</span></>
          : <span>Chi tiết bài kiểm tra</span>}
      </nav>

      <section className="assignment-detail-hero teacher-assignment-hero" aria-labelledby="assignment-detail-title">
        {!isEditing || detail.classStatus === 'ARCHIVED' ? (
          <div className="teacher-assignment-hero-content">
            <div className="teacher-assignment-summary">
              <h1 id="assignment-detail-title">{detail.title}</h1>
              <div className="teacher-assignment-meta" aria-label="Thông tin bài kiểm tra">
                <span>Hạn nộp: {detail.dueDate}</span>
                <span>Ngưỡng đạt: {detail.threshold}</span>
                <span>{detail.statusLabel}</span>
                <span>{detail.submissions.length} lượt nộp đã tải</span>
              </div>
              {detail.classStatus === 'ARCHIVED' && <p role="status">Lớp đã kết thúc. Bài kiểm tra và kết quả chỉ xem được.</p>}
            </div>
            <div className="teacher-assignment-actions">
              <div className="teacher-assignment-action-buttons">
                {detail.classStatus !== 'ARCHIVED' && <button className="button button-outline" onClick={() => setIsEditing(true)} type="button">Chỉnh sửa</button>}
                <button
                  aria-describedby={hasProtectedData ? 'assignment-delete-help' : undefined}
                  className="button button-danger"
                  disabled={detail.classStatus === 'ARCHIVED' || deleteState.status === 'loading' || hasProtectedData}
                  onClick={handleDeleteAssignment}
                  title={hasProtectedData ? 'Không thể xóa bài kiểm tra đã có bài mẫu hoặc bài nộp.' : undefined}
                  type="button"
                >
                  {deleteState.status === 'loading' ? 'Đang xóa...' : 'Xóa'}
                </button>
              </div>
              {hasProtectedData && (
                <p className="form-field-help assignment-delete-help" id="assignment-delete-help" role="note">
                  Không thể xóa bài kiểm tra đã có bài mẫu hoặc bài nộp.
                </p>
              )}
              {deleteState.status === 'error' && <p className="form-field-error" role="alert">{deleteState.message}</p>}
            </div>
          </div>
        ) : (
          <AssignmentEditor
            assignment={detail}
            onCancel={() => setIsEditing(false)}
            onSaved={() => { setIsEditing(false); onRefresh() }}
          />
        )}
      </section>

      {submissionId ? <section className="tk-attempt-detail">
        <Link className="tk-record-link" to={`/classes/${detail.classroom.id}/assignments/${detail.id}`}>← Về danh sách lượt nộp</Link>
        {detailError ? <p role="alert">{detailError}</p> : !selectedRow ? <p role="alert">Không tìm thấy lượt nộp trong bài kiểm tra này.</p>
          : !selectedDetail || selectedDetail.id !== selectedRow.id ? <p role="status">Đang tải chi tiết lượt nộp…</p>
            : <AssignmentSubmissionDetail detail={detail} submission={selectedSubmission} onRefresh={onRefresh} />}
      </section> : <><div className="tk-detail-folders" role="tablist" aria-label="Hồ sơ bài kiểm tra">
        <button id="assignment-review-tab" role="tab" aria-selected={section === 'review'} tabIndex={section === 'review' ? 0 : -1} onKeyDown={handleFolderKey} aria-controls="assignment-review-section" type="button" onClick={() => setSection('review')}>Lượt nộp ({detail.submissions.length})</button>
        <button id="assignment-references-tab" role="tab" aria-selected={section === 'references'} tabIndex={section === 'references' ? 0 : -1} onKeyDown={handleFolderKey} aria-controls="assignment-reference-section" type="button" onClick={() => setSection('references')}>Bài mẫu ({detail.references.length})</button>
      </div>
      <section id="assignment-reference-section" role="tabpanel" aria-labelledby="assignment-references-tab" hidden={section !== 'references'}>
        <ReferenceCard assignment={detail} onChanged={onRefresh} references={detail.references} />
      </section>
      <section id="assignment-review-section" role="tabpanel" aria-labelledby="assignment-review-tab" hidden={section !== 'review'}>
        <AssignmentSubmissionTable assignmentId={detail.id} classId={detail.classroom.id} submissions={detail.submissions} />
      </section>
      </>}
    </div>
  )
}

function AssignmentDetailPage() {
  const { assignmentId, submissionId } = useParams()
  const outletContext = useOutletContext()
  const classroom = outletContext?.classroom ?? null
  const [reloadToken, setReloadToken] = useState(0)
  const [state, setState] = useState({ status: 'loading', detail: null, assignmentId: null })

  useEffect(() => {
    let isMounted = true

    Promise.all([
      assignmentService.getAssignment(assignmentId),
      referenceService.listReferences(assignmentId),
      submissionService.listSubmissions(assignmentId),
    ])
      .then(([assignment, references, submissions]) => {
        if (isMounted) {
          const classInfo = classroom ?? {
            id: assignment.class_id,
            code: assignment.class_id,
            name: 'Lớp học',
          }
          setState({
            status: 'success',
            assignmentId,
            detail: {
              ...mapAssignment(assignment, classInfo),
              references: (references ?? []).map(mapReference),
              submissions: (submissions ?? []).map(mapTeacherSubmission),
            },
          })
        }
      })
      .catch((error) => {
        if (isMounted) {
          setState(current => assignmentDetailFailure(current, assignmentId, error?.message ?? 'Không thể tải chi tiết bài kiểm tra.', error?.status))
        }
      })

    return () => { isMounted = false }
  }, [assignmentId, classroom, reloadToken])

  useEffect(() => {
    if (state.status !== 'success' || state.assignmentId !== assignmentId) return undefined
    let active = true
    const timer = setInterval(async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const [rows, assignment] = await Promise.all([
          submissionService.listSubmissions(assignmentId),
          assignmentService.getAssignment(assignmentId),
        ])
        if (active) setState(current => current.assignmentId === assignmentId && current.detail
          ? { ...current, detail: { ...current.detail,
            classStatus: assignment.class_status ?? current.detail.classStatus,
            referenceAiJob: assignment.reference_ai_job ?? null,
            submissions: (rows ?? []).map(mapTeacherSubmission),
          } }
          : current)
      } catch { /* The current list remains usable; the next poll retries. */ }
    }, 10000)
    return () => { active = false; clearInterval(timer) }
  }, [assignmentId, state.status, state.assignmentId])

  useEffect(() => {
    if (state.status !== 'success' || state.assignmentId !== assignmentId) return undefined
    let active = true
    let refreshing = false
    async function refreshReferenceUrls() {
      if (!active || refreshing || document.visibilityState === 'hidden') return
      refreshing = true
      try {
        const references = await referenceService.listReferences(assignmentId)
        if (active) setState(current => current.assignmentId === assignmentId && current.detail
          ? { ...current, detail: { ...current.detail, references: (references ?? []).map(mapReference) } }
          : current)
      } catch { /* Keep existing evidence links until the next refresh. */ }
      finally { refreshing = false }
    }
    const timer = setInterval(refreshReferenceUrls, 240000)
    document.addEventListener('visibilitychange', refreshReferenceUrls)
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refreshReferenceUrls) }
  }, [assignmentId, state.status, state.assignmentId])

  if (state.assignmentId === assignmentId && state.status === 'error') return <AssignmentDetailError message={state.message} />

  if (state.assignmentId !== assignmentId || state.status === 'loading' || !state.detail) {
    return (
      <main className="page-content assignment-detail-page teacher-page teacher-assignment-detail-page">
        <div className="page-container">
          <section className="state-panel" aria-live="polite" aria-busy="true">
            <p className="state-kicker">Chi tiết bài kiểm tra</p>
            <h1>Đang tải dữ liệu...</h1>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main className="page-content assignment-detail-page teacher-page teacher-assignment-detail-page">
      <div className="page-container">
        {state.refreshError && <div className="tk-detail-refresh-error" role="alert"><p>Không thể làm mới dữ liệu: {state.refreshError}. Các nhận xét đang nhập vẫn được giữ trong phiên hiện tại.</p><button type="button" onClick={() => setReloadToken(current => current + 1)}>Thử làm mới lại</button></div>}
        <AssignmentDetailWorkspace
          key={`${state.detail.id}:${submissionId ?? 'list'}`}
          detail={state.detail}
          submissionId={submissionId}
          onRefresh={() => setReloadToken((current) => current + 1)}
        />
      </div>
    </main>
  )
}

export default AssignmentDetailPage
