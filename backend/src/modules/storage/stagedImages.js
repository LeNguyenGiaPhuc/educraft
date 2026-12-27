import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AppError } from '../../common/errors.js'
import { decodeImageFile, IMAGE_MIME_TYPES } from './imageUpload.js'

const metadata = z.object({
  staging_id: z.uuid(),
  filename: z.string().trim().min(1).max(255).regex(/^[^/\\\0]+$/),
  mime_type: z.enum(IMAGE_MIME_TYPES),
  client_file_key: z.uuid().optional(),
}).strict()

// Paths are reconstructed from authenticated identity and validated route parameters.
// A signed URL never grants access to the permanent reference or submission buckets.
function objectName(request, id) {
  const { assignmentId, uploadId } = request.validated.params
  const scope = assignmentId ? 'reference_' + assignmentId : 'page_' + uploadId
  return request.auth.profile.id + '_' + scope + '_' + id
}

export function createStagedImages(adminClient) {
  const bucket = () => adminClient.storage.from('educraft-image-staging')

  async function sign(request) {
    const staging_id = randomUUID()
    const { data, error } = await bucket().createSignedUploadUrl(objectName(request, staging_id))
    if (error || !data?.signedUrl) {
      throw new AppError(503, 'UPLOAD_SIGN_FAILED', 'Chưa thể tạo liên kết tải ảnh. Vui lòng thử lại.')
    }
    return { staging_id, signed_url: data.signedUrl }
  }

  async function remove(paths) {
    const { error } = await bucket().remove(paths)
    if (error) throw error
  }

  function receive(multipart) {
    return async (request, response, next) => {
      if (!request.is('application/json')) return multipart(request, response, next)
      const parsed = metadata.safeParse(request.body)
      if (!parsed.success) throw new AppError(400, 'INVALID_IMAGE_UPLOAD', 'Thông tin ảnh không hợp lệ.')
      const { staging_id, filename, mime_type, client_file_key } = parsed.data
      const path = objectName(request, staging_id)
      const { data, error } = await bucket().download(path)
      if (error || !data) throw new AppError(400, 'UPLOAD_NOT_FOUND', 'Không tìm thấy ảnh tạm. Vui lòng tải lại ảnh.')
      try {
        request.file = await decodeImageFile({
          originalname: filename, mimetype: mime_type, buffer: Buffer.from(await data.arrayBuffer()),
        })
        request.body = client_file_key ? { client_file_key } : {}
      } finally {
        await remove([path]).catch(() => console.warn('Không thể dọn ảnh tạm, sẽ thử lại sau.'))
      }
      next()
    }
  }

  async function cleanupExpired() {
    // Signed uploads expire after two hours. Leave an extra hour for finalization.
    const cutoff = Date.now() - 3 * 60 * 60 * 1000
    const { data, error } = await bucket().list('', {
      limit: 100, sortBy: { column: 'created_at', order: 'asc' },
    })
    if (error) throw error
    const expired = data.filter(item => Date.parse(item.created_at) < cutoff).map(item => item.name)
    if (expired.length) await remove(expired)
  }

  return { sign, receive, cleanupExpired }
}
