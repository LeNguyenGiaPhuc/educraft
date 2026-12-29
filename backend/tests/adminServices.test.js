import assert from 'node:assert/strict'
import test from 'node:test'

import { AppError } from '../src/common/errors.js'
import { createAccountService } from '../src/modules/accounts/accountService.js'
import { createAccountSchema, updateAccountSchema } from '../src/modules/accounts/accountValidators.js'
import { createClassService } from '../src/modules/classes/classService.js'

const adminId = '11111111-1111-4111-8111-111111111111'
const classId = '22222222-2222-4222-8222-222222222222'
const teacherId = '33333333-3333-4333-8333-333333333333'
const studentId = '44444444-4444-4444-8444-444444444444'

function chain(result, calls = []) {
  const query = {}

  for (const method of ['select', 'eq', 'ilike', 'limit', 'order', 'or', 'in', 'insert', 'update', 'delete']) {
    query[method] = (...args) => {
      calls.push({ method, args })
      return query
    }
  }

  query.maybeSingle = () => query
  query.single = () => query
  query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  query.catch = (reject) => Promise.resolve(result).catch(reject)
  return query
}

function createClient({ plans = {}, rpcResult = { data: null, error: null }, authAdmin = {} } = {}) {
  const calls = []
  const rpcCalls = []
  const remainingPlans = Object.fromEntries(
    Object.entries(plans).map(([table, values]) => [table, [...values]]),
  )

  return {
    calls,
    rpcCalls,
    from(table) {
      const result = remainingPlans[table]?.shift() ?? { data: [], error: null }
      return chain(result, calls)
    },
    async rpc(name, input) {
      rpcCalls.push({ name, input })
      return rpcResult
    },
    auth: { admin: authAdmin },
  }
}

function adminAuth(supabase) {
  return {
    profile: { id: adminId, role: 'ADMIN', status: 'ACTIVE' },
    supabase,
  }
}

test('admin cannot lock or change their own role', async () => {
  const client = createClient({ plans: { profiles: [{ data: { id: adminId, role: 'ADMIN', status: 'ACTIVE' }, error: null }] } })
  const service = createAccountService({ adminClient: client })
  await assert.rejects(service.updateAccount(adminAuth(client), adminId, { status: 'LOCKED' }), error => error.code === 'CANNOT_CHANGE_SELF')
  assert.equal(client.calls.some(call => call.method === 'update'), false)
})

test('account deletion refuses assigned classes and memberships', async () => {
  for (const table of ['classes', 'class_members']) {
    const client = createClient({ plans: {
      profiles: [{ data: { id: teacherId, role: 'TEACHER', status: 'ACTIVE' }, error: null }],
      [table]: [{ count: 1, error: null }],
    } })
    const service = createAccountService({ adminClient: client })
    await assert.rejects(service.deleteAccount(adminAuth(client), teacherId), error =>
      error.code === 'ACCOUNT_HAS_HISTORY' && (table !== 'classes' || /đang phụ trách lớp học/u.test(error.message)))
  }
})

test('account creation and update reject whitespace inside usernames', () => {
  const valid = { username: 'qa_test', full_name: 'QA Test', email: 'qa@example.com', password: 'Test123!', role: 'STUDENT' }
  assert.equal(createAccountSchema.body.safeParse(valid).success, true)
  for (const username of ['qa test space', 'qa\ttest', '   ']) {
    assert.equal(createAccountSchema.body.safeParse({ ...valid, username }).success, false)
    assert.equal(updateAccountSchema.body.safeParse({ username }).success, false)
  }
})

test('username validation accepts ASCII identifiers and rejects accented or special characters', () => {
  const valid = { username: 'qa.User-1', full_name: 'QA Test', email: 'qa@example.com', password: 'Test123!', role: 'STUDENT' }
  assert.equal(createAccountSchema.body.safeParse(valid).success, true)
  for (const username of ['nguyễn', 'test!@#']) {
    assert.equal(createAccountSchema.body.safeParse({ ...valid, username }).success, false)
    assert.equal(updateAccountSchema.body.safeParse({ username }).success, false)
  }
})

test('duplicate username reports the username conflict and rolls back the Auth user', async () => {
  const userClient = createClient({ plans: { profiles: [{ data: [], error: null }] } })
  const deleted = []
  const adminClient = createClient({
    plans: { profiles: [{ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "profiles_username_unique"' } }] },
    authAdmin: {
      async createUser() { return { data: { user: { id: teacherId } }, error: null } },
      async deleteUser(id) { deleted.push(id); return { error: null } },
    },
  })
  const service = createAccountService({ adminClient })
  await assert.rejects(service.createAccount(adminAuth(userClient), {
    username: 'admin01', email: 'new@example.com', full_name: 'Test User', password: 'Test123!', role: 'STUDENT',
  }), error => error.code === 'ACCOUNT_USERNAME_CONFLICT' && Boolean(error.fields.username))
  assert.deepEqual(deleted, [teacherId])
})

test('creates an Auth user before inserting its profile with the returned id', async () => {
  const userClient = createClient({
    plans: { profiles: [{ data: [], error: null }] },
  })
  let createdUserInput
  const adminClient = createClient({
    plans: {
      profiles: [{
        data: {
          id: teacherId,
          email: 'teacher@example.com',
          username: 'teacher01',
          full_name: 'Teacher One',
          role: 'TEACHER',
          status: 'ACTIVE',
          student_code: null,
        },
        error: null,
      }],
    },
    authAdmin: {
      async createUser(input) {
        createdUserInput = input
        return { data: { user: { id: teacherId } }, error: null }
      },
    },
  })

  const service = createAccountService({ adminClient })
  const result = await service.createAccount(adminAuth(userClient), {
    username: 'teacher01',
    full_name: 'Teacher One',
    email: 'Teacher@Example.com',
    role: 'TEACHER',
    status: 'ACTIVE',
  })

  assert.equal(result.id, teacherId)
  assert.equal(createdUserInput.email, 'teacher@example.com')
  assert.equal(adminClient.calls.some((call) => call.method === 'insert'), true)
})

test('creates an Auth user with the password entered by the admin', async () => {
  const userClient = createClient({
    plans: { profiles: [{ data: [], error: null }] },
  })
  let createdUserInput
  const adminClient = createClient({
    plans: {
      profiles: [{
        data: {
          id: teacherId,
          email: 'teacher@example.com',
          username: 'teacher01',
          full_name: 'Teacher One',
          role: 'TEACHER',
          status: 'ACTIVE',
          student_code: null,
        },
        error: null,
      }],
    },
    authAdmin: {
      async createUser(input) {
        createdUserInput = input
        return { data: { user: { id: teacherId } }, error: null }
      },
    },
  })

  const service = createAccountService({ adminClient })
  await service.createAccount(adminAuth(userClient), {
    username: 'teacher01',
    full_name: 'Teacher One',
    email: 'teacher@example.com',
    role: 'TEACHER',
    password: 'Teacher123!',
  })

  assert.equal(createdUserInput.password, 'Teacher123!')
})

test('updates an account password through Auth without writing it to profiles', async () => {
  const userClient = createClient({
    plans: {
      profiles: [{
        data: { id: teacherId, email: 'teacher@example.com', role: 'TEACHER', status: 'ACTIVE' },
        error: null,
      }],
    },
  })
  let updatedPassword
  const adminClient = createClient({
    plans: {
      profiles: [{
        data: { id: teacherId, email: 'teacher@example.com', role: 'TEACHER', status: 'ACTIVE' },
        error: null,
      }],
    },
    authAdmin: {
      async updateUserById(accountId, input) {
        updatedPassword = { accountId, password: input.password }
        return { data: { user: { id: accountId } }, error: null }
      },
    },
  })

  const service = createAccountService({ adminClient })
  await service.updateAccount(adminAuth(userClient), teacherId, { password: 'NewPass123!' })

  assert.deepEqual(updatedPassword, { accountId: teacherId, password: 'NewPass123!' })
  assert.equal(adminClient.calls.some((call) => call.method === 'update'), false)
})

test('deletes a newly created Auth user when profile creation fails', async () => {
  const userClient = createClient({
    plans: { profiles: [{ data: [], error: null }] },
  })
  const deletedUserIds = []
  const adminClient = createClient({
    plans: {
      profiles: [{ data: null, error: { code: '42501', message: 'insert denied' } }],
    },
    authAdmin: {
      async createUser() {
        return { data: { user: { id: teacherId } }, error: null }
      },
      async deleteUser(id) {
        deletedUserIds.push(id)
        return { data: {}, error: null }
      },
    },
  })

  const service = createAccountService({ adminClient })
  await assert.rejects(
    service.createAccount(adminAuth(userClient), {
      username: 'teacher01',
      full_name: 'Teacher One',
      email: 'teacher@example.com',
      role: 'TEACHER',
    }),
  )

  assert.deepEqual(deletedUserIds, [teacherId])
})

test('account deletion checks submission and teacher-review history with the service client', async () => {
  const userClient = createClient({
    plans: {
      profiles: [{
        data: { id: teacherId, email: 'teacher@example.com', role: 'TEACHER', status: 'ACTIVE' },
        error: null,
      }],
    },
  })
  let authDeleteCalled = false
  const adminClient = createClient({
    plans: {
      submissions: [{ data: null, count: 0, error: null }],
      teacher_reviews: [{ data: null, count: 1, error: null }],
    },
    authAdmin: {
      async deleteUser() {
        authDeleteCalled = true
        return { data: {}, error: null }
      },
    },
  })

  const service = createAccountService({ adminClient })
  await assert.rejects(
    service.deleteAccount(adminAuth(userClient), teacherId),
    (error) => error instanceof AppError && error.code === 'ACCOUNT_HAS_HISTORY',
  )
  assert.equal(authDeleteCalled, false)
})

test('account role changes are blocked while class or review history exists', async () => {
  const userClient = createClient({
    plans: {
      profiles: [{
        data: { id: teacherId, email: 'teacher@example.com', role: 'TEACHER', status: 'ACTIVE' },
        error: null,
      }],
    },
  })
  const adminClient = createClient({
    plans: {
      classes: [{ data: [{ id: classId }], error: null }],
      class_members: [{ data: [], error: null }],
      submissions: [{ data: [], error: null }],
      teacher_reviews: [{ data: [], error: null }],
    },
  })

  const service = createAccountService({ adminClient })
  await assert.rejects(
    service.updateAccount(adminAuth(userClient), teacherId, { role: 'STUDENT' }),
    (error) => error instanceof AppError && error.code === 'ACCOUNT_ROLE_CONFLICT',
  )
})

test('account role changes are blocked by submission history even after class removal', async () => {
  const userClient = createClient({
    plans: {
      profiles: [{
        data: { id: teacherId, email: 'student@example.com', role: 'STUDENT', status: 'ACTIVE' },
        error: null,
      }],
    },
  })
  const adminClient = createClient({
    plans: {
      classes: [{ data: [], error: null }],
      class_members: [{ data: [], error: null }],
      submissions: [{ data: [{ id: '77777777-7777-4777-8777-777777777777' }], error: null }],
      teacher_reviews: [{ data: [], error: null }],
    },
  })

  const service = createAccountService({ adminClient })
  await assert.rejects(
    service.updateAccount(adminAuth(userClient), teacherId, { role: 'TEACHER' }),
    (error) => error instanceof AppError && error.code === 'ACCOUNT_ROLE_CONFLICT',
  )
})

test('account list includes classes assigned to teachers and students', async () => {
  const client = createClient({
    plans: {
      profiles: [{
        data: [
          { id: teacherId, role: 'TEACHER', status: 'ACTIVE' },
          { id: studentId, role: 'STUDENT', status: 'ACTIVE' },
        ],
        error: null,
      }],
      classes: [{
        data: [{ id: classId, code: '10A1', teacher_id: teacherId }],
        error: null,
      }],
      class_members: [{
        data: [{
          student_id: studentId,
          classroom: { id: classId, code: '10A1' },
        }],
        error: null,
      }],
    },
  })

  const result = await createAccountService().listAccounts(adminAuth(client))

  assert.deepEqual(result.find((row) => row.id === teacherId).classes, [
    { id: classId, code: '10A1' },
  ])
  assert.deepEqual(result.find((row) => row.id === studentId).classes, [
    { id: classId, code: '10A1' },
  ])
})

test('dashboard metrics use exact head counts without loading row collections', async () => {
  const adminClient = createClient({
    plans: {
      profiles: [
        { data: null, count: 12, error: null },
        { data: null, count: 3, error: null },
        { data: null, count: 8, error: null },
      ],
      classes: [{ data: null, count: 5, error: null }],
    },
  })
  const service = createAccountService({ adminClient })

  assert.equal(typeof service.getDashboardStats, 'function')
  assert.deepEqual(await service.getDashboardStats(adminAuth(createClient())), {
    users: 12,
    teachers: 3,
    students: 8,
    classes: 5,
  })
  const countSelects = adminClient.calls.filter((call) => call.method === 'select')
  assert.equal(countSelects.length, 4)
  assert.equal(countSelects.every((call) => call.args[1]?.count === 'exact' && call.args[1]?.head === true), true)
})

test('import creates Auth users then uses one transactional RPC for profiles and memberships', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      profiles: [{ data: null, error: null }],
      class_members: [{ data: [], error: null }],
    },
    rpcResult: {
      data: {
        created: 1,
        assigned: 0,
        skipped: 0,
        memberships: [{ class_id: classId, student_id: teacherId, student_number: '01' }],
      },
      error: null,
    },
  })
  const adminClient = createClient({
    authAdmin: {
      async createUser() {
        return { data: { user: { id: teacherId } }, error: null }
      },
    },
  })

  const service = createClassService({ adminClient })
  const result = await service.importStudents(adminAuth(userClient), classId, {
    students: [{ studentNumber: '01', name: 'Alice', email: 'alice@example.com' }],
  })

  assert.equal(userClient.rpcCalls[0].name, 'admin_import_students')
  assert.equal(result.created, 1)
  assert.equal(result.memberships.length, 1)
})

test('mixed import reports skipped members without exposing Auth user IDs', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      profiles: [{ data: [{ id: studentId, email: 'old@example.com', role: 'STUDENT', full_name: 'Old Student' }], error: null }],
      class_members: [{ data: [{ student_id: studentId, student_number: '01' }], error: null }],
    },
    rpcResult: { data: { created: 1, assigned: 0, skipped: 0, memberships: [] }, error: null },
  })
  const adminClient = createClient({ authAdmin: { async createUser() { return { data: { user: { id: teacherId } }, error: null } } } })
  const result = await createClassService({ adminClient }).importStudents(adminAuth(userClient), classId, {
    students: [
      { studentNumber: '01', name: 'Old Student', email: 'old@example.com' },
      { studentNumber: '2', name: 'New Student', email: 'new@example.com' },
    ],
  })
  assert.equal(result.skipped, 1)
  assert.equal(Object.hasOwn(result, 'authUserIds'), false)
})

test('import rejects STT with the same numeric value as an existing member', async () => {
  const userClient = createClient({ plans: {
    classes: [{ data: { id: classId }, error: null }],
    profiles: [{ data: [], error: null }],
    class_members: [{ data: [{ student_id: studentId, student_number: '01' }], error: null }],
  } })
  await assert.rejects(createClassService().importStudents(adminAuth(userClient), classId, {
    students: [{ studentNumber: '1', name: 'New Student', email: 'new@example.com' }],
  }), (error) => error instanceof AppError && error.code === 'STUDENT_NUMBER_CONFLICT')
})

test('import rolls back every Auth user when the transactional RPC fails', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      profiles: [{ data: null, error: null }],
      class_members: [{ data: [], error: null }],
    },
    rpcResult: { data: null, error: { code: 'P0001', message: 'IMPORT_FAILED' } },
  })
  const deletedUserIds = []
  const adminClient = createClient({
    authAdmin: {
      async createUser({ email }) {
        return { data: { user: { id: email.startsWith('a') ? teacherId : adminId } }, error: null }
      },
      async deleteUser(id) {
        deletedUserIds.push(id)
        return { data: {}, error: null }
      },
    },
  })

  const service = createClassService({ adminClient })
  await assert.rejects(
    service.importStudents(adminAuth(userClient), classId, {
      students: [
        { studentNumber: '01', name: 'Alice', email: 'alice@example.com' },
        { studentNumber: '02', name: 'Bob', email: 'bob@example.com' },
      ],
    }),
    (error) => error instanceof AppError && error.code === 'IMPORT_FAILED',
  )

  assert.deepEqual(deletedUserIds.sort(), [adminId, teacherId].sort())
})

test('import rejects an existing student when the name does not match', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      profiles: [{ data: [{ id: teacherId, email: 'alice@example.com', role: 'STUDENT', status: 'ACTIVE', full_name: 'Alice One' }], error: null }],
      class_members: [{ data: [], error: null }],
    },
  })
  const service = createClassService({ adminClient: createClient() })

  await assert.rejects(
    service.importStudents(adminAuth(userClient), classId, {
      students: [{ studentNumber: '01', name: 'Alice Two', email: 'alice@example.com' }],
    }),
    (error) => error instanceof AppError && error.code === 'IMPORT_NAME_CONFLICT',
  )
})

test('import skips an existing membership without creating another Auth user', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      profiles: [{ data: [{ id: teacherId, email: 'alice@example.com', role: 'STUDENT', status: 'ACTIVE', full_name: 'Alice One' }], error: null }],
      class_members: [{ data: [{ student_id: teacherId, student_number: '01' }], error: null }],
    },
  })
  const adminClient = createClient({
    authAdmin: {
      async createUser() {
        throw new Error('should not create an already enrolled student')
      },
    },
  })
  const service = createClassService({ adminClient })

  const result = await service.importStudents(adminAuth(userClient), classId, {
    students: [{ studentNumber: '09', name: 'Alice One', email: 'alice@example.com' }],
  })

  assert.equal(result.skipped, 1)
  assert.equal(result.memberships.length, 0)
})

test('import reports the Excel row of an STT conflict after an existing member is skipped', async () => {
  const userClient = createClient({ plans: {
    classes: [{ data: { id: classId }, error: null }],
    profiles: [{ data: [{ id: teacherId, email: 'alice@example.com', role: 'STUDENT', full_name: 'Alice One' }], error: null }],
    class_members: [{ data: [{ student_id: teacherId, student_number: '01' }], error: null }],
  } })

  await assert.rejects(
    createClassService().importStudents(adminAuth(userClient), classId, { students: [
      { studentNumber: '09', name: 'Alice One', email: 'alice@example.com', rowNumber: 2 },
      { studentNumber: '01', name: 'Bob', email: 'bob@example.com', rowNumber: 3 },
    ] }),
    (error) => error instanceof AppError && error.code === 'STUDENT_NUMBER_CONFLICT'
      && error.fields.rows[0].rowNumber === 3,
  )
})

test('class creation rejects a teacher that is not active', async () => {
  const userClient = createClient({
    plans: {
      classes: [
        { data: [], error: null },
        { data: null, error: null },
      ],
      profiles: [{ data: { id: teacherId, role: 'TEACHER', status: 'LOCKED' }, error: null }],
    },
  })
  const service = createClassService({ adminClient: createClient() })

  await assert.rejects(
    service.createClass(adminAuth(userClient), {
      code: '10A1',
      subject: 'Ngữ văn',
      semester: '1',
      school_year: '2026 - 2027',
      teacher_id: teacherId,
    }),
    (error) => error instanceof AppError && error.code === 'TEACHER_NOT_ACTIVE',
  )
})

test('class creation rejects malformed and reversed school years before writing', async () => {
  const client = createClient()
  for (const school_year of ['abc', '2026-2027', '2026 - 2025']) {
    await assert.rejects(createClassService().createClass(adminAuth(client), {
      code: 'QA1', subject: 'Toán', semester: 'Học kỳ 1', school_year,
    }), error => error.code === 'INVALID_SCHOOL_YEAR')
  }
  assert.equal(client.calls.length, 0)
})

test('archived classes reject mutations but allow restore', async () => {
  const archived = { id: classId, status: 'ARCHIVED', school_year: '2026 - 2027' }
  for (const invoke of [
    service => service.updateClass(adminAuth(createClient({ plans: { classes: [{ data: archived, error: null }] } })), classId, { subject: 'Toán' }),
    service => service.addStudent(adminAuth(createClient({ plans: { classes: [{ data: archived, error: null }] } })), classId, { student_id: studentId, student_number: '1' }),
    service => service.removeStudent(adminAuth(createClient({ plans: { classes: [{ data: archived, error: null }] } })), classId, { student_id: studentId }),
    service => service.importStudents(adminAuth(createClient({ plans: { classes: [{ data: archived, error: null }] } })), classId, { students: [] }),
    service => service.deleteClass(adminAuth(createClient({ plans: { classes: [{ data: archived, error: null }] } })), classId),
  ]) {
    await assert.rejects(invoke(createClassService()), error => error.code === 'CLASS_ARCHIVED')
  }
  const client = createClient({ plans: { classes: [
    { data: archived, error: null },
    { data: { ...archived, status: 'ACTIVE' }, error: null },
  ] } })
  const restored = await createClassService().updateClass(adminAuth(client), classId, { status: 'ACTIVE' })
  assert.equal(restored.status, 'ACTIVE')
})

test('editing class details keeps an unchanged locked teacher assignment', async () => {
  const userClient = createClient({ plans: { classes: [
    { data: { id: classId, teacher_id: teacherId }, error: null },
    { data: { id: classId, teacher_id: teacherId, subject: 'History' }, error: null },
  ] } })
  const result = await createClassService().updateClass(adminAuth(userClient), classId, {
    teacher_id: teacherId, subject: 'History',
  })
  assert.equal(result.subject, 'History')
  assert.equal(userClient.calls.some((call) => call.method === 'select' && call.args[0] === 'id,role,status'), false)
})

test('class deletion refuses an existing assignment without removing any data', async () => {
  const assignmentId = '55555555-5555-4555-8555-555555555555'
  const userClient = createClient({
    plans: {
      classes: [
        { data: { id: classId, code: '10A1' }, error: null },
      ],
      assignments: [{ data: [{ id: assignmentId }], error: null }],
    },
  })
  const cleanupCalls = []
  const storageService = {
    async removeReferenceFiles(input) { cleanupCalls.push({ type: 'reference', ...input }) },
    async removeSubmissionFiles(input) { cleanupCalls.push({ type: 'submission', ...input }) },
  }

  const service = createClassService({ storageService })
  await assert.rejects(service.deleteClass(adminAuth(userClient), classId),
    (error) => error instanceof AppError && error.status === 409 && error.code === 'CLASS_HAS_ASSIGNMENTS')

  assert.deepEqual(cleanupCalls, [])
  assert.equal(userClient.calls.some((call) => call.method === 'delete'), false)
})

test('class deletion permits a class without assignments', async () => {
  const userClient = createClient({ plans: {
    classes: [{ data: { id: classId, code: '10A1' }, error: null }, { data: null, error: null }],
    assignments: [{ data: [], error: null }, { data: [], error: null }],
  } })
  await createClassService().deleteClass(adminAuth(userClient), classId)
  assert.equal(userClient.calls.some((call) => call.method === 'delete'), true)
})

test('class roster returns profile fields and the per-class student number', async () => {
  const userClient = createClient({
    plans: {
      classes: [{ data: { id: classId }, error: null }],
      class_members: [{
        data: [{
          class_id: classId,
          student_id: teacherId,
          student_number: '01',
          joined_at: '2026-09-14T00:00:00.000Z',
          student: { email: 'alice@example.com', username: 'alice01', full_name: 'Alice One', role: 'STUDENT', status: 'ACTIVE', student_code: null },
        }],
        error: null,
      }],
    },
  })
  const service = createClassService({ adminClient: createClient() })

  const result = await service.listStudents(adminAuth(userClient), classId)

  assert.deepEqual(result[0], {
    id: teacherId,
    email: 'alice@example.com',
    username: 'alice01',
    full_name: 'Alice One',
    role: 'STUDENT',
    status: 'ACTIVE',
    student_code: null,
    class_id: classId,
    student_number: '01',
    joined_at: '2026-09-14T00:00:00.000Z',
  })
})
