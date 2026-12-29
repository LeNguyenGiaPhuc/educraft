import { mapClassAssignment } from './classAssignmentArchive.js'

export async function loadClassDetail(classId, classroomRequest, assignmentsRequest) {
  const [classroom, assignments] = await Promise.all([classroomRequest, assignmentsRequest])
  // The parent route can stay mounted while assignments are created or deleted.
  const rows = (assignments ?? []).map(item => mapClassAssignment(item))
  return {
    status: 'success',
    classId,
    classroom: { ...classroom, assignmentCount: rows.length },
    assignments: rows,
  }
}

// Render guard runs before effects: data from A cannot flash on route B.
export function classDetailForRoute(state, classId) {
  return state.classId === classId ? state : { status: 'loading', classId, classroom: null, assignments: [] }
}
