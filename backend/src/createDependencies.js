import { createSupabaseGateway } from './config/supabase.js'
import { createAuthenticate } from './middleware/authenticate.js'
import { createAccountController } from './modules/accounts/accountController.js'
import { createAccountRouter } from './modules/accounts/accountRoutes.js'
import { createAccountService } from './modules/accounts/accountService.js'
import { createAiEvaluationController } from './modules/ai-evaluations/aiEvaluationController.js'
import { createAiEvaluationRouter } from './modules/ai-evaluations/aiEvaluationRoutes.js'
import { createAiEvaluationStreamRouter } from './modules/ai-evaluations/aiEvaluationStreamRoutes.js'
import { createAiEvaluationInputService } from './modules/ai-evaluations/aiEvaluationInputService.js'
import { createAiJobWorker } from './modules/ai-evaluations/aiJobWorker.js'
import { createBackgroundEvaluationService } from './modules/ai-evaluations/backgroundEvaluationService.js'
import { createAiUsageController } from './modules/ai-evaluations/aiUsageController.js'
import { createAiUsageRouter } from './modules/ai-evaluations/aiUsageRoutes.js'
import { createAiResultCache } from './modules/ai-evaluations/aiResultCache.js'
import {
  createAiUsageRecorder,
  createAiUsageService,
} from './modules/ai-evaluations/aiUsageService.js'
import {
  createAiEvaluationService,
  createAssignmentEvaluationInvalidator,
} from './modules/ai-evaluations/aiEvaluationService.js'
import { createGeminiAiProvider } from './modules/ai-evaluations/providers/geminiAiProvider.js'
import { createOllamaAiProvider } from './modules/ai-evaluations/providers/ollamaAiProvider.js'
import { createAssignmentController } from './modules/assignments/assignmentController.js'
import { createAssignmentRouter } from './modules/assignments/assignmentRoutes.js'
import { createAssignmentService } from './modules/assignments/assignmentService.js'
import { createClassController } from './modules/classes/classController.js'
import { createClassRouter } from './modules/classes/classRoutes.js'
import { createClassService } from './modules/classes/classService.js'
import { createTeacherClassController } from './modules/classes/teacherClassController.js'
import { createTeacherClassRouter } from './modules/classes/teacherClassRoutes.js'
import { createTeacherClassService } from './modules/classes/teacherClassService.js'
import { createReferenceController } from './modules/assignments/referenceController.js'
import { createReferenceRouter } from './modules/assignments/referenceRoutes.js'
import { createReferenceService } from './modules/assignments/referenceService.js'
import { createAuthController } from './modules/auth/authController.js'
import { createAuthRouter } from './modules/auth/authRoutes.js'
import { createAuthService } from './modules/auth/authService.js'
import { createStagedImages } from './modules/storage/stagedImages.js'
import { createRequiredImageUpload } from './modules/storage/imageUpload.js'
import { createStorageService } from './modules/storage/storageService.js'
import { createSubmissionController } from './modules/submissions/submissionController.js'
import { createSubmissionRouter } from './modules/submissions/submissionRoutes.js'
import { createSubmissionService } from './modules/submissions/submissionService.js'
import { createSubmissionUploadService } from './modules/submissions/submissionUploadService.js'
import { createSubmissionUploadRouter } from './modules/submissions/submissionUploadRoutes.js'
import { createDuplicateReviewService } from './modules/submissions/duplicateReviewService.js'
import { createDuplicateRouter } from './modules/submissions/duplicateRoutes.js'
import { createStudentDashboardController } from './modules/students/studentDashboardController.js'
import { createStudentDashboardRouter } from './modules/students/studentDashboardRoutes.js'
import { createStudentDashboardService } from './modules/students/studentDashboardService.js'

export function createAiProvider(config) {
  if (config.AI_PROVIDER === 'gemini') {
    return createGeminiAiProvider({
      apiKey: config.GEMINI_API_KEY,
      model: config.GEMINI_MODEL,
      timeoutMs: config.AI_TIMEOUT_MS,
      inputUsdPer1mTokens: config.AI_GEMINI_INPUT_USD_PER_1M_TOKENS,
      outputUsdPer1mTokens: config.AI_GEMINI_OUTPUT_USD_PER_1M_TOKENS,
    })
  }

  if (config.AI_PROVIDER === 'ollama') {
    return createOllamaAiProvider({
      baseUrl: config.OLLAMA_BASE_URL,
      model: config.OLLAMA_MODEL,
      timeoutMs: config.AI_TIMEOUT_MS,
      numCtx: config.OLLAMA_NUM_CTX,
      numPredict: config.OLLAMA_NUM_PREDICT,
      fetchImpl: config.OLLAMA_FETCH_IMPL,
    })
  }

  throw new Error(`Unsupported AI provider: ${config.AI_PROVIDER}`)
}

export function createDependencies(config) {
  const gateway = createSupabaseGateway(config)
  const authService = createAuthService({
    ...gateway,
    googleOAuthCallbackUrl: config.GOOGLE_OAUTH_CALLBACK_URL,
  })
  const authenticate = createAuthenticate(gateway)

  const accountService = createAccountService({ adminClient: gateway.adminClient })
  const accountController = createAccountController({ accountService })
  const accountRouter = createAccountRouter({
    controller: accountController,
    authenticate,
  })

  const storageService = createStorageService({ adminClient: gateway.adminClient })
  const classService = createClassService({
    adminClient: gateway.adminClient,
    storageService,
  })
  const classController = createClassController({ classService })
  const classRouter = createClassRouter({
    controller: classController,
    authenticate,
  })

  const teacherClassService = createTeacherClassService()
  const teacherClassController = createTeacherClassController({
    classService: teacherClassService,
  })
  const teacherClassRouter = createTeacherClassRouter({
    controller: teacherClassController,
    authenticate,
  })

  const assignmentService = createAssignmentService({ adminClient: gateway.adminClient })
  const assignmentController = createAssignmentController({ assignmentService })
  const assignmentRouter = createAssignmentRouter({
    controller: assignmentController,
    authenticate,
  })
  const invalidateEvaluations = createAssignmentEvaluationInvalidator({
    adminClient: gateway.adminClient,
  })
  const referenceService = createReferenceService({
    assignmentService,
    storageService,
    invalidateEvaluations,
  })
  const referenceController = createReferenceController({ referenceService })
  const stagedImages = createStagedImages(gateway.adminClient)
  const referenceRouter = createReferenceRouter({
    stagedImages, assignmentService,
    controller: referenceController,
    authenticate,
    imageUpload: createRequiredImageUpload(),
  })
  const submissionService = createSubmissionService({
    adminClient: gateway.adminClient,
    assignmentService,
    storageService,
  })
  const submissionController = createSubmissionController({ submissionService })
  const submissionRouter = createSubmissionRouter({
    controller: submissionController,
    authenticate,
    imageUpload: createRequiredImageUpload(),
  })
  const submissionUploadService = createSubmissionUploadService({
    adminClient: gateway.adminClient,
    storageService,
    submissionService,
  })
  const submissionUploadRouter = createSubmissionUploadRouter({
    stagedImages,
    service: submissionUploadService,
    authenticate,
    imageUpload: createRequiredImageUpload(),
  })
  const studentService = createStudentDashboardService()
  const studentController = createStudentDashboardController({ studentService })
  const studentRouter = createStudentDashboardRouter({
    controller: studentController,
    authenticate,
  })
  const inputService = createAiEvaluationInputService({
    adminClient: gateway.adminClient,
    assignmentService,
    referenceService,
    storageService,
    maxReferenceImages: config.AI_MAX_REFERENCE_IMAGES,
    maxTotalBytes: config.AI_MAX_TOTAL_BYTES,
  })
  const provider = createAiProvider(config)
  const aiUsageRecorder = createAiUsageRecorder({ adminClient: gateway.adminClient })
  const duplicateReviewService = createDuplicateReviewService({
    adminClient: gateway.adminClient, storageService, provider, submissionService,
    usageRecorder: aiUsageRecorder,
  })
  const duplicateRouter = createDuplicateRouter({ service: duplicateReviewService, authenticate })
  const backgroundEvaluationService = createBackgroundEvaluationService({
    adminClient: gateway.adminClient, storageService, provider, usageRecorder: aiUsageRecorder,
    resultCache: createAiResultCache({ adminClient: gateway.adminClient }),
    modelName: config.AI_PROVIDER === 'gemini' ? config.GEMINI_MODEL : config.OLLAMA_MODEL,
  })
  const aiJobWorker = createAiJobWorker({
    adminClient: gateway.adminClient,
    handlers: {
      PREPARE_REFERENCE: job => backgroundEvaluationService.prepare(job.target_id, job.reference_revision),
      EVALUATE_SUBMISSION: job => backgroundEvaluationService.evaluate(job.target_id, job.reference_revision, job),
      CHECK_DUPLICATE: job => duplicateReviewService.check(job.target_id),
    },
  })
  const aiEvaluationService = createAiEvaluationService({
    adminClient: gateway.adminClient,
    assignmentService,
    submissionService,
    inputService,
    provider,
    usageRecorder: aiUsageRecorder,
  })
  const aiEvaluationController = createAiEvaluationController({ aiEvaluationService })
  const aiEvaluationRouter = createAiEvaluationRouter({
    controller: aiEvaluationController,
    authenticate,
  })
  const aiUsageService = createAiUsageService({
    adminClient: gateway.adminClient,
    pricing: config.AI_PROVIDER === 'gemini'
      && config.AI_GEMINI_INPUT_USD_PER_1M_TOKENS != null
      && config.AI_GEMINI_OUTPUT_USD_PER_1M_TOKENS != null
      ? { model: config.GEMINI_MODEL, input_usd_per_1m_tokens: config.AI_GEMINI_INPUT_USD_PER_1M_TOKENS,
        output_usd_per_1m_tokens: config.AI_GEMINI_OUTPUT_USD_PER_1M_TOKENS,
        effective_date: config.AI_GEMINI_PRICING_EFFECTIVE_DATE ?? null }
      : null,
  })
  const aiEvaluationStreamRouter = createAiEvaluationStreamRouter({
    aiEvaluationService,
    authenticate,
  })
  const aiUsageController = createAiUsageController({ aiUsageService })
  const aiUsageRouter = createAiUsageRouter({
    controller: aiUsageController,
    authenticate,
  })
  const authController = createAuthController({
    authService,
    frontendOrigin: config.FRONTEND_ORIGIN,
    nodeEnv: config.NODE_ENV,
  })
  const authRouter = createAuthRouter({
    controller: authController,
    authenticate,
  })

  return {
    accountRouter,
    assignmentRouter,
    aiEvaluationRouter,
    aiEvaluationStreamRouter,
    aiJobWorker,
    aiUsageRouter,
    authRouter,
    authenticate,
    classRouter,
    duplicateRouter,
    gateway,
    referenceRouter,
    studentRouter,
    submissionRouter,
    stagedImages,
    submissionUploadRouter,
    submissionUploadService,
    teacherClassRouter,
  }
}
