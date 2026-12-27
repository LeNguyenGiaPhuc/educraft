import { createFileFormData } from './serviceUtils.js'

// Leave room for multipart overhead below the proxy's request limit.
const PROXY_SAFE_BYTES = 4 * 1024 * 1024

export async function uploadImage(api, path, file, filename = file.name, {
  method = 'POST', collection = path, fields = {},
} = {}) {
  if (file.size <= PROXY_SAFE_BYTES) {
    const form = createFileFormData(file, filename)
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    return method === 'POST' ? api.upload(path, form) : api.upload(path, form, { method })
  }
  const { staging_id, signed_url } = await api.post(collection + '/upload-url', {})
  let response
  try {
    response = await fetch(signed_url, {
      method: 'PUT', body: file, credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': file.type },
    })
  } catch {
    throw new Error('Không thể kết nối đến kho ảnh. Vui lòng thử lại.')
  }
  if (response.status === 413) throw new Error('Kích thước ảnh không được vượt quá 5 MiB.')
  if (!response.ok) throw new Error('Tải ảnh không thành công. Vui lòng chọn lại ảnh và thử lại.')
  return api.request(path, { method, body: { staging_id, filename, mime_type: file.type, ...fields } })
}
