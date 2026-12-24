import process from 'node:process'
import { URL } from 'node:url'
import console from 'node:console'
import { createSupabaseGateway } from '../src/config/supabase.js'
import { createAuthService } from '../src/modules/auth/authService.js'
import { createAccountService } from '../src/modules/accounts/accountService.js'
import { createAccountSchema, updateAccountSchema } from '../src/modules/accounts/accountValidators.js'

// Run with node --env-file=<private-env-path>. This script never writes profiles.
if (new URL(process.env.SUPABASE_URL).hostname !== 'jpiafzkmnffxwvobwxwd.supabase.co') {
  throw new Error('Unexpected Supabase project')
}
const gateway = createSupabaseGateway(process.env)
const auth = createAuthService(gateway)
const accounts = createAccountService(gateway)
const results = []
for (const role of ['admin', 'teacher', 'student']) {
  let session
  try {
    const result = await auth.login({ email: role + '@educraft.test', password: role + '123' })
    session = result.session
    const context = { profile: result.profile, supabase: gateway.createUserClient(session.access_token) }
    results.push({ check: role + ' login', pass: result.profile.role === role.toUpperCase() && result.profile.status === 'ACTIVE' })
    if (role === 'admin') {
      for (const status of [undefined, 'ACTIVE', 'PENDING', 'LOCKED']) {
        const rows = await accounts.listAccounts(context, status ? { status } : {})
        results.push({ check: 'list ' + (status ?? 'all'), count: rows.length, pass: rows.every(row => !status || row.status === status) })
      }
      const rows = await accounts.listAccounts(context, { search: 'teacher@educraft.test' })
      results.push({ check: 'search email', pass: rows.some(row => row.email === 'teacher@educraft.test') })
    } else {
      try {
        await accounts.listAccounts(context)
        results.push({ check: role + ' admin access denied', pass: false })
      } catch (error) {
        results.push({ check: role + ' admin access denied', pass: error.status === 403 })
      }
    }
  } catch (error) {
    results.push({ check: role + ' integration', pass: false, code: error.code ?? error.status ?? 'error' })
  } finally {
    if (session) await auth.logout(session.access_token)
  }
}
results.push({ check: 'update username whitespace validation', pass: !updateAccountSchema.body.safeParse({ username: 'bad name' }).success })
results.push({ check: 'create username whitespace validation', pass: !createAccountSchema.body.shape.username.safeParse('bad name').success })
console.log(JSON.stringify({ scope: 'Real Supabase login and read-only account queries; validators local', results }, null, 2))
if (results.some(result => !result.pass)) process.exitCode = 1
