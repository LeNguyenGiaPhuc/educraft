import { randomUUID } from 'node:crypto'

export function createAiJobWorker({
  adminClient, handlers, logger = console,
  concurrency = 1, pollMs = 2000, leaseSeconds = 120, maxAttempts = 3,
  workerId = randomUUID(),
}) {
  let running = false
  let timer = null
  let active = null

  async function call(name, args) {
    const result = await adminClient.rpc(name, args)
    if (result.error) throw result.error
    return result.data
  }

  async function process(job) {
    const heartbeat = setInterval(() => {
      call('heartbeat_ai_job', {
        job_id: job.id, worker_id: workerId, lease_seconds: leaseSeconds,
      }).catch(error => logger.error({ event: 'ai_job_heartbeat_failed', jobId: job.id, code: error?.code }))
    }, Math.max(1000, Math.floor(leaseSeconds * 500)))
    heartbeat.unref?.()
    try {
      const handler = handlers[job.kind]
      if (!handler) throw Object.assign(new Error('Unknown AI job'), { code: 'AI_JOB_KIND_UNKNOWN' })
      await handler(job)
      await call('finish_ai_job', { job_id: job.id, worker_id: workerId })
    } catch (error) {
      logger.error({ event: 'ai_job_failed', kind: job.kind, jobId: job.id, code: error?.code ?? 'AI_JOB_FAILED' })
      const delayMs = Math.min(60000, 2000 * 2 ** Math.max(0, job.attempts - 1))
      await call('fail_ai_job', {
        job_id: job.id, worker_id: workerId,
        error_code: String(error?.code ?? 'AI_JOB_FAILED').slice(0, 100),
        retry_at: job.attempts < maxAttempts ? new Date(Date.now() + delayMs).toISOString() : null,
      })
    } finally {
      clearInterval(heartbeat)
    }
  }

  async function runOnce() {
    const jobs = await call('claim_ai_jobs', {
      worker_id: workerId, batch_size: concurrency, lease_seconds: leaseSeconds,
    })
    await Promise.all((jobs ?? []).map(process))
    return (jobs ?? []).length
  }

  async function poll() {
    if (!running) return
    try { active = runOnce(); await active }
    catch (error) { logger.error({ event: 'ai_job_poll_failed', code: error?.code ?? 'AI_JOB_POLL_FAILED' }) }
    finally {
      active = null
      if (running) {
        timer = setTimeout(poll, pollMs)
        timer.unref?.()
      }
    }
  }

  return {
    runOnce,
    start() { if (!running) { running = true; poll() } },
    async stop() { running = false; clearTimeout(timer); await active },
  }
}
