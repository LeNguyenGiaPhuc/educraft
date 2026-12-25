/* global process */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import middleware from '../middleware.js'

test('edge replaces incoming proof with a signed client address and preserves cookies', async t => {
  const previous = process.env.EDUCRAFT_PROXY_SECRET
  t.after(() => {
    if (previous === undefined) delete process.env.EDUCRAFT_PROXY_SECRET
    else process.env.EDUCRAFT_PROXY_SECRET = previous
  })
  const secret = 'test'.repeat(10)
  process.env.EDUCRAFT_PROXY_SECRET = secret
  const request = new Request('https://example.test/api/health', {
    headers: { 'x-real-ip': '2001:db8::1', 'x-educraft-client': 'untrusted', cookie: 'example=test' },
  })
  const result = await middleware(request)
  const name = 'x-middleware-request-x-educraft-client'
  const [timestamp, ip, signature] = result.headers.get(name).split('.')
  assert.equal(ip, '2001:db8::1')
  assert.equal(signature, createHmac('sha256', secret).update(timestamp + '.' + ip).digest('hex'))
  assert.equal(result.headers.get('x-middleware-request-cookie'), 'example=test')
  assert.equal(result.headers.has('x-educraft-client'), false)
  delete process.env.EDUCRAFT_PROXY_SECRET
  assert.equal((await middleware(request)).headers.has(name), false)
})
