import { AppError } from '../../common/errors.js'

const ASSIGNMENT_COLUMNS = [
  'id',
  'class_id',
  'created_by',
  'title',
  'due_at',
  'coverage_threshold',
  'reference_revision',
  'status',
  'created_at',
  'updated_at',
].join(',')

function requireTeacherContext(auth) {
  if (
    auth?.profile?.role !== 'TEACHER'
    || typeof auth.profile.id !== 'string'
    || !auth.profile.id
    || !auth.supabase
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.')
  }

  return {
    supabase: auth.supabase,
    teacherId: auth.profile.id,
  }
}

function throwDatabaseError(result) {
  if (result.error) throw result.error
}

export function createAssignmentService({ now = Date.now, adminClient } = {}) {
  function assertOpenBeforeDeadline(assignment) {
    if (assignment.status !== 'OPEN') return

    const dueAt = Date.parse(assignment.due_at)
    const currentTime = Number(now())

    if (!Number.isFinite(dueAt) || !Number.isFinite(currentTime) || currentTime >= dueAt) {
      throw new AppError(
        422,
        'ASSIGNMENT_DEADLINE_REACHED',
        'Bài kiểm tra đang mở phải có hạn nộp trong tương lai.',
      )
    }
  }

  async function getManagedClass(supabase, teacherId, classId) {
    const result = await supabase
      .from('classes')
      .select('id,teacher_id,status')
      .eq('id', classId)
      .maybeSingle()

    throwDatabaseError(result)

    if (!result.data) {
      throw new AppError(404, 'CLASS_NOT_FOUND', 'Không tìm thấy lớp học.')
    }
    if (result.data.teacher_id !== teacherId) {
      throw new AppError(403, 'CLASS_FORBIDDEN', 'Bạn không được phân công cho lớp học này.')
    }

    return result.data
  }

  async function getManagedAssignment(supabase, teacherId, assignmentId) {
    const result = await supabase
      .from('assignments')
      .select(ASSIGNMENT_COLUMNS)
      .eq('id', assignmentId)
      .maybeSingle()

    throwDatabaseError(result)

    if (!result.data) {
      throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Không tìm thấy bài kiểm tra.')
    }

    const classroom = await getManagedClass(supabase, teacherId, result.data.class_id)
    return { ...result.data, class_status: classroom.status }
  }

  function assertClassWritable(classroom) {
    if (classroom.status === 'ARCHIVED') {
      throw new AppError(409, 'CLASS_ARCHIVED', 'Không thể thay đổi dữ liệu của lớp đã lưu trữ.')
    }
  }

  async function ensureAssignmentHasNoData(supabase, assignmentId) {
    const referenceResult = await supabase
      .from('reference_files')
      .select('id')
      .eq('assignment_id', assignmentId)
      .limit(1)
      .maybeSingle()

    throwDatabaseError(referenceResult)

    if (referenceResult.data) {
      throw new AppError(
        409,
        'ASSIGNMENT_HAS_DATA',
        'Không thể xóa bài kiểm tra đã có dữ liệu tham chiếu hoặc bài nộp.',
      )
    }

    const submissionResult = await supabase
      .from('submissions')
      .select('id')
      .eq('assignment_id', assignmentId)
      .limit(1)
      .maybeSingle()

    throwDatabaseError(submissionResult)

    if (submissionResult.data) {
      throw new AppError(
        409,
        'ASSIGNMENT_HAS_DATA',
        'Không thể xóa bài kiểm tra đã có dữ liệu tham chiếu hoặc bài nộp.',
      )
    }
  }

  return {
    async listAssignmentsForClass(auth, classId) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      await getManagedClass(supabase, teacherId, classId)

      const result = await supabase
        .from('assignments')
        .select(ASSIGNMENT_COLUMNS)
        .eq('class_id', classId)
        .order('created_at', { ascending: false })

      throwDatabaseError(result)
      return result.data ?? []
    },

    async getAssignment(auth, assignmentId) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      const assignment = await getManagedAssignment(supabase, teacherId, assignmentId)
      if (!adminClient) return assignment
      const job = await adminClient.from('ai_jobs').select('status,last_error_code')
        .eq('kind', 'PREPARE_REFERENCE').eq('target_id', assignmentId)
        .eq('reference_revision', assignment.reference_revision).maybeSingle()
      return { ...assignment, reference_ai_job: job.error ? null : job.data }
    },

    async assertAssignmentWritable(auth, assignmentId) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      const assignment = await getManagedAssignment(supabase, teacherId, assignmentId)
      assertClassWritable({ status: assignment.class_status })
      return assignment
    },

    async createAssignment(auth, classId, input) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      const classroom = await getManagedClass(supabase, teacherId, classId)
      if (classroom.status === 'ARCHIVED') {
        throw new AppError(
          409,
          'CLASS_ARCHIVED',
          'Không thể tạo bài kiểm tra trong lớp đã lưu trữ.',
        )
      }

      const assignment = {
        class_id: classId,
        created_by: teacherId,
        title: input.title,
        due_at: input.due_at,
        coverage_threshold: input.coverage_threshold,
        status: input.status,
      }
      assertOpenBeforeDeadline(assignment)

      const result = await supabase
        .from('assignments')
        .insert(assignment)
        .select(ASSIGNMENT_COLUMNS)
        .single()

      throwDatabaseError(result)
      return result.data
    },

    async updateAssignment(auth, assignmentId, input) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      const current = await getManagedAssignment(supabase, teacherId, assignmentId)
      assertClassWritable({ status: current.class_status })
      if ((input.due_at && Date.parse(input.due_at) !== Date.parse(current.due_at))
        || (input.status === 'OPEN' && current.status !== 'OPEN')) {
        assertOpenBeforeDeadline({ ...current, ...input })
      }

      const result = await supabase
        .from('assignments')
        .update(input)
        .eq('id', assignmentId)
        .select(ASSIGNMENT_COLUMNS)
        .single()

      throwDatabaseError(result)
      return result.data
    },

    async deleteAssignment(auth, assignmentId) {
      const { supabase, teacherId } = requireTeacherContext(auth)
      const assignment = await getManagedAssignment(supabase, teacherId, assignmentId)
      assertClassWritable({ status: assignment.class_status })
      await ensureAssignmentHasNoData(supabase, assignmentId)

      const result = await supabase
        .from('assignments')
        .delete()
        .eq('id', assignmentId)
        .select(ASSIGNMENT_COLUMNS)
        .single()

      throwDatabaseError(result)
      return result.data
    },
  }
}
