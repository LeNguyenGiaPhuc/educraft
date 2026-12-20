export function createAiResultCache({ adminClient }) {
  return {
    async find(fingerprint) {
      const result = await adminClient.from('ai_result_cache').select('result').eq('fingerprint', fingerprint).maybeSingle()
      if (result.error) throw result.error
      return result.data?.result ?? null
    },
    async save(fingerprint, result) {
      const inserted = await adminClient.from('ai_result_cache')
        .upsert({ fingerprint, result }, { onConflict: 'fingerprint', ignoreDuplicates: true })
      if (inserted.error) throw inserted.error
      const canonical = await this.find(fingerprint)
      return canonical ?? result
    },
  }
}
