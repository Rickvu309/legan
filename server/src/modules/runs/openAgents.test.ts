import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, loadConfig, type AccountId } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import { testSignIn, type TestSignIn } from '../identity/index.ts'
import { beatWithGrok, choosing, grokBench } from './testing/grok.ts'

test('the page is told of Grok Build exactly when work sent to it is taken, with the switch on, off and on a list', async () => {
  const s = await grokBench()
  const early = s.person
  await beatWithGrok(s, await s.computer('Desk'))
  const addWorkspace = async ({ accountId, headers }: TestSignIn) => {
    const response = await s.request('POST', '/api/auth/workspace', { headers, body: { name: `Office ${accountId.slice(-6)}` } })
    assert.ok(response.ok, `the workspace answered ${response.status}`)
  }
  await addWorkspace(early)
  s.platform.clock.advance(60_000)
  const opens = s.platform.clock.now()
  const late = await testSignIn(s.app, s.platform)
  await addWorkspace(late)
  let sent = 0
  const isRefused = (id: AccountId) => s.runs.start(id, { sessionId: `told-${++sent}`, requestId: `told-${sent}`, message: 'Do it', startedBy: id, ...choosing(true) }).then(() => false, (error: unknown) => error instanceof HttpError && error.code === 'agent_not_open')
  const told = async (headers: Record<string, string>) => ((await (await s.app.request('/api/auth/session', { headers: { ...headers, 'x-legan-page-session': 'open' } })).json()) as { openAgents: string[] }).openAgents
  const list = { GROK_BUILD_ACCOUNTS: early.accountId }
  const on = { GROK_BUILD: 'on', GROK_BUILD_OPENS: opens.toISOString() }
  for (const [env, forEarly, forLate] of [
    [{}, false, false],
    [{ GROK_BUILD: 'off', ...list }, false, false],
    [{ GROK_BUILD: 'list', ...list }, true, false],
    [on, false, true],
    [{ ...on, ...list }, true, true],
  ] as const) {
    s.platform.config.openAgents = loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN, ...env }).openAgents
    for (const [who, isOpen] of [[early, forEarly], [late, forLate]] as const) {
      assert.deepEqual(await told(who.headers), ['claude', 'codex', ...(isOpen ? ['grok'] : [])], JSON.stringify(env))
      assert.equal(await isRefused(who.accountId), !isOpen, JSON.stringify(env))
    }
  }
})
