import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { account, bench, MARK } from './testing/router.ts'

const NAMED = [account('claude', MARK), account('codex', null)]
const UNCLEAR = [account('claude', MARK), account('codex', null, { fingerprint: null })]
const KEY = [account('claude', MARK), account('codex', null, { method: 'api_key', fingerprint: null })]
const KEY_TEXT = 'Legan uses Codex with a ChatGPT account, not with an API key yet.'
const TEXT = 'Codex on “laptop” doesn’t say which account it uses, so Legan starts no work with it. Check the sign-in there, or send this again with another agent.'

async function world(t: TestContext, router: boolean, accounts: unknown[]) {
  t.mock.property(AGENTS.codex, 'needsFingerprint', true)
  const s = await bench({ router })
  const laptop = await s.computer('laptop', accounts)
  const given = async (reported: unknown[]) => (await s.poll(laptop, reported)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  return { ...s, given, startCodex: () => s.start(router ? { pick: { agent: 'codex' } } : { agent: 'codex' }) }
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

  test(`${said}, a run handed out just before isn’t given again once its sign-in no longer says which account it is`, async t => {
    const s = await world(t, router, NAMED)
    const run = await s.startCodex()
    assert.deepEqual(await s.given(NAMED), [run.id])
    s.platform.clock.advance(60_000)
    assert.deepEqual(await s.given(UNCLEAR), [])
    await s.settled()
    const kept = await s.run(run.id)
    assert.deepEqual([kept.state, kept.queuedReason], ['queued', TEXT])
    assert.deepEqual(await s.given(NAMED), [run.id])
  })
}
