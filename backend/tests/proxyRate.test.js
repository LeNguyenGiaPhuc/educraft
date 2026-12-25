import test from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { createHmac } from 'node:crypto'

const secret = 'local-test-key-only'.repeat(2)
function proof(ip, time = Date.now()) {
  const message = time + '.' + ip
  return message + '.' + createHmac('sha256', secret).update(message).digest('hex')
}
function app() {
  return createApp({ trustProxy: 1, proxySecret: secret, registerRoutes(server) {
    server.use('/api/auth', (_, res) => res.sendStatus(204))
  } })
}
test('auth and general quotas are visible independently, normal sessions remain usable', async () => {
  const server = app()
  for (let i = 0; i < 30; i++) await request(server).post('/api/auth/login').set("Origin", "http://localhost:5173").expect(204)
  const limited = await request(server).post('/api/auth/login').set("Origin", "http://localhost:5173").expect(429)
  assert.match(limited.headers.ratelimit, /"auth"; r=0;/)
  assert.ok(Number(limited.headers['retry-after']) > 0)
  await request(server).get('/api/auth/me').expect(204)
  await request(server).post('/api/auth/refresh').set("Origin", "http://localhost:5173").expect(204)
  await request(server).post('/api/auth/logout').set("Origin", "http://localhost:5173").expect(204)
  await request(server).post('/api/auth/login/').set("Origin", "http://localhost:5173").expect(429)
})
test('verified edge IP separates users behind the same proxy and groups one user across proxies', async () => {
  const server = app()
  const call = (ip, proxy) => request(server).post('/api/auth/login').set("Origin", "http://localhost:5173").set('X-Forwarded-For', proxy)
    .set('X-Educraft-Client', proof(ip))
  const first = await call('192.0.2.1','198.51.100.1')
  assert.match(first.headers.ratelimit, /"auth"; r=29;/)
  assert.match(first.headers.ratelimit, /"api"; r=299;/)
  const second = await call('192.0.2.2','198.51.100.1')
  assert.match(second.headers.ratelimit, /"auth"; r=29;/)
  assert.match((await call('192.0.2.1','198.51.100.2')).headers.ratelimit, /"auth"; r=28;/)
})
test('invalid and expired proofs always fall back to the immediate trusted hop', async () => {
  const server = app()
  const cases = ['bad', proof('192.0.2.1', Date.now()-120000), proof('192.0.2.2').replace('192.0.2.2','192.0.2.3'), proof('invalid')]
  for (const [i, value] of cases.entries()) {
    const result = await request(server).get('/api/health').set('X-Forwarded-For','198.51.100.1').set('X-Educraft-Client', value)
    assert.match(result.headers.ratelimit, new RegExp('r=' + (299-i) + ';'))
  }
})

test('health reports the source of the limit without exposing IP or proof', async () => {
  const server = app()
  const ip = '192.0.2.1'
  const response = await request(server).get('/api/health').set('X-Educraft-Client', proof(ip))
  assert.equal(response.headers['x-educraft-client-source'], 'verified-edge')
  assert.ok(!JSON.stringify(response.headers).includes(ip))
  await request(server).get('/api/health').expect('X-Educraft-Client-Source', 'direct')
})
