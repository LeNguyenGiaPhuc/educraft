# Phúc: Submission integrity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix BUG-42–44, 49 and the valid parts of BUG-52, keeping student uploads isolated, ordered and available in archived-class rules.

**Architecture:** Resume only an upload session belonging to the current student and the exact selected page set; stale completed sessions never claim a new submission. Enforce archived-class access inside the database RPC, compare suspected duplicates only across students, and sort/present all pages. Existing stored incorrect duplicate checks need a controlled data cleanup.

**Tech Stack:** React 19, Express, Supabase SQL, Node `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-20-phuc-test-findings-design.md`

## Global Constraints

- Do not add a fixed page-count limit to a student's attempt; retain per-file MIME/size checks.
- Add a new migration rather than modifying `202609140004_submission_attempt_rpc.sql`.
- Do not delete historic submissions or images when cleaning incorrect duplicate flags.
- Apply SQL only after the code/migration is reviewable and the target database is confirmed.

## Review Focus

1. Lost response after `/complete` followed by a different selected file must upload the new file: Task 1 tests it.
2. A retry of the same in-flight upload must not create a duplicate attempt: Task 1 tests it.
3. Student B in the same tab must not inherit Student A's upload ID: Task 1 tests it.
4. Existing same-student duplicate flags must disappear without removing cross-student warnings: Task 3 tests the cleanup criteria.
5. Two or more pages must retain selected order and remain visible in student history: Task 4 tests it.

---

### Task 1: Upload recovery and account isolation (BUG-42, 44)

**Files:** Modify `frontend/src/data/studentSubmissionSession.js`, `frontend/src/pages/StudentSubmissionPage.jsx`, `frontend/src/contexts/AuthProvider.jsx`; test `frontend/tests/data/studentSubmissionSession.test.js`, `frontend/tests/components/student/StudentExperience.test.js`, add `frontend/tests/contexts/AuthProvider.test.js` if logout clearing lacks coverage.

**Interfaces:** `createStudentSubmissionSession(assignmentId, service, { storage, studentId })` stores a student-scoped session record with upload ID and selected-page fingerprints; a completed session is returned only for a retry of the same selected pages, then cleared. Logout removes `educraft-upload:` records even if the logout request fails.

- [ ] Add failing tests for lost `/complete` response with a new image, same-file retry, new account in the same tab, and logout network failure. Assert new images really reach `uploadPage` and no old submission is reported as new.
- [ ] Run `cd frontend; node --test tests/data/studentSubmissionSession.test.js tests/components/student/StudentExperience.test.js tests/contexts/AuthProvider.test.js`; confirm failures for the new cases.
- [ ] Implement student-scoped keys and page-set identity; compare stored server session ownership and status before resume; clear stale records on success/logout. Keep server `student_id` checks as the authoritative guard.
- [ ] Rerun targeted tests and manually retry `TC_Sec_006` and `TC_Sec_008`. Commit with `fix: isolate and recover student upload sessions`.

### Task 2: Archived-class rule in legacy submission RPC (BUG-43)

**Files:** Create `supabase/migrations/202612200001_archived_legacy_submission_guard.sql`; modify `backend/src/modules/submissions/submissionService.js` only if error mapping needs correction; test `supabase/tests/004_submission_attempt_rpc_check.sql`, add `supabase/tests/013_archived_legacy_submission_check.sql`, update `backend/tests/submissionService.test.js`.

**Interfaces:** `public.create_submission_attempt(uuid)` returns `CLASS_ARCHIVED` before allocating an attempt or uploading, and the API maps it to HTTP 409.

- [ ] Write a failing SQL check that an enrolled student cannot create an attempt in an ARCHIVED class and that no `submissions` row is inserted; test ACTIVE class still works. Add a backend mapping assertion for 409.
- [ ] Run the backend targeted test; use a disposable/test database for the SQL check and observe failure before migration.
- [ ] Create a migration replacing the RPC body with the class-status guard, keeping the existing lock, role, enrollment, assignment-state and deadline checks in their original order where possible.
- [ ] Apply the migration to the confirmed test database, rerun SQL/API checks, then test `TC_Sec_007` against the deployed target. Commit migration/tests with `fix: reject legacy submissions to archived classes`.

### Task 3: Cross-student duplicate review and stored flags (BUG-49)

**Files:** Modify `backend/src/modules/submissions/duplicateReviewService.js`; test `backend/tests/duplicateReviewService.test.js`; create a reviewed one-off SQL cleanup in `supabase/maintenance/clear_self_duplicate_checks.sql` only if live data contains same-student pairs.

**Interfaces:** `check(submissionId)` reads `student_id` with each candidate and skips candidates with the same student. `getTeacherEvidence` presents selected and other image in the correct order, regardless of canonical UUID ordering.

- [ ] Add failing tests for same student attempts 1/2 (no warning), two different students (warning retained), and reversed canonical UUID ordering (evidence labels still correct).
- [ ] Run `cd backend; node --test tests/duplicateReviewService.test.js`; confirm new cases fail.
- [ ] Implement candidate filtering and selected/other evidence projection. Draft a SELECT preview of self-pairs, followed by DELETE scoped only to self-pairs if such rows exist; keep distinct-student checks.
- [ ] Rerun targeted test and test `TC_TchAdv_003`. After review, run cleanup against the confirmed test DB and verify the count of removed self-pairs. Commit code/tests/cleanup script with `fix: compare duplicate work across students only`.

### Task 4: Ordered multi-page history (accepted part of BUG-52)

**Files:** Modify `backend/src/modules/submissions/submissionService.js`, `frontend/src/services/studentSubmissionAdapter.js`, `frontend/src/pages/StudentSubmissionPage.jsx`; test `backend/tests/submissionReadService.test.js`, `frontend/tests/services/studentSubmissionAdapter.test.js`, `frontend/tests/components/student/StudentExperience.test.js`.

**Interfaces:** Submission projection sorts `submission_files` by `page_order` before signing; adapter keeps all files and a `pageCount`; history displays count and links/previews for all pages in that order.

- [ ] Add failing tests with page orders 2 then 1 returned from the database; assert API and UI show 1 then 2, with both pages accessible. Add a test that more than four valid images remain allowed.
- [ ] Run the three targeted test files and confirm failures for ordering/display, while the unlimited-page rule remains intact.
- [ ] Sort in the projection (nested PostgREST order is not assumed), map the full array, and render all pages. Keep the current filename behavior for one-page submissions.
- [ ] Rerun targeted tests and manually check `TC_StuAdv_004` with two pages. Commit with `fix: preserve page order and show all submitted images`.

## Tester response and completion

- [ ] For BUG-52, set `After Status` to partial acceptance until ordering/display pass. In `Action / reason`, use the exact reason in the spec: no fixed page cap because valid submissions vary with the assignment; request the tester remove only that expectation from `TC_StuAdv_004`.
- [ ] Run `cd frontend; npm test; npm run lint; npm run build` and `cd backend; npm test; npm run lint`; run the SQL check against the same DB that testers will use.
