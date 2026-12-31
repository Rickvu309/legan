import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

async function mixed(agent: AgentId) {
  const s = await bench()
  await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Please read this', project: null, outside: true })
  const f = await family(s, 2, { pick: { agent, chosen: true } })
  await s.done(f.specs[0]!, { text: 'Own words.' })
  await s.done(f.specs[1]!, { text: 'Own words too.' })
  const read = await s.runs.start(s.me, { sessionId: f.subs[1]!.session, requestId: 'mail-1', message: 'Read the mail', startedBy: s.me, issueId: 'MAIL', pick: { agent: 'claude', chosen: true } })
  assert.equal(read.mode, 'outside')
  await s.done(await s.works(read.id), { text: 'Words of the mail.' })
  await s.done(await s.works(f.main.id))
  const own = await f.write('What did they say?')
  const [, asked] = await f.turns()
  assert.deepEqual([asked!.mode, asked!.web], ['work', true])
  assert.match(asked!.prompt, /Own words\.[\s\S]*Own words too\./)
  assert.doesNotMatch(asked!.prompt, /Words of the mail/)
  assert.match(asked!.prompt, /may use the web, so they are not here/)
  await s.done(await s.works(own.id))
  await s.drain()
  await s.drain()
  return { s, ...f }
}

test('a message of the person keeps the web and brings only the person’s own material; the rest comes in a turn without the web', async () => {
  const { s, wakes } = await mixed('claude')
  const [wake, ...others] = await wakes()
  assert.deepEqual([wake?.mode, wake?.web, others.length], ['outside', false, 0])
  const fresh = wake!.prompt.split('About your sub-agents.').at(-1)!
  assert.match(fresh, /Words of the mail\./)
  assert.doesNotMatch(fresh, /Own words/)
  await s.done(await s.works(wake!.id))
  await s.drain()
  assert.equal((await wakes()).length, 1)
})

test('a main chat whose AI can’t read text from outside is told so once, without the text', async () => {
  const { s, wakes } = await mixed('codex')
  const [wake, ...others] = await wakes()
  assert.equal(others.length, 0)
  assert.doesNotMatch(wake!.prompt, /Words of the mail/)
  assert.match(wake!.prompt, /can’t read such text/)
  await s.done(await s.works(wake!.id))
  await s.drain()
  assert.equal((await wakes()).length, 1)
})
