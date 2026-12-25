/* global process */
import { ipAddress, next } from '@vercel/functions'

export const config = { matcher: '/api/:path*' }

// Keep the key on the edge. Never forward a client-supplied proof.
export default async function middleware(request) {
  const headers = new Headers(request.headers)
  headers.delete('x-educraft-client')
  const ip = ipAddress(request)
  const secret = process.env.EDUCRAFT_PROXY_SECRET
  if (ip && secret && secret.length >= 32) {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const message = Date.now() + '.' + ip
    const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
    const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
    headers.set('x-educraft-client', message + '.' + hex)
  }
  return next({ request: { headers } })
}
