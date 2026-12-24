import assert from 'node:assert/strict'
import test from 'node:test'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { searchFilter } from '../src/common/searchFilter.js'
import { createAccountSchema } from '../src/modules/accounts/accountValidators.js'
import { loginSchema } from '../src/modules/auth/authValidators.js'

test('API security headers, no-store, request IDs and malformed JSON', async () => {
  const app = createApp({ logger: { error() {} } })
  const health = await request(app).get('/api/health').set('x-request-id', 'untrusted')
  assert.equal(health.status, 200)
  assert.equal(health.headers['x-content-type-options'], 'nosniff')
  assert.ok(health.headers['content-security-policy'])
  assert.match(health.headers['cache-control'], /no-store/)
  assert.notEqual(health.headers['x-request-id'], 'untrusted')
  const malformed = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{invalid json')
  assert.equal(malformed.status, 400)
  assert.equal(malformed.body.error.code, 'INVALID_JSON')
  assert.equal((await request(app).get('/api/nonexistent-qa-route')).status, 404)
})

test('auth rate limiting returns 429', async () => {
  const app = createApp()
  let response
  for (let i = 0; i < 31; i++) response = await request(app).get('/api/auth/unknown')
  assert.equal(response.status, 429)
  assert.equal(response.body.error.code, 'RATE_LIMITED')
})

test('one trusted proxy separates clients and ignores spoofed earlier addresses', async () => {
  const app = createApp({ trustProxy: 1 })
  let response
  for (let i = 0; i < 30; i++) {
    response = await request(app).get('/api/auth/unknown').set('X-Forwarded-For', `192.0.2.${i + 1}, 198.51.100.10`)
  }
  assert.notEqual(response.status, 429)
  response = await request(app).get('/api/auth/unknown').set('X-Forwarded-For', '192.0.2.99, 198.51.100.10')
  assert.equal(response.status, 429)
  response = await request(app).get('/api/auth/unknown').set('X-Forwarded-For', '198.51.100.11')
  assert.notEqual(response.status, 429)
})

test('search rejects PostgREST operators and wildcard input', () => {
  for (const value of ['zzz,full_name.ilike.%admin%', '%', '*', 'x(y)', 'x"y']) {
    assert.throws(() => searchFilter(['username'], value), error => error.code === 'INVALID_SEARCH')
  }
  assert.equal(searchFilter(['email'], 'teacher@educraft.test'), 'email.ilike."%teacher@educraft.test%"')
})

test('password whitespace is preserved and blank login is rejected', () => {
  const input = { username: 'qa', full_name: 'QA', email: 'qa@example.com', password: '  123456  ', role: 'STUDENT' }
  assert.equal(createAccountSchema.body.parse(input).password, input.password)
  assert.equal(loginSchema.body.safeParse({ email: input.email, password: '   ' }).success, false)
})
