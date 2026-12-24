import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'

import { requestId } from './common/requestId.js'
import { sendData } from './common/response.js'
import { createErrorHandler, notFound } from './middleware/errorHandler.js'
import { createOriginGuard } from './middleware/originGuard.js'

export function createApp({
  frontendOrigin = 'http://localhost:5173',
  registerRoutes = () => {},
  logger = console,
  trustProxy = false,
} = {}) {
  const app = express()

  app.set('trust proxy', trustProxy)
  app.disable('x-powered-by')
  app.use(helmet())
  app.use('/api', (_request, response, next) => {
    response.set('Cache-Control', 'private, no-store')
    next()
  })
  app.use(requestId)
  app.use(cors({ origin: frontendOrigin, credentials: true }))
  app.use('/api/auth', rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' } },
  }))
  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' } },
  }))
  app.use(express.json({ limit: '1mb' }))
  app.use(cookieParser())
  app.use(createOriginGuard(frontendOrigin))

  app.get('/api/health', (_request, response) => {
    sendData(response, { status: 'ok' })
  })

  registerRoutes(app)
  app.use(notFound)
  app.use(createErrorHandler(logger))
  return app
}
