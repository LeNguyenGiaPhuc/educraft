import { randomUUID } from 'node:crypto'

export function requestId(request, response, next) {
  const incomingId = request.get('x-request-id')
  request.id = incomingId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incomingId)
    ? incomingId : randomUUID()
  response.set('x-request-id', request.id)
  next()
}
