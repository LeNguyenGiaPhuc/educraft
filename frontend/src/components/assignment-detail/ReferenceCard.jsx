import { useEffect, useReducer, useRef, useState } from 'react'

import {
  createReferenceEditorState,
  referenceEditorReducer,
} from '../../data/referenceEditorState.js'
import { referenceService } from '../../services/referenceService.js'
import { validateSubmissionForm, validateSubmissionFileContents } from '../../data/submissionValidation.js'
import FieldError from './FieldError.jsx'
import { formatSubmissionDate } from './assignmentDetailView.js'
import { animateTeacherDossier } from '../teacher/teacherMotion.js'
import '../../styles/teacher-reference-archive.css'

export function ReferenceFeedback({ state, successMessage }) {
  if (state.status === 'error') {
    return <div className="form-submit-message form-submit-error" role="alert">{state.message}</div>
  }
  if (state.status === 'success') {
    return <div className="form-submit-message form-submit-success" role="status">{successMessage}</div>
  }
  return null
}

export function ReferenceEditor({ editor, onCancel, onFileChange, onSubmit }) {
  const inputId = editor.mode === 'add'
    ? 'reference-file-add'
    : `reference-file-${editor.referenceId}`
  const helpId = `${inputId}-help`
  const errorId = `${inputId}-error`
  const isAdd = editor.mode === 'add'

  return (
    <form className="reference-form reference-inline-form teacher-reference-form tk-reference-editor" aria-busy={editor.status === 'loading'} noValidate onSubmit={onSubmit}>
      <div className="form-field teacher-field">
        <label htmlFor={inputId}>
          {isAdd ? 'Chọn bài mẫu mới' : 'Chọn file thay thế'} <span aria-hidden="true">*</span>
        </label>
        <input
          accept="image/png,image/jpeg,image/webp"
          aria-describedby={editor.error ? `${helpId} ${errorId}` : helpId}
          aria-invalid={Boolean(editor.error)}
          id={inputId}
          onChange={onFileChange}
          type="file"
          disabled={editor.status === 'loading'}
        />
        <p className="form-field-help" id={helpId}>JPG, JPEG, PNG hoặc WebP, tối đa 5 MiB.</p>
        {editor.file && <p className="form-field-help">Đã chọn: {editor.file.name}</p>}
        <FieldError id={errorId} message={editor.error} />
      </div>

      <ReferenceFeedback
        state={editor}
        successMessage={isAdd ? 'Đã thêm bài mẫu.' : 'Đã thay bài mẫu.'}
      />

      <div className="assignment-form-actions teacher-form-actions">
        <button
          className="button button-outline"
          disabled={editor.status === 'loading'}
          onClick={onCancel}
          type="button"
        >
          Hủy
        </button>
        <button
          aria-busy={editor.status === 'loading'}
          className="button button-primary"
          disabled={editor.status === 'loading'}
          type="submit"
        >
          {editor.status === 'loading'
            ? 'Đang lưu...'
            : isAdd ? 'Thêm bài mẫu' : 'Lưu thay đổi'}
        </button>
      </div>
    </form>
  )
}

function ReferenceEntry({
  reference, readOnly, busy, keepLast, deleteState, editor, dispatchEditor,
  handleFileChange, handleSave, handleDelete,
}) {
  return (
    <li className="reference-entry teacher-reference-entry">
      <div className="reference-file teacher-reference-file">
        <div className="reference-file-details teacher-reference-file-details">
          <strong id={`reference-name-${reference.id}`} title={reference.fileName}>{reference.fileName}</strong>
          <span>Tạo lúc {formatSubmissionDate(reference.uploadedAt)}</span>
          {reference.url && (
            <a href={reference.url} target="_blank" rel="noreferrer">Xem bài mẫu</a>
          )}
        </div>
        {!readOnly && <div className="reference-actions teacher-reference-actions">
          <button
            aria-label="Thay bài mẫu"
            aria-describedby={`reference-name-${reference.id}`}
            className="icon-button reference-action-button"
            disabled={busy}
            onClick={() => dispatchEditor({
              type: 'OPEN_REPLACE',
              referenceId: reference.id,
            })}
            title="Thay bài mẫu"
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M4 20h4l11-11-4-4L4 16v4Z" />
              <path d="m13.5 6.5 4 4" />
            </svg>
          </button>
          <button
            aria-label="Xóa bài mẫu"
            aria-describedby={`reference-name-${reference.id}`}
            aria-busy={deleteState.status === 'loading' && deleteState.referenceId === reference.id}
            className="icon-button reference-action-button reference-action-delete"
            disabled={busy || keepLast}
            onClick={() => handleDelete(reference.id)}
            title="Xóa bài mẫu"
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M4 7h16" />
              <path d="M9 7V4h6v3" />
              <path d="m6 7 1 13h10l1-13" />
              <path d="M10 11v5M14 11v5" />
            </svg>
          </button>
        </div>}
      </div>
      {!readOnly && editor.mode === 'replace' && editor.referenceId === reference.id && (
        <ReferenceEditor
          editor={editor}
          onCancel={() => dispatchEditor({ type: 'CLOSE' })}
          onFileChange={handleFileChange}
          onSubmit={handleSave}
        />
      )}
      {deleteState.status === 'error' && deleteState.referenceId === reference.id && (
        <ReferenceFeedback state={deleteState} successMessage="" />
      )}
    </li>
  )
}

function useReferenceActions(assignment, onChanged, readOnly, keepLast) {
  const [editor, dispatchEditor] = useReducer(
    referenceEditorReducer,
    undefined,
    createReferenceEditorState,
  )
  const [deleteState, setDeleteState] = useState({ status: 'idle', referenceId: null })
  const busy = editor.status === 'loading' || deleteState.status === 'loading'
  function handleFileChange(event) {
    dispatchEditor({ type: 'SELECT_FILE', file: event.target.files?.[0] ?? null })
  }

  async function handleSave(event) {
    event.preventDefault()
    if (busy || readOnly) return
    setDeleteState({ status: 'idle', referenceId: null })
    dispatchEditor({ type: 'REQUEST_START' })
    const validationError = !editor.file ? 'Chọn bài mẫu của giáo viên để tải lên.'
      : validateSubmissionForm({ files: [editor.file] }).file
        ?? (await validateSubmissionFileContents([editor.file])).file
    if (validationError) {
      dispatchEditor({ type: 'VALIDATION_ERROR', message: validationError })
      return
    }

    try {
      if (editor.mode === 'replace') {
        await referenceService.replaceReference(
          assignment.id,
          editor.referenceId,
          editor.file,
          editor.file.name,
        )
      } else {
        await referenceService.uploadReference(assignment.id, editor.file, editor.file.name)
      }
      dispatchEditor({
        type: 'REQUEST_SUCCESS',
        message: editor.mode === 'replace' ? 'Đã thay bài mẫu.' : 'Đã thêm bài mẫu.',
      })
      onChanged()
    } catch (requestError) {
      dispatchEditor({
        type: 'REQUEST_ERROR',
        message: requestError?.message ?? (editor.mode === 'replace'
          ? 'Không thể thay bài mẫu lúc này. Vui lòng thử lại.'
          : 'Không thể thêm bài mẫu lúc này. Vui lòng thử lại.'),
      })
    }
  }

  async function handleDelete(referenceId) {
    if (busy || readOnly || keepLast) return
    if (typeof window !== 'undefined' && !window.confirm('Bạn có chắc muốn xóa bài mẫu này không?')) return

    dispatchEditor({ type: 'CLOSE' })
    setDeleteState({ status: 'loading', referenceId })
    try {
      await referenceService.deleteReference(assignment.id, referenceId)
      setDeleteState({ status: 'idle', referenceId: null })
      dispatchEditor({ type: 'REQUEST_SUCCESS', message: 'Đã xóa bài mẫu.' })
      onChanged()
    } catch (requestError) {
      setDeleteState({
        status: 'error',
        referenceId,
        message: requestError?.message ?? 'Không thể xóa bài mẫu lúc này. Vui lòng thử lại.',
      })
    }
  }

  return { editor, dispatchEditor, deleteState, busy, handleFileChange, handleSave, handleDelete }
}

function ReferenceActions({ actions, keepLast, atLimit }) {
  const { editor, dispatchEditor, busy, handleFileChange, handleSave } = actions
  if (atLimit) return <p role="status">Đã đủ 4 ảnh bài mẫu. Có thể thay hoặc xóa ảnh hiện có.</p>
  return (
    <>
      {editor.mode === 'add' ? (
        <ReferenceEditor
          editor={editor}
          onCancel={() => dispatchEditor({ type: 'CLOSE' })}
          onFileChange={handleFileChange}
          onSubmit={handleSave}
        />
      ) : (
        <button
          className="button button-outline reference-add-button teacher-reference-add-button"
          disabled={busy}
          onClick={() => dispatchEditor({ type: 'OPEN_ADD' })}
          type="button"
        >
          + Thêm bài mẫu
        </button>
      )}
      {keepLast && <p role="note">Đã có lượt nộp. Cần giữ ít nhất một ảnh mẫu. Bạn có thể thay ảnh này.</p>}
    </>
  )
}

function ReferenceAnalysisStatus({ job }) {
  const messages = {
    DONE: 'AI đã chuẩn bị xong bài mẫu.',
    FAILED: 'AI chưa phân tích được bài mẫu. Bài nộp đang chờ.',
  }
  return <p role="status" aria-live="polite">{messages[job?.status] ?? 'AI đang chuẩn bị bài mẫu.'}</p>
}

export function ReferenceCard({ assignment, references = [], onChanged }) {
  const readOnly = assignment.classStatus === 'ARCHIVED'
  const atLimit = references.length >= 4
  const keepLast = references.length === 1 && assignment.submissions?.length > 0
  const actions = useReferenceActions(assignment, onChanged, readOnly, keepLast)
  const { editor } = actions
  const paperEdge = useRef(null)
  useEffect(() => {
    if (editor.notice?.status === 'success') return animateTeacherDossier(paperEdge.current)
  }, [editor.notice])

  return (
    <section className="assignment-detail-card teacher-detail-card teacher-reference-card tk-reference-archive" aria-labelledby="reference-title">
      <div className="tk-reference-paper-edge" ref={paperEdge} aria-hidden="true" />
      <div className="assignment-detail-card-heading teacher-detail-card-heading">
        <div>
          <h2 id="reference-title">Bài mẫu của giáo viên</h2>
        </div>
        <span className="detail-card-label teacher-count-label">{references.length} bài mẫu</span>
      </div>

      <p className="assignment-detail-card-description">
        Ảnh bài mẫu được AI phân tích tự động để đối chiếu với bài nộp.
      </p>
      {readOnly && <p role="status">Lớp đã kết thúc. Bài mẫu chỉ xem được.</p>}

      {references.length > 0 && <ReferenceAnalysisStatus job={assignment.referenceAiJob} />}

      <ReferenceFeedback
        state={editor.notice ?? { status: 'idle' }}
        successMessage={editor.notice?.message ?? ''}
      />

      {references.length === 0 ? (
        <div className="reference-empty teacher-reference-empty">Chưa có bài mẫu cho bài kiểm tra này.</div>
      ) : (
        <div className="reference-list teacher-reference-list" role="region" aria-label="Danh sách bài mẫu đã tải" tabIndex={0}>
          <ul className="tk-reference-records">
            {references.map(reference => (
              <ReferenceEntry key={reference.id} reference={reference} readOnly={readOnly}
                keepLast={keepLast} {...actions} />
            ))}
          </ul>
        </div>
      )}

      {!readOnly && <ReferenceActions actions={actions} keepLast={keepLast} atLimit={atLimit} />}
    </section>
  )
}
