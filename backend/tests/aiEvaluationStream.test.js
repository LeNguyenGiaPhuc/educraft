import assert from 'node:assert/strict'
import test from 'node:test'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { createAiEvaluationStreamRouter } from '../src/modules/ai-evaluations/aiEvaluationStreamRoutes.js'

const submissionId = '11111111-1111-4111-8111-111111111111'
const route = `/api/submissions/${submissionId}/ai-evaluation/stream`
const post = (app, path = route) => request(app).post(path).set('Origin', 'http://localhost:5173')

function appFor(role = 'TEACHER') {
  let runs = 0
  const authenticate = (req, _res, next) => {
    req.auth = { profile: { id: 'teacher', role, status: 'ACTIVE' } }
    next()
  }
  const app = createApp({ logger: { error() {} }, registerRoutes(app) {
    app.use('/api', createAiEvaluationStreamRouter({ authenticate, aiEvaluationService: {
      async runEvaluation() { runs++; throw new Error('legacy model run') },
    } }))
  } })
  return { app, get runs() { return runs } }
}

test('legacy stream returns background-only conflict without starting a model run', async () => {
  const target = appFor()
  const responses = await Promise.all([post(target.app), post(target.app)])
  for (const response of responses) {
    assert.equal(response.status, 409)
    assert.equal(response.body.error.code, 'AI_BACKGROUND_ONLY')
  }
  assert.equal(target.runs, 0)
})

test('legacy stream retains role and UUID validation', async () => {
  assert.equal((await post(appFor('STUDENT').app)).status, 403)
  assert.equal((await post(appFor().app, '/api/submissions/bad/ai-evaluation/stream')).status, 400)
})
