import assert from 'node:assert/strict'
import test from 'node:test'
import { validateAssignmentForm, validateAssignmentThreshold } from '../../src/data/assignmentForm.js'

const classrooms = [{ id: 'class-1', status: 'ACTIVE' }, { id: 'class-2', status: 'ARCHIVED' }]
const base = { title: 'Bài kiểm tra', classId: 'class-1', dueAt: '2026-12-25T10:00', threshold: '80' }
const now = Date.parse('2026-12-20T00:00:00Z')

test('rejects fractional threshold and a past deadline in the matching fields', () => {
  const errors = validateAssignmentForm({ ...base, threshold: '75.5', dueAt: '2020-01-01T10:00' }, classrooms, now)
  assert.ok(errors.threshold)
  assert.ok(errors.dueAt)
})

test('accepts threshold boundaries but rejects archived classes', () => {
  assert.deepEqual(validateAssignmentForm({ ...base, threshold: '0' }, classrooms, now), {})
  assert.deepEqual(validateAssignmentForm({ ...base, threshold: '100' }, classrooms, now), {})
  assert.ok(validateAssignmentForm({ ...base, classId: 'class-2' }, classrooms, now).classId)
})

test('edit threshold keeps blank and fractional values invalid', () => {
  for (const value of ['', '  ', '75.5', '-1', '101']) assert.equal(validateAssignmentThreshold(value), false)
  for (const value of ['0', '100', '75']) assert.equal(validateAssignmentThreshold(value), true)
})
