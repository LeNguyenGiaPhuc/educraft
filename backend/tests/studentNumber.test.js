import assert from 'node:assert/strict'
import test from 'node:test'

import { canonicalStudentNumber, sortMembersByStudentNumber } from '../src/modules/classes/studentNumber.js'

test('STT keeps numeric order and treats leading zeros as the same number', () => {
  assert.equal(canonicalStudentNumber('0001'), '1')
  assert.deepEqual(sortMembersByStudentNumber([
    { student_number: '10' }, { student_number: '2' }, { student_number: '1' },
  ]).map((row) => row.student_number), ['1', '2', '10'])
})
