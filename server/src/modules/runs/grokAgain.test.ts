import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GROK, GROK_BUILD, grokAccount, grokBench } from './testing/grok.ts'

test('router on: work that waited while only Grok Build was ready goes to it when a person makes it the default and sends the work again', async () => {
  const s = await grokBench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  const beat = async () => (await s.poll(desk, [grokAccount()], [], [GROK_BUILD])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  type Sent = Awaited<ReturnType<typeof s.start>>
  const again = async ({ id }: Sent) => s.runs.rerun(s.person.accountId, id, { startedBy: s.person.accountId })
  const stopped = async (run: Sent) => {
    await s.runs.stop(s.person.accountId, run.id)
    assert.equal((await s.run(run.id)).state, 'stopped')
    return run
  }
  await beat()

  const first = await s.start()
  assert.deepEqual(await beat(), [])
  await s.settled()
  assert.equal((await s.run(first.id)).queuedReason, 'Grok Build is ready on “Desk”. Choose it as your default agent, then send this again.')

  const unchanged = await again(await stopped(first))
  assert.equal(unchanged.agent, 'claude', 'sending it again changes nothing while the default is the same')
  assert.deepEqual(await beat(), [])

  await s.set({ agent: GROK })
  const sent = await again(await stopped(unchanged))
  assert.equal(sent.agent, GROK)
  const [spec] = await beat()
  assert.deepEqual([spec?.id, spec?.agent], [sent.id, GROK])
  assert.ok(spec)

  await s.finish(desk, sent.id, spec.leaseToken, { type: 'failed', error: 'It could not finish.' })
  await s.set({ agent: 'claude' })
  const kept = await again(sent)
  assert.equal(kept.agent, GROK, 'work that Grok Build has begun stays with it')
  assert.deepEqual((await beat()).map(({ id, agent }) => [id, agent]), [[kept.id, GROK]])
})
