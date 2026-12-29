import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asGrok, beatWithGrok, choosing, CLICKED, GROK, GROK_BUILD, grokBench, outcomeOf, saysPlainly } from './testing/grok.ts'
import { newAccount } from './testing/setup.ts'

const THEIRS = 'Mira’s Studio'
const namesNobody = (sentence: string) => assert.doesNotMatch(sentence, /Mira|Studio|•/)

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: work for Grok Build never goes to somebody else’s computer, and what it waits for names nobody else`, async () => {
    const s = await grokBench({ router })
    const mine = await s.computer('Mine')
    const theirs = await s.computer(THEIRS, undefined, undefined, newAccount())
    const run = await s.start()
    await asGrok(s.platform.db, run.id)
    assert.deepEqual(await beatWithGrok(s, theirs), [])
    assert.deepEqual((await s.poll(mine)).filter(command => command.type === 'run'), [])
    await s.settled()
    const { state, agent, queuedReason } = await s.run(run.id)
    assert.deepEqual([state, agent], ['queued', GROK])
    saysPlainly(queuedReason)
    assert.match(queuedReason, /Grok Build/)
    namesNobody(queuedReason)
  })
}

test('each of two people’s work for Grok Build goes to their own computer and sign-in', async () => {
  const s = await grokBench()
  const colleague = newAccount()
  const [mine, theirs] = [await s.computer('Mine'), await s.computer(THEIRS, undefined, undefined, colleague)]
  for (const on of [mine, theirs]) await beatWithGrok(s, on)
  const [own, other] = [await s.start(choosing(true)), await s.start({ ...choosing(true), startedBy: colleague })]
  for (const [on, run] of [[theirs, other], [mine, own]] as const) {
    assert.deepEqual((await beatWithGrok(s, on)).map(({ id, agent }) => [id, agent]), [[run.id, GROK]])
    assert.equal((await s.run(run.id)).choice?.source, (await s.keyOf(on, GROK)).source)
  }
})

test('a pick of somebody else’s Grok Build account or computer is refused, and the refusal names nobody else', async () => {
  const s = await grokBench()
  const [mine, theirs] = [await s.computer('Mine'), await s.computer(THEIRS, undefined, undefined, newAccount())]
  for (const on of [mine, theirs]) await beatWithGrok(s, on)
  const { source } = await s.keyOf(theirs, GROK)
  for (const pick of [{ source, ...CLICKED }, { source, machine: theirs.machineId, ...CLICKED }, { agent: GROK, machine: theirs.machineId, ...CLICKED }]) {
    await assert.rejects(s.start({ pick }), { status: 403, code: 'not_your_source' })
    const { sentence } = await outcomeOf(s, s.start({ pick }))
    saysPlainly(sentence)
    namesNobody(sentence)
  }
})

test('waiting work names only the person’s own computers', async () => {
  const s = await grokBench()
  const [mine, theirs] = [await s.computer('Mine'), await s.computer(THEIRS, undefined, undefined, newAccount())]
  const checks = () => s.poll(theirs, [], [], [{ ...GROK_BUILD, version: null, problem: 'unchecked' }])
  await checks()
  const run = await s.start(choosing(true))
  assert.deepEqual((await checks()).filter(command => command.type === 'run'), [])
  await s.poll(mine)
  await s.settled()
  const { state, agent, queuedReason } = await s.run(run.id)
  assert.deepEqual([state, agent], ['queued', GROK])
  saysPlainly(queuedReason)
  assert.match(queuedReason, /Grok Build/)
  namesNobody(queuedReason)
})
