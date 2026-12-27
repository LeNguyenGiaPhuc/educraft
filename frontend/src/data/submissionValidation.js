const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ACCEPTED_FILE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']
const ACCEPTED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export const FINAL_REVIEW_STATUSES = Object.freeze([
  'completed',
  'needs_completion',
  'requires_teacher_review',
])

const FINAL_REVIEW_STATUS_LABELS = Object.freeze({
  completed: 'Hoàn thành',
  needs_completion: 'Cần bổ sung',
  requires_teacher_review: 'Cần giáo viên xem lại',
})

export function getFinalReviewStatusLabel(status) {
  return FINAL_REVIEW_STATUS_LABELS[status] ?? FINAL_REVIEW_STATUS_LABELS.requires_teacher_review
}

export function validateSubmissionForm(form = {}) {
  const errors = {}
  const files = Array.isArray(form.files)
    ? form.files
    : form.fileName ? [{ name: form.fileName, size: form.fileSizeBytes }] : []

  if (files.length === 0) {
    errors.file = 'Chọn ảnh bài ghi để nộp.'
  } else {
    for (const file of files) {
      const fileName = String(file.name ?? '').trim().toLowerCase()
      const fileSizeBytes = Number(file.size)
      if (!ACCEPTED_FILE_EXTENSIONS.some((extension) => fileName.endsWith(extension))) {
        errors.file = 'Chỉ nhận file JPG, JPEG, PNG hoặc WebP.'
      } else if (file.type && !ACCEPTED_MIME_TYPES.has(file.type.toLowerCase())) {
        errors.file = 'Nội dung file không phải ảnh JPG, PNG hoặc WebP.'
      } else if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
        errors.file = 'File bài ghi không hợp lệ.'
      } else if (fileSizeBytes > MAX_FILE_SIZE_BYTES) {
        errors.file = 'Kích thước file không được vượt quá 5 MiB.'
      }
      if (errors.file) break
    }
  }

  return errors
}

function hasImageEnd(bytes, detected) {
  const view = new DataView(bytes.buffer)
  if (detected === 'image/webp') return view.getUint32(4, true) + 8 <= bytes.length
  if (detected === 'image/jpeg') {
    for (let i = bytes.length - 1; i > 0; i--) {
      if (bytes[i] === 0xd9 && bytes[i - 1] === 0xff) return true
    }
    return false
  }
  // Valid images can have padding after the end chunk.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset)
    if (view.getUint32(offset + 4) === 0x49454e44) return length === 0 // IEND
    offset += length + 12
  }
  return false
}

async function decodeWithImage(file) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function canDecode(file) {
  try {
    if (typeof createImageBitmap === 'function') {
      const image = await createImageBitmap(file)
      image.close()
    } else if (typeof Image !== 'undefined') {
      await decodeWithImage(file)
    }
    return true
  } catch {
    return false
  }
}

export async function validateSubmissionFileContents(files = []) {
  for (const file of files) {
    if (typeof file.slice !== 'function') continue
    let bytes
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      return { file: 'Không thể đọc file ảnh đã chọn.' }
    }
    const isPng = bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
    const isJpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    const isWebp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
    const detected = isPng ? 'image/png' : isJpeg ? 'image/jpeg' : isWebp ? 'image/webp' : null
    if (!detected || (file.type && file.type.toLowerCase() !== detected)
      || !hasImageEnd(bytes, detected) || !await canDecode(file)) {
      return { file: 'Nội dung file không phải ảnh JPG, PNG hoặc WebP hợp lệ.' }
    }
  }
  return {}
}

export function validateReviewForm(form = {}) {
  const errors = {}
  const finalStatus = String(form.finalStatus ?? '').trim()
  const feedback = String(form.feedback ?? '').trim()

  if (!finalStatus) {
    errors.finalStatus = 'Chọn kết quả cuối cùng.'
  } else if (!FINAL_REVIEW_STATUSES.includes(finalStatus)) {
    errors.finalStatus = 'Kết quả cuối cùng không hợp lệ.'
  }

  if (!feedback) {
    errors.feedback = 'Nhập nhận xét cho học sinh.'
  }

  return errors
}
