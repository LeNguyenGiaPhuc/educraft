# Phúc: AI reliability and usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the valid parts of BUG-29, 53 and 56 while keeping automatic result publication and giving testers precise reasons for adjusted expectations.

**Architecture:** Treat AI cost as a configured estimate from provider token usage, with unknown values stored as null. Publish valid background AI results automatically, but keep diagnostic warnings teacher-facing and retire legacy manual AI execution so it cannot race the worker. Stabilize identical inputs with a content-and-version key, independent of teacher edits.

**Tech Stack:** Express, Gemini/Ollama providers, Supabase SQL, React, Node `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-20-phuc-test-findings-design.md`

## Global Constraints

- AI processing success publishes automatically; a warning does not introduce a teacher approval gate.
- A total AI failure uses the existing teacher manual-result fallback.
- A cost estimate is not the provider's final bill. Missing token count or missing configured rates yields `null`, never zero.
- Cache keys include assignment reference revision and AI model/prompt versions; changing the reference invalidates reuse.
- Any SQL change is a new migration, followed by a test on the confirmed database.

## Review Focus

1. Gemini responses with missing usage fields must remain unpriced: Task 1 tests it.
2. Ollama calls should count as calls but have unknown monetary cost, not a zero-cost priced call: Task 1 tests it.
3. A checker failure after a valid comparison still publishes a result and alerts the teacher: Task 2 tests it.
4. Two simultaneous manual POST requests cannot start two model runs: Task 2 tests it.
5. The same bytes under a new reference revision must be re-evaluated, not served from the old cache: Task 3 tests it.

---

### Task 1: Usage estimates and filters (BUG-29)

**Files:** Modify `backend/src/modules/ai-evaluations/providers/geminiAiProvider.js`, `backend/src/modules/ai-evaluations/providers/ollamaAiProvider.js`, `backend/src/modules/ai-evaluations/aiUsageService.js`, `backend/src/modules/ai-evaluations/aiUsageController.js`, `backend/src/modules/ai-evaluations/aiUsageRoutes.js`, `backend/src/config/env.js`, `backend/src/createDependencies.js`, `frontend/src/components/AdminAiUsagePanel.jsx`, `frontend/src/services/aiUsageService.js`; create `supabase/migrations/202612200002_ai_usage_filters.sql`; test `backend/tests/geminiAiProvider.test.js`, `backend/tests/ollamaAiProvider.test.js`, `backend/tests/aiUsageService.test.js`, `backend/tests/aiUsageRoutes.test.js`, `frontend/tests/components/AdminAiUsagePanel.test.js` (new).

**Interfaces:** Config `AI_GEMINI_INPUT_USD_PER_1M_TOKENS` and `AI_GEMINI_OUTPUT_USD_PER_1M_TOKENS` are optional nonnegative numbers for the configured `GEMINI_MODEL`. A successful Gemini interaction with both token counts and configured rates stores `cost_usd = (input_tokens * input_rate + output_tokens * output_rate) / 1_000_000`; otherwise null. `GET /api/admin/ai-usage?from=YYYY-MM-DD&to=YYYY-MM-DD&model=...&provider=...` returns filtered summary using inclusive Vietnam calendar days; no filters retains existing total-summary behavior.

- [ ] Add failing provider tests for configured-rate estimate, missing tokens/rates, and Ollama cost null; add route/service tests for inclusive date boundaries, model/provider filters, and invalid query returning 400. Add UI tests for filter inputs and unpriced-call label.
- [ ] Run the targeted backend/frontend test files and confirm new failures.
- [ ] Implement provider usage normalization, optional rate config, filtered summary RPC/migration and frontend filters. Keep old unpriced logs unchanged; show rate basis/date in the UI when a rate is configured.
- [ ] Rerun tests, then compare a controlled 3-call sample against stored logs and filters. Commit with `fix: estimate and filter AI usage without false zero costs`.
- [ ] Before live verification, configure the chosen Gemini model/tier rates on Render and record their effective date. If rates are unavailable, report cloud cost as unknown rather than asserting exact billing.

### Task 2: Safe automatic publication and legacy AI route (BUG-53)

**Files:** Modify `backend/src/modules/ai-evaluations/backgroundEvaluationService.js`, `backend/src/modules/ai-evaluations/aiEvaluationRoutes.js`, `backend/src/modules/ai-evaluations/aiEvaluationStreamRoutes.js`, `backend/src/modules/submissions/submissionService.js`, `frontend/src/components/assignment-detail/SubmissionReviewPanel.jsx`, `frontend/src/pages/StudentSubmissionPage.jsx`; create `backend/tests/aiEvaluationRoutes.test.js`; test `backend/tests/backgroundEvaluationService.test.js`, `frontend/tests/components/assignment-detail/ReviewWorkspace.test.js`, `frontend/tests/components/student/StudentExperience.test.js`.

**Interfaces:** Valid background evaluation remains published even when `unreadable > 0` or checker asks for review, with a teacher-facing warning. All pages unreadable leaves the job failed and enables manual-result fallback. Legacy POST and stream endpoints do not run the model; return a documented `AI_BACKGROUND_ONLY` conflict/status, while GET status remains available. Remove the obsolete manual AI action from teacher UI.

- [ ] Add failing tests for partial unreadability, checker failure, all-pages failure, student response omitting internal diagnostic text, teacher response retaining warning, and two simultaneous legacy POSTs producing zero model runs.
- [ ] Run targeted backend/frontend tests and confirm new failures.
- [ ] Separate teacher diagnostics from the public result projection; keep the automatic publish RPC for valid results. Disable legacy manual execution routes and remove their button, leaving manual grading after failed background AI intact.
- [ ] Rerun tests; verify `TC_StuAdv_005` with a blurred page and a forced checker failure. Commit with `fix: isolate AI warnings and retire duplicate manual runs`.

### Task 3: Stable grading for identical inputs (BUG-56)

**Files:** Modify `backend/src/modules/ai-evaluations/backgroundEvaluationService.js` and/or add focused `backend/src/modules/ai-evaluations/evaluationFingerprint.js`; create `supabase/migrations/202612200003_ai_result_fingerprints.sql`; test `backend/tests/backgroundEvaluationService.test.js`, add `backend/tests/evaluationFingerprint.test.js`.

**Interfaces:** Fingerprint is SHA-256 over ordered reference and submission image bytes plus `reference_revision`, model name, AI prompt version and checker prompt version. Reuse an existing **AI** evaluation only for the identical fingerprint; never reuse a teacher correction. If all ordered reference images and submission images are byte-identical, apply the exact-match coverage rule (100%) for that full set. Different revision/prompt/model or changed page order triggers a new evaluation.

- [ ] Add failing tests: identical ordered bytes yield the same score on attempts 1/2; exact full reference/submission image match yields 100; changed reference revision, model/prompt or page order does not reuse; teacher-edited result is not cached.
- [ ] Run targeted tests and confirm new failures.
- [ ] Implement fingerprint calculation and storage with a unique database key, and a worker-safe lookup/reuse path. Ensure cached publication still uses the current job lease and revision check.
- [ ] Rerun tests and reproduce `TC_AI_001` with the supplied sample images. Commit with `fix: stabilize repeated AI grading for identical images`.

## Tester response and completion

- [ ] BUG-29: `Action / reason` says cost is an estimate from token usage and configured prices, not the provider bill; leave historical missing data unpriced.
- [ ] BUG-53: `Action / reason` says valid AI results publish automatically and warning cases are marked for teacher review; all-pages failure uses manual grading. Ask the tester to replace the teacher-approval expectation with these assertions.
- [ ] BUG-56: if TC asserts 100 for merely similar (not byte-identical) images, use the exact response in the spec; do not reject the requirement for identical inputs to yield identical scores.
- [ ] Run `cd backend; npm test; npm run lint` and `cd frontend; npm test; npm run lint; npm run build`; verify against the deployed database/model before updating `After Status`.
