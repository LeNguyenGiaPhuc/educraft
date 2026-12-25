import { createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'

function verifiedClient(header, secret) {
  if (!secret || secret.length < 32 || !header || header.length > 140) return
  const match = /^(\d{13})\.([0-9A-Fa-f:.]+)\.([a-f0-9]{64})$/.exec(header)
  if (!match) return
  const [, timestamp, ip, signature] = match
  if (!isIP(ip) || Math.abs(Date.now() - Number(timestamp)) > 60000) return
  const expected = createHmac('sha256', secret).update(timestamp + '.' + ip).digest()
  if (timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return ip
}

export function installRateLimits(app, proxySecret) {
  const options = {
    windowMs: 60_000,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' } },
    keyGenerator(request, response) {
      const ip = verifiedClient(request.get('x-educraft-client'), proxySecret)
      if (request.path === '/health' && request.baseUrl === '/api') {
        response.set('X-Educraft-Client-Source', ip ? 'verified-edge' : 'direct')
      }
      return ipKeyGenerator(ip ?? request.ip)
    },
  }
  app.use('/api', rateLimit({ ...options, identifier: 'api', limit: 300 }))
  app.use('/api/auth', rateLimit({
    ...options,
    identifier: 'auth',
    limit: 30,
    skip: request => (request.method === 'GET' && /^\/me\/?$/i.test(request.path))
      || (request.method === 'POST' && /^\/(refresh|logout)\/?$/i.test(request.path)),
  }))
}
