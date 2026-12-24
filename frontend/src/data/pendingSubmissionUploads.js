export function clearPendingSubmissionUploads(storage = globalThis.sessionStorage) {
  if (!storage) return
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index)
    if (key?.startsWith('educraft-upload:')) storage.removeItem(key)
  }
}
