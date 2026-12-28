import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asGrok, beatWithGrok, GROK, grokAccount, grokBench, saysPlainly, WITH_GROK } from './testing/grok.ts'
import { account, AGENTS, MARK } from './testing/router.ts'

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: work for Grok Build waits while the computer’s Legan doesn’t report it, says so, and holds up no other work`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    const run = await s.start()
    await asGrok(s.platform.db, run.id)
    const other = await s.start()
    assert.deepEqual((await s.claim(desk)).map(({ id, agent }) => [id, agent]), [[other.id, 'claude']])
    await s.settled()
    const { state, agent, queuedReason } = await s.run(run.id)
    assert.deepEqual([state, agent], ['queued', GROK])
    saysPlainly(queuedReason)
    assert.match(queuedReason, /Grok Build/)
  })

  test(`${name}: a computer that reports Grok Build gets its work, as work for Grok Build`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    const run = await s.start()
    await asGrok(s.platform.db, run.id)
    assert.deepEqual((await beatWithGrok(s, desk)).map(({ id, agent }) => [id, agent]), [[run.id, GROK]])
  })

  test(`${name}: work handed out for Grok Build is not handed out again once an earlier Legan runs on that computer`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    const run = await s.start()
    assert.deepEqual((await s.claim(desk)).map(({ id }) => id), [run.id])
    await asGrok(s.platform.db, run.id)
    s.platform.clock.advance(20_000)
    const given = (await s.poll(desk, [account('claude', MARK)], [], AGENTS)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
    assert.deepEqual(given, [])
    assert.deepEqual([(await s.run(run.id)).state, (await s.run(run.id)).agent], ['queued', GROK])
  })
}

test('work for Grok Build waits when its program is signed out or missing on every computer, and Claude Code there doesn’t get it', async () => {
  for (const problem of ['signed_out', 'outdated']) {
    const s = await grokBench()
    const desk = await s.computer('Desk')
    const run = await s.start()
    await asGrok(s.platform.db, run.id)
    const agents = WITH_GROK.map(agent => (agent.id === GROK ? { ...agent, problem } : agent))
    const accounts = [account('claude', MARK), ...(problem === 'signed_out' ? [] : [grokAccount()])]
    assert.deepEqual((await s.poll(desk, accounts, [], agents)).filter(command => command.type === 'run'), [], problem)
    await s.settled()
    const { state, agent, queuedReason } = await s.run(run.id)
    assert.deepEqual([state, agent], ['queued', GROK], problem)
    saysPlainly(queuedReason)
    assert.match(queuedReason, /Grok Build/, problem)
  }
})
