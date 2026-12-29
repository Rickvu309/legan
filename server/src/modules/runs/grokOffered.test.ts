import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asGrok, beatWithGrok, choosing, GROK, GROK_BUILD, grokAccount, grokBench, saysPlainly, WITH_GROK } from './testing/grok.ts'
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

const PROGRAMS = [
  { id: 'claude', other: 'codex', name: 'Claude Code' },
  { id: 'codex', other: 'claude', name: 'Codex' },
] as const
const signInOf = (id: 'claude' | 'codex') => account(id, id === 'claude' ? MARK : null)

for (const router of [true, false]) for (const { id: usual, other, name } of PROGRAMS) {
  const mode = router ? 'router on' : 'ROUTER=off'
  const withoutUsual = WITH_GROK.filter(({ id }) => id !== usual)
  const signedOut = WITH_GROK.map(agent => (agent.id === usual ? { ...agent, problem: 'signed_out' } : agent))

  async function offered(agents: unknown[], accounts: unknown[]) {
    const s = await grokBench({ router })
    const desk = await s.pair(s.person.accountId, 'Desk')
    const running: string[] = []
    const beat = async () => {
      const given = (await s.poll(desk, accounts, running, agents)).flatMap(command => (command.type === 'run' ? [command.run] : []))
      running.push(...given.map(({ id }) => id))
      return given
    }
    await beat()
    await s.set({ agent: usual })
    const staysWithUsual = async (id: Parameters<typeof s.run>[0]) => {
      const given = await beat()
      await s.settled()
      given.push(...await beat())
      assert.deepEqual(given.filter(({ agent }) => agent === GROK), [])
      assert.equal((await s.run(id)).agent, usual)
      for (const run of given) await s.finish(desk, run.id, run.leaseToken)
      running.length = 0
    }
    const goesOnceChosen = async () => {
      const { id } = await s.start(choosing(router))
      const given = (await beat()).find(run => run.id === id)
      assert.equal(given?.agent, GROK, `the same computer gets work for which Grok Build is chosen, but it waits: ${(await s.run(id)).queuedReason}`)
    }
    return { s, desk, running, beat, staysWithUsual, goesOnceChosen }
  }

  for (const [what, agents, accounts] of [
    ['is missing', withoutUsual, [signInOf(other), grokAccount()]],
    ['is signed out', signedOut, [signInOf(other), grokAccount()]],
  ] as const) test(`${mode}: work for ${name} never goes to Grok Build by itself when ${name} ${what}`, async () => {
    const { s, staysWithUsual, goesOnceChosen } = await offered([...agents], [...accounts])
    const { id } = await s.start()
    await staysWithUsual(id)
    assert.equal((await s.run(id)).state, 'queued')
    await goesOnceChosen()
  })

  test(`${mode}: work for ${name} never goes to Grok Build by itself when ${name} is at its limit, also when it is sent again`, async () => {
    const { s, desk, running, beat, staysWithUsual, goesOnceChosen } = await offered(WITH_GROK, [signInOf(usual), signInOf(other), grokAccount()])
    const { id } = await s.start()
    const [spec] = await beat()
    assert.equal(spec?.id, id)
    const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
    await s.finish(desk, id, spec.leaseToken, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt } })
    running.length = 0
    assert.equal((await s.run(id)).reason, 'plan_limit')
    await staysWithUsual((await s.start()).id)
    await staysWithUsual((await s.runs.rerun(s.person.accountId, id, { startedBy: s.person.accountId })).id)
    await goesOnceChosen()
  })

  test(`${mode}: work for ${name} waits when a computer has only Grok Build, and says how to use it`, async () => {
    const { s, staysWithUsual, goesOnceChosen } = await offered([GROK_BUILD], [grokAccount()])
    const { id } = await s.start()
    await staysWithUsual(id)
    const { state, queuedReason } = await s.run(id)
    assert.equal(state, 'queued')
    assert.equal(queuedReason, `Grok Build is ready on “Desk”. Choose it as your default agent, then ${router ? 'stop this work and run it again' : 'stop this work and send a new message'}.`)
    await goesOnceChosen()
  })
}
