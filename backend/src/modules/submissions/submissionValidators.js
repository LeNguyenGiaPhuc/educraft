import { z } from 'zod'

const submissionId = z.uuid('ID lượt nộp bài không hợp lệ.')

export const submissionParamsSchema = {
  params: z.object({
    assignmentId: z.uuid('ID bài kiểm tra không hợp lệ.'),
  }),
}

export const submissionDetailParamsSchema = {
  params: z.object({
    submissionId,
  }),
}

export const uploadSessionParamsSchema = {
  params: z.object({ uploadId: z.uuid('ID phiên tải ảnh không hợp lệ.') }),
}

export const uploadPageSchema = {
  body: z.object({ client_file_key: z.uuid('Mã ảnh tải lên không hợp lệ.') }).strict(),
}

export const completeUploadSchema = {
  params: z.object({ uploadId: z.uuid('ID phiên tải ảnh không hợp lệ.') }),
  body: z.object({
    ordered_file_ids: z.array(z.uuid('ID ảnh không hợp lệ.')).min(1, 'Chọn ít nhất một ảnh.'),
  }).strict(),
}

export const finalizeSubmissionSchema = {
  params: z.object({ submissionId }),
  body: z.object({
    final_status: z.enum(['COMPLETED', 'NEEDS_COMPLETION'], {
      error: 'Trạng thái kết quả không hợp lệ.',
    }),
    final_score: z.number('Điểm cuối phải là số.')
      .min(0, 'Điểm cuối phải từ 0 đến 100.')
      .max(100, 'Điểm cuối phải từ 0 đến 100.')
      .optional(),
    feedback: z.string('Nhận xét cuối là bắt buộc.')
      .trim()
      .min(1, 'Nhận xét cuối không được để trống.'),
  }).strict(),
}

export const correctResultSchema = {
  params: z.object({ submissionId }),
  body: z.object({
    expected_version: z.number().int().positive(),
    final_status: z.enum(['COMPLETED', 'NEEDS_COMPLETION']),
    coverage_score: z.number().min(0).max(100),
    feedback: z.string().trim().min(1).max(2000),
    reason: z.string().trim().min(1).max(500),
  }).strict(),
}

export const createManualResultSchema = {
  params: z.object({ submissionId }),
  body: z.object({
    final_status: z.enum(['COMPLETED', 'NEEDS_COMPLETION']),
    coverage_score: z.number().min(0).max(100),
    feedback: z.string().trim().min(1).max(2000),
  }).strict(),
}
