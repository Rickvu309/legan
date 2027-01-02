import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { testApp, TEST_SITE_ORIGIN } from './platform/testing/index.ts'
import { AGENTS_HOST } from './testing/standInAgents.ts'

test('closed workspace responses and startup', async t => {
  for (const mode of ['off', 'list'] as const) {
    const timers: number[] = []
    const { app, platform } = await testApp(modules, { mcp: { mode, host: AGENTS_HOST, accounts: new Set() }, every: ms => { timers.push(ms) } })
    t.after(() => platform.close())
    const who = await testSignIn(app, platform)
    assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: who.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
    const checks = []
    for (const route of ['GET /api/grants','POST /api/grants/ask','GET /api/grants/connections','GET /api/health','GET /mcp','GET /.well-known/oauth-authorization-server']) {
      const [method, path] = route.split(' ')
      const res = await app.request(path!, { method, headers: path!.startsWith('/api') ? { ...who.headers, origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' } : { host: AGENTS_HOST }, ...(method === 'POST' && { body: JSON.stringify({ query: '' }) }) })
      const data = await res.json().catch(() => null) as { error?: { code?: string } } | null
      checks.push([res.status, data?.error?.code, res.headers.get('cache-control')])
    }
    t.diagnostic(JSON.stringify({ mode, timers, checks }))
    assert.deepEqual(checks.slice(0,3).map(row => row[0]), [200,mode === "off" ? 403 : 400,403])
    assert.equal(checks[1]?.[1], mode === "off" ? "agents_not_open" : "unknown_app")
    assert.ok(timers.includes(10000))
    assert.equal(checks[3]?.[0], 200)
  }
})
