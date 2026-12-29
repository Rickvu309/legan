import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { account, AGENTS as REPORTED, bench, MARK } from './testing/router.ts'

const CLAUDE_ONLY = REPORTED.filter(({ id }) => id === 'claude')
const NAMED = [account('claude', MARK), account('codex', null)]
const UNCLEAR = [account('claude', MARK), account('codex', null, { fingerprint: null })]
const UNREAD = [account('claude', MARK)]
const KEY = [account('claude', MARK), account('codex', null, { method: 'api_key', fingerprint: null })]
const KEY_TEXT = 'Legan uses Codex only with a ChatGPT account for now.'
const ENDED = 'Codex on “laptop” no longer says which account it uses, so this work ended. Check the sign-in there, then try again.'
const TEXT = 'Codex on “laptop” doesn’t say which account it uses, so Legan starts no work with it. Check the sign-in there, or send this again with another agent.'

async function world(t: TestContext, router: boolean, accounts: unknown[]) {
  t.mock.property(AGENTS.codex, 'needsFingerprint', true)
  const s = await bench({ router })
  const laptop = await s.computer('laptop', accounts)
  const given = async (reported: unknown[]) => (await s.poll(laptop, reported)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  const running = async () => {
    const [run] = (await s.poll(laptop, NAMED)).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(run)
    assert.equal((await s.report(laptop.token, run.id, run.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
    return async (reported: unknown[]) => {
      await s.poll(laptop, reported, [run.id])
      await s.platform.outbox.drain()
      const { state, reason, error } = await s.run(run.id)
      return [state, reason, error]
    }
  }
  return { ...s, laptop, given, running, startCodex: () => s.start(router ? { pick: { agent: 'codex' } } : { agent: 'codex' }) }
}

for (const router of [true, false]) {
  const said = router ? 'with the router' : 'without the router'

  test(`${said}, work waits with its reason while the sign-in doesn’t say which account it is, and starts once it does`, async t => {
    const s = await world(t, router, UNCLEAR)
    const waiting = await s.startCodex()
    const other = await s.start()
    assert.deepEqual(await s.given(UNCLEAR), [other.id])
    await s.settled()
    const kept = await s.run(waiting.id)
    assert.deepEqual([kept.state, kept.agent, kept.queuedReason], ['queued', 'codex', TEXT])
    assert.ok((await s.given(NAMED)).includes(waiting.id))
  })

  test(`${said}, work that waits with an API key says which account Legan needs`, async t => {
    const s = await world(t, router, KEY)
    const waiting = await s.startCodex()
    assert.deepEqual(await s.given(KEY), [])
    await s.settled()
    const kept = await s.run(waiting.id)
    assert.deepEqual([kept.state, kept.agent, kept.queuedReason], ['queued', 'codex', KEY_TEXT])
  })

  test(`${said}, a run handed out just before waits while the computer can’t read its sign-in`, async t => {
    const s = await world(t, router, NAMED)
    const run = await s.startCodex()
    assert.deepEqual(await s.given(NAMED), [run.id])
    s.platform.clock.advance(60_000)
    assert.deepEqual(await s.given(UNREAD), [])
    await s.settled()
    const kept = await s.run(run.id)
    assert.deepEqual([kept.state, kept.queuedReason], ['queued', TEXT])
    assert.deepEqual(await s.given(NAMED), [run.id])
  })

  test(`${said}, a run handed out just before ends once its sign-in no longer says which account it is`, async t => {
    const s = await world(t, router, NAMED)
    const run = await s.startCodex()
    assert.deepEqual(await s.given(NAMED), [run.id])
    s.platform.clock.advance(60_000)
    assert.deepEqual(await s.given(UNCLEAR), [])
    await s.platform.outbox.drain()
    const { state, reason, error } = await s.run(run.id)
    assert.deepEqual([state, reason, error], ['failed', 'account_unnamed', ENDED])
  })

  test(`${said}, a running chat goes on while the computer can’t read its sign-in, and ends when the sign-in no longer says which account it is`, async t => {
    const s = await world(t, router, NAMED)
    await s.startCodex()
    const after = await s.running()
    assert.deepEqual(await after(UNREAD), ['running', null, null])
    assert.deepEqual(await after(UNCLEAR), ['failed', 'account_unnamed', ENDED])
  })

  test(`${said}, a run handed out just before waits when an earlier Legan no longer reports its agent`, async t => {
    const s = await world(t, router, NAMED)
    const run = await s.startCodex()
    assert.deepEqual(await s.given(NAMED), [run.id])
    s.platform.clock.advance(60_000)
    const given = await s.poll(s.laptop, UNREAD, [], CLAUDE_ONLY)
    assert.deepEqual(given.filter(command => command.type === 'run'), [])
    await s.platform.outbox.drain()
    const kept = await s.run(run.id)
    assert.deepEqual([kept.state, kept.agent], ['queued', 'codex'])
  })
}
