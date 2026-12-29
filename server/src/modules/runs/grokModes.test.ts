import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { outsideBench } from './testing/grokOutside.ts'

const LATER = '0.2.220'

for (const router of [true, false]) test(`${router ? 'with the rule on' : 'with ROUTER=off'}: Grok Build gets text from someone else only from its own oldest Legan for it, and a person’s own work before that`, async t => {
  const { runsFrom, modesFrom } = AGENTS.grok
  t.after(() => Object.assign(AGENTS.grok, { modesFrom }))
  Object.assign(AGENTS.grok, { modesFrom: LATER })
  assert.notEqual(runsFrom, LATER)
  const s = await outsideBench('grok', router)
  await s.issue('MAIL', { outside: true })
  const at = async (version: string) => (await s.beat(s.desk, [], { version })).map(({ id, agent, mode }) => [id, agent, mode])

  const own = await s.startNamed()
  const [spec] = await s.beat(s.desk, [], { version: runsFrom })
  assert.deepEqual([spec?.id, spec?.agent], [own.id, 'grok'])
  await s.end(spec!)

  const sent = await s.startNamed({ issueId: 'MAIL' })
  assert.deepEqual(await at(runsFrom), [])
  await s.settled()
  assert.deepEqual(await at(runsFrom), [])
  const { state, queuedReason } = await s.run(sent.id)
  assert.equal(state, 'queued')
  assert.match(queuedReason ?? '', /too old/)
  assert.deepEqual(await at(LATER), [[sent.id, 'grok', 'outside']])
})
