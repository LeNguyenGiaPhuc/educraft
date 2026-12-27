export function prepareResultCorrection(form, { expectedVersion = null, hasPublishedResult = false } = {}) {
  const feedback = String(form.feedback ?? '').trim()
  const reason = String(form.reason ?? '').trim()
  const score = String(form.coverage_score ?? '').trim() === '' ? NaN : Number(form.coverage_score)
  const errors = {}
  if (!['COMPLETED', 'NEEDS_COMPLETION'].includes(form.final_status)) errors.final_status = 'Chọn kết quả cuối.'
  if (!Number.isFinite(score) || score < 0 || score > 100) errors.coverage_score = 'Độ bao phủ phải từ 0 đến 100%.'
  if (!feedback) errors.feedback = 'Nhập nhận xét cho học sinh.'
  if (hasPublishedResult && !reason) errors.reason = 'Nhập lý do sửa kết quả.'
  return { errors, payload: {
    final_status: form.final_status, coverage_score: score, feedback,
    ...(hasPublishedResult ? { reason, expected_version: expectedVersion } : {}),
  } }
}
