import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { BODY, CLAUDE, setup } from './testing/documents.ts'

const signIn = (agent: string, mark: string) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null })

test('a page asks about a document only with an agent it knows', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const old = { ...browser, headers: { ...browser.headers, 'x-legan-agents': 'claude' } }
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const token = await s.pair(browser.accountId)
  const polled = await s.app.request('/api/runner/poll', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agents: [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }], running: [], accounts: [signIn('claude', 'c'), signIn('codex', 'e')] }),
  })
  assert.equal(polled.status, 200)
  assert.equal((await s.ask(old, 'doc-1')).run.agent, 'claude')
  const pick = { source: `codex/mark/${'e'.repeat(64)}`, model: null, machine: null }
  const refused = await s.call(old, 'POST', '/api/documents/doc-1/ask', { requestId: 'other', sessionId: 'ses-other', message: 'Hi', pick })
  assert.equal(refused.status, 409)
  assert.equal(((await refused.json()) as { error: { code: string } }).error.code, 'page_outdated')
  assert.equal((await s.ask(browser, 'doc-1', { agent: undefined, pick })).run.agent, 'codex')
})
