import { mapStudentSubmission, mapStudentSubmissions } from '../services/studentSubmissionAdapter.js'

async function pageKey(file, index) {
  if (!crypto.subtle) return crypto.randomUUID()
  const bytes = typeof file.arrayBuffer === 'function' ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array()
  const label = new TextEncoder().encode(`${index}:${file.name}:${file.size}:${file.lastModified}:`)
  const input = new Uint8Array(label.length + bytes.length)
  input.set(label)
  input.set(bytes, label.length)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  hash[6] = (hash[6] & 0x0f) | 0x80
  hash[8] = (hash[8] & 0x3f) | 0x80
  const value = [...hash.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}

/** One mounted assignment session. The server owns upload progress across remounts. */
export function createStudentSubmissionSession(assignmentId, service, { storage, studentId = 'anonymous' } = {}) {
  let active = true, generation = 0, pending = false
  let uploadId = null, uploadIdentity = null
  const storageKey = `educraft-upload:${studentId}:${assignmentId}`
  let savedStorage = storage
  if (savedStorage === undefined) {
    try { savedStorage = globalThis.sessionStorage } catch { savedStorage = null }
  }
  const readUpload = () => { try { const raw = savedStorage?.getItem(storageKey); return raw ? JSON.parse(raw) : null } catch { return null } }
  const saveUpload = record => { try { savedStorage?.setItem(storageKey, JSON.stringify(record)) } catch { /* The server still owns this session. */ } }
  const clearUploadId = () => { try { savedStorage?.removeItem(storageKey) } catch { /* Ignore unavailable browser storage. */ } }
  const fileKeys = new WeakMap()
  let snapshot = { history: { status: 'loading', data: [] }, submit: { status: 'idle' } }
  const confirmed = new Map()
  const listeners = new Set()
  const belongsHere = row => row && typeof row.id === 'string' && row.id && (!row.assignment_id || row.assignment_id === assignmentId)
  const publish = (next) => { snapshot = next; listeners.forEach(listener => listener()) }
  const merge = (rows) => {
    const ids = new Set(rows.map(row => row.id))
    return [...rows, ...[...confirmed.values()].filter(row => !ids.has(row.id))]
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    deactivate() { active = false; generation++ },
    resetSubmit() { if (active && !pending) publish({ ...snapshot, submit: { status: 'idle' } }) },
    async loadHistory() {
      active = true
      const token = ++generation
      try {
        const rows = await service.listMySubmissions(assignmentId)
        if (!Array.isArray(rows) || rows.some(row => !belongsHere(row))) throw new Error('Không thể xác minh lịch sử của bài kiểm tra này.')
        if (active && token === generation) publish({ ...snapshot, history: { status: 'success', data: merge(mapStudentSubmissions(rows)) } })
      } catch (error) {
        if (active && token === generation) publish({ ...snapshot, history: { status: 'error', data: merge(snapshot.history.data), message: error.message ?? 'Không thể tải lịch sử nộp bài.' } })
      }
    },
    async submit({ file, fileName, files }) {
      if (!active || pending) return false
      pending = true
      const token = generation
      publish({ ...snapshot, submit: { status: 'loading' } })
      try {
        let result
        if (Array.isArray(files)) {
          const selectedKeys = []
          for (const [index, page] of files.entries()) selectedKeys.push(await pageKey(page, index))
          const selectedIdentity = selectedKeys.join(':')
          const saved = readUpload()
          if (uploadId && uploadIdentity !== selectedIdentity) {
            uploadId = null
            clearUploadId()
          }
          if (!uploadId && saved?.identity === selectedIdentity) {
            uploadId = saved.id
            uploadIdentity = selectedIdentity
          } else if (!uploadId && saved) clearUploadId()
          if (uploadId) {
            try {
              const previous = await service.getUpload(uploadId)
              if (previous.student_id && previous.student_id !== studentId) {
                uploadId = null
                uploadIdentity = null
                clearUploadId()
              } else if (previous.status === 'COMPLETED' && previous.submission_id) {
                result = await service.getSubmission(previous.submission_id)
              } else if (previous.status !== 'OPEN') {
                uploadId = null
                uploadIdentity = null
                clearUploadId()
              }
            } catch (error) {
              if (error?.code !== 'UPLOAD_NOT_FOUND' && error?.code !== 'UPLOAD_EXPIRED') throw error
              uploadId = null
              uploadIdentity = null
              clearUploadId()
            }
          }
          if (!result && !uploadId) {
            const upload = await service.startUpload(assignmentId)
            uploadId = upload.id
            uploadIdentity = selectedIdentity
            saveUpload({ id: uploadId, identity: selectedIdentity })
          }
          if (!result) {
            const uploaded = []
            for (const [index, page] of files.entries()) {
              let key = fileKeys.get(page)
              if (!key) {
                key = selectedKeys[index]
                fileKeys.set(page, key)
              }
              uploaded.push(await service.uploadPage(uploadId, page, key))
              if (active && token === generation) {
                publish({ ...snapshot, submit: {
                  status: 'loading', uploadedCount: uploaded.length, totalCount: files.length,
                } })
              }
            }
            result = await service.completeUpload(uploadId, uploaded.map(page => page.id))
          }
        } else {
          result = await service.createSubmission(assignmentId, file, fileName)
        }
        if (!active || token !== generation) return false
        if (!belongsHere(result)) throw new Error('Không thể xác minh bài nộp vừa gửi. Vui lòng kiểm tra lại trước khi thử lại.')
        if (Array.isArray(files)) { uploadId = null; uploadIdentity = null; clearUploadId() }
        const saved = mapStudentSubmission(result)
        confirmed.set(saved.id, saved)
        publish({ history: { ...snapshot.history, data: merge(snapshot.history.data) }, submit: { status: 'success', data: { ...saved, fileName } } })
        return true
      } catch (error) {
        if (active && token === generation) publish({ ...snapshot, submit: { status: 'error', message: error.message ?? 'Không thể nộp bài lúc này. Vui lòng thử lại.' } })
        return false
      } finally { pending = false }
    },
  }
}
