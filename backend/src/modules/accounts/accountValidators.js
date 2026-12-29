import { z } from 'zod'

const usernameSchema = z.string().trim()
  .min(1, 'Tên đăng nhập không được để trống.')
  .max(50, 'Tên đăng nhập quá dài.')
  .refine(value => !/\s/u.test(value), 'Tên đăng nhập không được chứa khoảng trắng.')
  .refine(value => /^[A-Za-z0-9._-]+$/u.test(value), 'Tên đăng nhập chỉ được chứa chữ không dấu, số, dấu chấm, gạch dưới và gạch ngang.')

export const accountIdParamsSchema = {
  params: z.object({
    accountId: z.string().uuid('ID không hợp lệ.'),
  }),
}

export const accountListQuerySchema = {
  query: z.object({
    search: z.string().trim().optional(),
    role: z.enum(['ADMIN', 'TEACHER', 'STUDENT']).optional(),
    status: z.enum(['PENDING', 'ACTIVE', 'LOCKED']).optional(),
  }).strict(),
}

export const createAccountSchema = {
  body: z.object({
    username: usernameSchema,
    full_name: z.string().trim().min(1, 'Họ tên không được để trống.').max(120, 'Họ tên quá dài.'),
    email: z.string().trim().toLowerCase().email('Email không hợp lệ.'),
    password: z.string().min(6, 'Mật khẩu phải có ít nhất 6 ký tự.').max(128, 'Mật khẩu quá dài.').refine(value => value.trim().length > 0, 'Mật khẩu không được để trống.'),
    role: z.enum(['ADMIN', 'TEACHER', 'STUDENT'], { error: 'Vai trò không hợp lệ.' }),
    status: z.enum(['PENDING', 'ACTIVE', 'LOCKED'], { error: 'Trạng thái không hợp lệ.' }).default('PENDING'),
    student_code: z.string().trim().max(30).optional().nullable(),
  }).strict(),
}

export const updateAccountSchema = {
  params: accountIdParamsSchema.params,
  body: z.object({
    username: usernameSchema.optional(),
    full_name: z.string().trim().min(1, 'Họ tên không được để trống.').max(120, 'Họ tên quá dài.').optional(),
    email: z.string().trim().toLowerCase().email('Email không hợp lệ.').optional(),
    password: z.string().min(6, 'Mật khẩu phải có ít nhất 6 ký tự.').max(128, 'Mật khẩu quá dài.').refine(value => value.trim().length > 0, 'Mật khẩu không được để trống.').optional(),
    role: z.enum(['ADMIN', 'TEACHER', 'STUDENT'], { error: 'Vai trò không hợp lệ.' }).optional(),
    status: z.enum(['PENDING', 'ACTIVE', 'LOCKED'], { error: 'Trạng thái không hợp lệ.' }).optional(),
    student_code: z.string().trim().max(30).optional().nullable(),
  }).strict().refine((body) => Object.keys(body).length > 0, {
    message: 'Cần cung cấp ít nhất một trường để cập nhật.',
  }),
}

export const lockAccountSchema = {
  params: accountIdParamsSchema.params,
}
