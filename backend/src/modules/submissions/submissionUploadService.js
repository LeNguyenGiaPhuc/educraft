import { AppError } from '../../common/errors.js'
import { normalizeFilenameEncoding } from '../storage/filenameEncoding.js'

const FILE_COLUMNS = 'id,upload_id,client_file_key,storage_path,original_filename,mime_type,size_bytes,created_at'
const SESSION_COLUMNS = 'id,assignment_id,student_id,status,submission_id,created_at,expires_at'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function requireStudent(auth) {
  if (auth?.profile?.role !== 'STUDENT' || !auth.profile.id || !auth.supabase) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền nộp bài.')
  }
  return { supabase: auth.supabase, studentId: auth.profile.id }
}

function databaseFailure() {
  return new AppError(500, 'UPLOAD_DATABASE_FAILED', 'Không thể lưu lượt tải ảnh.')
}

function mapRpcError(error) {
  const code = String(error?.message ?? '')
  if (code === 'ASSIGNMENT_EXPIRED' || code === 'ASSIGNMENT_UNAVAILABLE' || code === 'ASSIGNMENT_CLOSED') {
    return new AppError(409, code, 'Bài kiểm tra đã đóng hoặc hết hạn nộp.')
  }
  if (code === 'UPLOAD_EXPIRED') return new AppError(409, code, 'Phiên tải ảnh đã hết hạn.')
  if (code === 'CLASS_ARCHIVED') return new AppError(409, code, 'Lớp đã kết thúc, không nhận bài nộp mới.')
  if (code === 'UPLOAD_INCOMPLETE') return new AppError(409, code, 'Chưa tải đủ ảnh để hoàn tất bài nộp.')
  if (code === 'UPLOAD_NOT_FOUND') return new AppError(404, code, 'Không tìm thấy phiên tải ảnh.')
  if (code === 'STUDENT_NOT_ENROLLED' || code === 'SUBMISSION_ROLE_FORBIDDEN' || code === 'AUTH_REQUIRED') {
    return new AppError(403, code, 'Bạn không còn quyền nộp bài này.')
  }
  return databaseFailure()
}

export function createSubmissionUploadService({ storageService, adminClient, submissionService, logger = console }) {
  async function readSession(supabase, studentId, uploadId) {
    const result = await supabase.from('submission_upload_sessions')
      .select(SESSION_COLUMNS).eq('id', uploadId).eq('student_id', studentId).maybeSingle()
    if (result.error) throw databaseFailure()
    if (!result.data) throw new AppError(404, 'UPLOAD_NOT_FOUND', 'Không tìm thấy phiên tải ảnh.')
    return result.data
  }

  async function assertOpen(auth, uploadId) {
    const { supabase, studentId } = requireStudent(auth)
    const session = await readSession(supabase, studentId, uploadId)
    if (session.status !== 'OPEN' || new Date(session.expires_at).getTime() <= Date.now()) {
      throw new AppError(409, 'UPLOAD_EXPIRED', 'Phiên tải ảnh đã hết hạn.')
    }
  }

  async function readFiles(supabase, uploadId) {
    const result = await supabase.from('submission_upload_files')
      .select(FILE_COLUMNS).eq('upload_id', uploadId).order('created_at', { ascending: true })
    if (result.error) throw databaseFailure()
    return result.data ?? []
  }

  async function findFile(supabase, uploadId, clientFileKey) {
    const result = await supabase.from('submission_upload_files')
      .select(FILE_COLUMNS).eq('upload_id', uploadId).eq('client_file_key', clientFileKey).maybeSingle()
    if (result.error) throw databaseFailure()
    return result.data
  }

  return {
    assertOpen,
    async start(auth, assignmentId) {
      const { supabase } = requireStudent(auth)
      const result = await supabase.rpc('start_submission_upload', { target_assignment_id: assignmentId })
      if (result.error) throw mapRpcError(result.error)
      if (!result.data?.id) throw databaseFailure()
      return result.data
    },

    async get(auth, uploadId) {
      const { supabase, studentId } = requireStudent(auth)
      const session = await readSession(supabase, studentId, uploadId)
      return { ...session, files: await readFiles(supabase, uploadId) }
    },

    async addFile(auth, uploadId, file, clientFileKey) {
      const { supabase } = requireStudent(auth)
      if (!uuidPattern.test(clientFileKey)) {
        throw new AppError(400, 'INVALID_FILE_KEY', 'Mã ảnh tải lên không hợp lệ.')
      }
      await assertOpen(auth, uploadId)
      const existing = await findFile(supabase, uploadId, clientFileKey)
      if (existing) return existing

      const uploaded = await storageService.uploadSubmissionFile({
        client: supabase, submissionId: uploadId, file,
      })
      const value = {
        upload_id: uploadId,
        client_file_key: clientFileKey,
        storage_path: uploaded.path,
        original_filename: normalizeFilenameEncoding(uploaded.originalFilename),
        mime_type: uploaded.mimeType,
        size_bytes: uploaded.sizeBytes,
      }
      let result
      try {
        result = await supabase.from('submission_upload_files')
          .insert(value).select(FILE_COLUMNS).single()
      } catch (error) {
        result = { error }
      }
      if (result.error || !result.data) {
        try {
          await storageService.rollbackUploadedFile(uploaded)
        } catch (error) {
          logger.error({ event: 'upload_page_cleanup_failed', uploadId, path: uploaded.path, code: error?.code })
          throw new AppError(500, 'UPLOAD_CLEANUP_FAILED', 'Ảnh chưa được ghi nhận và chưa thể dọn khỏi lưu trữ.')
        }
        if (result.error?.code === '23505') {
          const saved = await findFile(supabase, uploadId, clientFileKey)
          if (saved) return saved
        }
        throw databaseFailure()
      }
      return result.data
    },

    async complete(auth, uploadId, orderedFileIds) {
      const { supabase, studentId } = requireStudent(auth)
      await readSession(supabase, studentId, uploadId)
      if (!Array.isArray(orderedFileIds) || orderedFileIds.length === 0
        || orderedFileIds.some(id => !uuidPattern.test(id))) {
        throw new AppError(400, 'UPLOAD_FILES_REQUIRED', 'Chọn ít nhất một ảnh hợp lệ.')
      }
      const result = await supabase.rpc('complete_submission_upload', {
        target_upload_id: uploadId, ordered_file_ids: orderedFileIds,
      })
      if (result.error) throw mapRpcError(result.error)
      if (!result.data?.id) throw databaseFailure()
      return submissionService.getSubmission(auth, result.data.id)
    },

    async cleanupExpired() {
      const result = await adminClient.from('submission_upload_sessions')
        .select('id,status,submission_id,expires_at').is('cleaned_at', null)
        .or(`status.eq.COMPLETED,status.eq.EXPIRED,expires_at.lt.${new Date().toISOString()}`)
        .limit(100)
      if (result.error) throw databaseFailure()
      for (const session of result.data ?? []) {
        if (session.status === 'OPEN' && new Date(session.expires_at).getTime() > Date.now()) continue
        try {
          const paths = await storageService.listSubmissionSessionFiles({ client: adminClient, uploadId: session.id })
          let unused = paths
          if (session.status === 'COMPLETED') {
            const saved = await adminClient.from('submission_files')
              .select('storage_path').eq('submission_id', session.submission_id)
            if (saved.error) throw saved.error
            const kept = new Set((saved.data ?? []).map(file => file.storage_path))
            unused = paths.filter(path => !kept.has(path))
          }
          if (unused.length) await storageService.removeSubmissionFiles({ client: adminClient, paths: unused })
          const mark = await adminClient.from('submission_upload_sessions')
            .update({ status: session.status === 'OPEN' ? 'EXPIRED' : session.status, cleaned_at: new Date().toISOString() })
            .eq('id', session.id).eq('status', session.status)
          if (mark.error) throw mark.error
        } catch (error) {
          logger.error({ event: 'expired_upload_cleanup_failed', uploadId: session.id, code: error?.code })
        }
      }
    },
  }
}
