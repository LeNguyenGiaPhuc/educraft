# Phúc: Forms and teacher UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix BUG-11, 13–17, 37–38, 50–51 without changing established assignment and publication rules.

**Architecture:** Keep form validation in frontend data helpers and enforce the same rule at the API boundary. Keep teacher edit version fixed for the duration of an open form; refresh expiring image URLs through the existing reference endpoint. Deliver each task with regression tests and a focused commit.

**Tech Stack:** React 19, Vite, Express, Supabase, Node `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-20-phuc-test-findings-design.md`

## Global Constraints

- BUG-12 limits **teacher reference images** to four; student submission images have no fixed page-count limit.
- AI results continue to publish automatically when processing succeeds.
- Do not rewrite already-applied migrations or unrelated source changes; commit only task files.
- Run affected frontend/backend tests, lint and frontend build before handoff.

## Review Focus

1. Empty or whitespace threshold must not become zero: Task 1 tests it.
2. A deadline exactly equal to the current time is expired, while a future one is open: Task 2 tests it.
3. A past-due OPEN assignment can change only unrelated metadata without reopening submission: Task 1 tests it.
4. Polling after another teacher saves must not silently overwrite the first teacher's open form: Task 4 tests it.
5. An archived class must remain unavailable even with a stale selection: Task 3 tests it.

---

### Task 1: Assignment validation and past-due metadata (BUG-11, BUG-38, BUG-50)

**Files:** Modify `frontend/src/data/assignmentForm.js`, `frontend/src/components/assignment-detail/AssignmentEditor.jsx`, `frontend/src/pages/CreateAssignmentPage.jsx`, `backend/src/modules/assignments/assignmentService.js`; test `frontend/tests/data/assignmentForm.test.js` (new), `frontend/tests/components/assignment-detail/AssignmentEditor.test.js` (new), `backend/tests/assignmentService.test.js`.

**Interfaces:** `validateAssignmentForm(form, classrooms, now = Date.now()) -> errors` validates creation; edit form validates the same integer threshold without coercing empty text to zero; `updateAssignment(auth, id, input)` validates a future deadline only when changing it or transitioning into OPEN.

- [ ] Write failing tests: creation rejects `75.5` and a past local deadline at their fields; editing rejects `''` and whitespace, accepts `0`/`100`; renaming a past-due OPEN assignment succeeds, but changing its deadline to the past or transitioning DRAFT to OPEN with a past deadline returns `ASSIGNMENT_DEADLINE_REACHED`.
- [ ] Run `cd frontend; node --test tests/data/assignmentForm.test.js tests/components/assignment-detail/AssignmentEditor.test.js` and `cd backend; node --test tests/assignmentService.test.js`. Confirm the new cases fail for the observed behavior.
- [ ] Implement integer threshold checks and per-field errors. In `updateAssignment`, compare the requested deadline/status to the stored values before applying the future-deadline rule; preserve backend validation for create and reopen paths.
- [ ] Rerun the targeted tests and confirm all pass. Manually check `TC_Tch_006`, `TC_TchAdv_002`, `TC_TchAdv_004` with a past-due OPEN assignment.
- [ ] Commit only the files above with `fix: validate assignment edits and past-due updates`.

### Task 2: Deadline compatibility (BUG-37)

**Files:** Modify `frontend/src/data/assignmentDeadline.js`; test `frontend/tests/data/assignmentDeadline.test.js`.

**Interfaces:** Preserve `toCanonicalDeadline`, `toTeacherDeadlineInput`, `getAssignmentAvailability` and `formatAssignmentDeadline`; extend accepted offset timestamps to microseconds and short `+00`/`-00` offsets, normalizing only for parsing.

- [ ] Write failing tests for `2026-12-25T10:00:00.123456+00:00` and `2026-12-25T10:00:00+00`, UTC+7 display, invalid dates, and `now === deadline` returning closed.
- [ ] Run `cd frontend; node --test tests/data/assignmentDeadline.test.js`; confirm the new timestamp cases fail.
- [ ] Extend the parser without weakening calendar/date validation; test both normalized and existing timestamp forms.
- [ ] Rerun the targeted test and confirm pass; commit with `fix: parse database deadline precision and offsets`.

### Task 3: Teacher/student UI behavior (BUG-13–17)

**Files:** Modify `frontend/src/data/submissionArchive.js`, `frontend/src/components/assignment-detail/PublishedResultPanel.jsx`, `frontend/src/pages/StudentSubmissionPage.jsx`, `frontend/src/pages/CreateAssignmentPage.jsx`, `frontend/src/data/assignmentForm.js`; test `frontend/tests/data/submissionArchive.test.js`, `frontend/tests/components/assignment-detail/PublishedResultPanel.test.js`, `frontend/tests/components/student/StudentExperience.test.js`, `frontend/tests/data/assignmentForm.test.js`.

**Interfaces:** Search uses both numeric attempt and displayed `Lần N`; result form trims feedback/reason before request; student history labels teacher notes as teacher notes and exposes `Xem nhận xét`/`Thu gọn`; Cancel clears selected files without navigation; class options include ACTIVE only.

- [ ] Add failing tests for search `Lần 1`, whitespace-only feedback/reason, teacher note label and open/close text, Cancel leaving attempt count untouched, and archived class absent/rejected even if selected by stale state.
- [ ] Run `cd frontend; node --test tests/data/submissionArchive.test.js tests/components/assignment-detail/PublishedResultPanel.test.js tests/components/student/StudentExperience.test.js tests/data/assignmentForm.test.js`; confirm the new cases fail.
- [ ] Implement the five behaviors in their owning files; keep API-side whitespace validation as the final guard.
- [ ] Rerun targeted tests and manually recheck `TC_Tch_010`, `TC_Tch_013`, `TC_Stu_005`, `TC_Stu_006` and archived-class Bonus. Commit with `fix: align review and submission UI with test cases`.

### Task 4: Teacher result concurrency and expiring evidence (BUG-51)

**Files:** Modify `frontend/src/components/assignment-detail/PublishedResultPanel.jsx`, `frontend/src/pages/AssignmentDetailPage.jsx`; test `frontend/tests/components/assignment-detail/PublishedResultPanel.test.js`, `frontend/tests/data/assignmentDetailState.test.js`; add an API regression in `backend/tests/submissionManualResult.test.js` only if the server's `expected_version` check is not already covered.

**Interfaces:** Capture `expected_version` once in `beginEdit()` and send that captured value in `correctResult`; polling may refresh the list but not the active edit version. Refresh references with `referenceService.listReferences(assignmentId)` before their 300-second signed URLs expire, and on visible-tab return.

- [ ] Add failing tests: change `submission.publishedResult.version` while editing, then save with the original version and observe 409; refresh reference URLs after expiry without resetting the edit form or starting AI again.
- [ ] Run `cd frontend; node --test tests/components/assignment-detail/PublishedResultPanel.test.js tests/data/assignmentDetailState.test.js`; confirm the new cases fail.
- [ ] Implement fixed edit version and bounded reference refresh; avoid overlapping polls and avoid discarding a usable URL on a transient refresh error.
- [ ] Rerun targeted tests, then manually check two-teacher edit and opening a reference image after five minutes. Commit with `fix: preserve edit version and refresh evidence URLs`.

### Task 5: Four teacher reference images (BUG-12)

**Files:** Modify `backend/src/modules/assignments/referenceService.js`, `backend/src/createDependencies.js`, `frontend/src/components/assignment-detail/ReferenceCard.jsx`; test `backend/tests/referenceService.test.js`, `backend/tests/references.test.js`, `frontend/tests/components/assignment-detail/ReferenceArchive.test.js`.

**Interfaces:** On adding a new reference, reject when the assignment already has four images; replacing an existing image does not change count. `AI_MAX_REFERENCE_IMAGES=4` remains aligned with upload validation.

- [ ] Add failing tests for the fifth add request returning a specific 4xx and preserving the first four files; replacement at four succeeds; button is unavailable at four.
- [ ] Run the three targeted test files and confirm the new cases fail.
- [ ] Enforce the limit before storage upload in the backend, expose an understandable error, and reflect it in the frontend.
- [ ] Rerun tests and manually check `TC_Tch_009`; confirm Render/backend config has `AI_MAX_REFERENCE_IMAGES=4`. Commit with `fix: enforce four reference images per assignment`.

## Completion

- [ ] Run `cd frontend; npm test; npm run lint; npm run build` and `cd backend; npm test; npm run lint`.
- [ ] Record actual outcomes for BUG-11–17, 37–38, 50–51 in the bug tracker after testing; do not mark a bug Pass from unit tests alone.
