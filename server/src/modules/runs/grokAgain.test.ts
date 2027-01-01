import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import type { RunView } from './index.ts'
import { CLICKED, GROK, GROK_BUILD, grokAccount, grokBench } from './testing/grok.ts'

async function onlyGrokBuild(router: boolean) {
  const s = await grokBench({ router })
  const desk = await s.pair(s.person.accountId, 'Desk')
  const beat = async () => (await s.poll(desk, [grokAccount()], [], [GROK_BUILD])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const again = async ({ id }: RunView) => s.runs.rerun(s.person.accountId, id, { startedBy: s.person.accountId })
  const stopped = async (run: RunView) => {
    await s.runs.stop(s.person.accountId, run.id)
    assert.equal((await s.run(run.id)).state, 'stopped')
    return run
  }
  const waits = async (id: RunView['id'], sentence: string) => {
    assert.deepEqual(await beat(), [])
    await s.settled()
    assert.equal((await s.run(id)).queuedReason, sentence)
  }
  await beat()
  return { s, desk, beat, again, stopped, waits }
}

test('router on: work that waited while only Grok Build was ready goes to it when a person makes it the default and sends the work again', async () => {
  const { s, desk, beat, again, stopped, waits } = await onlyGrokBuild(true)
  const first = await s.start()
  await waits(first.id, 'Grok Build is ready on “Desk”. Choose it as your default agent, then stop this work and run it again.')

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

test('ROUTER=off: work sent again keeps its agent, and a new message goes to Grok Build once a person makes it the default', async () => {
  const { s, beat, again, stopped, waits } = await onlyGrokBuild(false)
  const talk = { sessionId: 'talk' }
  const first = await s.start(talk)
  await waits(first.id, 'Grok Build is ready on “Desk”. Choose it as your default agent, then stop this work and send a new message.')

  await s.set({ agent: GROK })
  const kept = await again(await stopped(first))
  assert.equal(kept.agent, 'claude')
  assert.deepEqual(await beat(), [])

  await stopped(kept)
  const next = await s.start({ ...talk, message: 'Do it now' })
  assert.equal(next.agent, GROK)
  assert.deepEqual((await beat()).map(({ id, agent }) => [id, agent]), [[next.id, GROK]])
})

test('before anything is sent, a person with only Grok Build hears to choose it for this work, and that choice starts it', async () => {
  const { s, desk } = await onlyGrokBuild(true)
  const ask = async (kind: 'chat' | 'document', pick: object | null) => {
    const res = await s.request('POST', '/api/runs/resolve', { headers: { ...s.person.headers, 'x-legan-agents': 'claude,codex,grok' }, body: { kind, pick } })
    assert.equal(res.status, 200)
    return (await res.json()) as SourceAnswer
  }
  for (const kind of ['chat', 'document'] as const) {
    assert.equal((await ask(kind, null)).waiting?.text, 'Grok Build is ready on “Desk”. Choose it for this work, then send.', kind)
    const { chosen, waiting, refused } = await ask(kind, { agent: GROK, ...CLICKED })
    assert.deepEqual([chosen?.agent, chosen?.machine, waiting, refused], [GROK, desk.machineId, null, null], kind)
  }
})
