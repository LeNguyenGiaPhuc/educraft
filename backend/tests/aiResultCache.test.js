import assert from 'node:assert/strict'
import test from 'node:test'
import { createAiResultCache } from '../src/modules/ai-evaluations/aiResultCache.js'

test('cache keeps the first AI result for one fingerprint during repeated saves', async () => {
  const rows = new Map()
  const adminClient = { from(table) {
    assert.equal(table, 'ai_result_cache')
    let selected
    return {
      select() { return this },
      eq(_column, fingerprint) { selected = fingerprint; return this },
      async maybeSingle() { return { data: rows.has(selected) ? { result: rows.get(selected) } : null, error: null } },
      async upsert(value, options) {
        assert.equal(options.ignoreDuplicates, true)
        if (!rows.has(value.fingerprint)) rows.set(value.fingerprint, value.result)
        return { error: null }
      },
    }
  } }
  const cache = createAiResultCache({ adminClient })
  assert.equal(await cache.find('hash'), null)
  assert.deepEqual(await cache.save('hash', { score: 80 }), { score: 80 })
  assert.deepEqual(await cache.save('hash', { score: 95 }), { score: 80 })
})
