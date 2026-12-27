import 'dotenv/config'

import { createApp } from './app.js'
import { loadEnv } from './config/env.js'
import { createDependencies } from './createDependencies.js'

const config = loadEnv()
const dependencies = createDependencies(config)
const app = createApp({
  frontendOrigin: config.FRONTEND_ORIGIN,
  proxySecret: process.env.EDUCRAFT_PROXY_SECRET,
  trustProxy: config.NODE_ENV === 'production' ? 1 : false,
  registerRoutes(expressApp) {
    expressApp.use('/api/auth', dependencies.authRouter)
    expressApp.use('/api/admin', dependencies.accountRouter)
    expressApp.use('/api/admin', dependencies.classRouter)
    expressApp.use('/api/admin', dependencies.aiUsageRouter)
    expressApp.use('/api/teacher', dependencies.teacherClassRouter)
    expressApp.use('/api/student', dependencies.studentRouter)
    expressApp.use('/api', dependencies.assignmentRouter)
    expressApp.use('/api', dependencies.referenceRouter)
    expressApp.use('/api', dependencies.submissionRouter)
    expressApp.use('/api', dependencies.submissionUploadRouter)
    expressApp.use('/api', dependencies.duplicateRouter)
    expressApp.use('/api', dependencies.aiEvaluationRouter)
    expressApp.use('/api', dependencies.aiEvaluationStreamRouter)
  },
})

const server = app.listen(config.PORT, () => {
  console.log(`EduCraft API listening on port ${config.PORT}`)
})

let queueRetry = null
async function startQueue() {
  try {
    const check = await dependencies.gateway.adminClient.from('ai_jobs').select('id').limit(1)
    if (check.error) return false
    dependencies.aiJobWorker.start()
    clearInterval(queueRetry)
    return true
  } catch (error) {
    console.error('Không thể kết nối hàng đợi AI:', error?.code ?? 'UNKNOWN')
    return false
  }
}
if (!await startQueue()) {
  console.warn('AI chạy nền chưa sẵn sàng; sẽ thử lại sau khi kết nối hoặc áp dụng migration.')
  queueRetry = setInterval(startQueue, 30000)
  queueRetry.unref()
}

const uploadCleanup = setInterval(() => {
  dependencies.stagedImages.cleanupExpired().catch(() => {
    console.error('Không thể dọn ảnh tạm đã hết hạn.')
  })
  dependencies.submissionUploadService.cleanupExpired().catch((error) => {
    console.error('Không thể dọn phiên tải ảnh cũ:', error?.code ?? 'UNKNOWN')
  })
}, 60 * 60 * 1000)
uploadCleanup.unref()

async function shutdown() {
  clearInterval(queueRetry)
  clearInterval(uploadCleanup)
  await dependencies.aiJobWorker.stop()
  server.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
