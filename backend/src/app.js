import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { installRateLimits } from './middleware/rateLimits.js'

import { requestId } from './common/requestId.js'
import { sendData } from './common/response.js'
import { createErrorHandler, notFound } from './middleware/errorHandler.js'
import { createOriginGuard } from './middleware/originGuard.js'

export function createApp({
  frontendOrigin = 'http://localhost:5173',
  registerRoutes = () => {},
  logger = console,
  trustProxy = false,
  proxySecret,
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
  installRateLimits(app, proxySecret)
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
