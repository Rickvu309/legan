import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { bench, type Bench } from './testing/bench.ts'
import { beside, settle } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const NEWS = /was deleted by the person, so there will be no result\. Don’t start the same work again unless the person asks for it\./
const removes = async (s: Bench, session: string) => {
  await s.write('agentSessions', session, null)
  await calm(s)
}
const count = (prompts: readonly { prompt: string }[]) => prompts.filter(({ prompt }) => NEWS.test(prompt)).length
const kept = async (s: Bench) => (await s.platform.db.query<{ title: string | null }>('select title from subagents_deleted')).rows.map(({ title }) => title)
const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }

for (const state of ['waits for its computer', 'works', 'asks', 'is done, and the main agent still works'] as const) test(`the main agent hears once that the person deleted a sub-agent that ${state}`, async () => {
  const s = await bench()
  const f = await family(s, state === 'waits for its computer' ? 0 : 1)
  const sub = f.subs[0] ?? await s.started(f.main.id, { title: 'Part 1' })
  if (state === 'asks') await s.report(f.specs[0]!, [{ type: 'question', text: 'Which one?' }])
  if (state === 'is done, and the main agent still works') await s.done(f.specs[0]!, { text: 'SECRET RESULT' })
  await removes(s, sub.session)
  assert.equal((await f.wakes()).length, 0)
  await s.done(f.main)
  await calm(s)
  const [wake, ...more] = await f.wakes()
  assert.equal(more.length, 0)
  assert.match(wake!.message, /^The person deleted a sub-agent of yours\./)
  assert.match(wake!.prompt, /A1 “Part 1” was deleted by the person/)
  assert.match(wake!.prompt, NEWS)
  assert.doesNotMatch(wake!.prompt, /SECRET RESULT|was stopped/)
  await s.done(await s.works(wake!.id))
  await calm(s)
  await f.write()
  assert.equal(count(await f.turns()), 1)
})

test('a main agent that already ended its turn is woken by the deletion, and a deletion handled twice is told once', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  await calm(s)
  await removes(s, f.subs[0]!.session)
  assert.equal(count(await f.wakes()), 1)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.removed.subagents', 'req_again', { accountId: s.me, sessionId: f.subs[0]!.session }))
  await s.done(await s.works((await f.wakes())[0]!.id))
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
})

test('a deletion waits for the others like any other end, and comes together with their results', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await removes(s, f.subs[0]!.session)
  assert.equal((await f.wakes()).length, 0)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await calm(s)
  const wakes = await f.wakes()
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, NEWS)
  assert.match(wakes[0]!.prompt, /Two\./)
})

test('a deletion is told again when the turn that brought it was not read, also by another server', async t => {
  const s = await bench()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const f = await family(s, 1)
  await s.done(f.main)
  await s.write('agentSessions', f.subs[0]!.session, null)
  await settle(s, other)
  const [wake] = await f.wakes()
  await s.report(await s.works(wake!.id), [{ type: 'failed', error: 'Broke.' }])
  await settle(s, other)
  await f.write()
  const last = (await f.turns()).at(-1)!
  assert.match(last.prompt, NEWS)
  await s.done(await s.works(last.id))
  await settle(s, other)
  await f.write('And then?')
  assert.doesNotMatch((await f.turns()).at(-1)!.prompt, NEWS)
})

test('a read turn that the person runs again says once more that the sub-agent was deleted', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  await removes(s, f.subs[0]!.session)
  const [wake] = await f.wakes()
  await s.done(await s.works(wake!.id))
  await calm(s)
  const again = await s.runs.rerun(s.me, wake!.id as RunId, { startedBy: s.me })
  const last = (await f.turns()).at(-1)!
  assert.equal(last.id, again.id)
  assert.match(last.prompt, NEWS)
  await s.done(await s.works(last.id))
  await calm(s)
  await f.write()
  assert.doesNotMatch((await f.turns()).at(-1)!.prompt, NEWS)
})

test('a sub-agent whose result was read is deleted without a word', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'One.' })
  await calm(s)
  await s.done(await s.works((await f.wakes())[0]!.id))
  await calm(s)
  await removes(s, f.subs[0]!.session)
  assert.deepEqual([(await f.wakes()).length, await kept(s)], [1, []])
  await f.write()
  assert.equal(count(await f.turns()), 0)
})

test('a deletion after the main chat was stopped wakes nothing and is not told', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.runs.stop(s.me, f.main.id as RunId)
  await s.report(f.main, [{ type: 'stopped' }])
  await s.write('agentSessions', f.subs[0]!.session, null)
  await calm(s)
  await f.write()
  assert.deepEqual([(await f.wakes()).length, count(await f.turns()), await kept(s)], [0, 0, []])
})

test('a turn that had the result is run again after the deletion, tells it once, and a second failure doesn’t lose it', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'SECRET RESULT' })
  await calm(s)
  const fails = async (id: string) => {
    await s.report(await s.works(id), [{ type: 'failed', error: 'Broke.' }])
    await calm(s)
  }
  const [wake] = await f.wakes()
  await s.works(wake!.id)
  await removes(s, f.subs[0]!.session)
  await fails(wake!.id)
  const tells = async () => {
    const { prompt } = (await f.turns()).at(-1)!
    return [NEWS.test(prompt), /SECRET RESULT/.test(prompt)]
  }
  const again = await s.runs.rerun(s.me, wake!.id as RunId, { startedBy: s.me })
  assert.deepEqual(await tells(), [true, false])
  await fails(again.id)
  const next = await f.write()
  assert.deepEqual(await tells(), [true, false])
  await s.done(await s.works(next.id))
  await calm(s)
  await f.write('And then?')
  assert.deepEqual(await tells(), [false, false])
})

test('a sub-agent that was stopped with the main chat is deleted without a word, also when the turn that heard of the stop failed', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.runs.stop(s.me, f.main.id as RunId)
  await s.report(f.main, [{ type: 'stopped' }])
  await calm(s)
  await s.report(f.specs[0]!, [{ type: 'stopped' }])
  const next = await f.write('Something else')
  await s.report(await s.works(next.id), [{ type: 'failed', error: 'Broke.' }])
  await removes(s, f.subs[0]!.session)
  assert.deepEqual(await kept(s), [])
})

test('the page lists no deleted sub-agent', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await removes(s, f.subs[0]!.session)
  assert.deepEqual((await s.subagents.waits(s.me, s.me, f.session))?.subagents.map(({ name }) => name), ['A2'])
})

test('a deleted main chat takes the news of its deleted sub-agents with it', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await removes(s, f.subs[0]!.session)
  assert.equal((await kept(s)).length, 1)
  await removes(s, f.session)
  assert.deepEqual([await kept(s), (await f.wakes()).length], [[], 0])
})

test('a deleted sub-agent with a message that waits is told once, and the message is no news of its own', async () => {
  const { s, sub, says, ends, wakes } = await scene()
  await says('Next')
  await removes(s, sub.session)
  await ends()
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, NEWS)
  assert.doesNotMatch(all[0]!.prompt, /didn’t read/)
})

test('a main agent that waits is woken by the deletion and not by the message that waited', async () => {
  const { s, sub, says, ends, wakes } = await scene()
  await says('Next')
  await ends()
  await removes(s, sub.session)
  const all = await wakes()
  assert.deepEqual([all.length, count(all), all.filter(({ prompt }) => /didn’t read/.test(prompt)).length], [1, 1, 0])
})

test('the messages of a deleted sub-agent are no news, and those of another one keep their own text', async () => {
  const { s, sub, specs, says, ends, wakes } = await scene(3)
  await says('Next')
  await says('And then')
  await says('Other', 'A2')
  await removes(s, sub.session)
  await s.report(specs[1]!, [{ type: 'failed', error: 'Broke.' }])
  await calm(s)
  await s.done(specs[2]!, { text: 'Three.' })
  await ends()
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, NEWS)
  assert.doesNotMatch(all[0]!.prompt, /A1 .*didn’t read/)
  assert.equal(all[0]!.prompt.match(/Send (it|them) again/g)?.join(), 'Send it again')
  assert.match(all[0]!.prompt, /A2 .*didn’t read the message that you sent while it worked, because its turn before that failed\. Send it again/)
})

for (const end of ['fails', 'is stopped by the person', 'is done'] as const) test(`a sub-agent whose result came to a turn that still works is deleted, and that turn ${end}`, async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  for (const spec of f.specs) await s.done(spec, { text: spec === f.specs[0] ? 'SECRET RESULT' : 'Two.' })
  await calm(s)
  const [wake] = await f.wakes()
  assert.match(wake!.prompt, /SECRET RESULT/)
  const works = await s.works(wake!.id)
  await removes(s, f.subs[0]!.session)
  if (end === 'is stopped by the person') await s.runs.stop(s.me, wake!.id as RunId)
  if (end === 'is done') await s.done(works)
  else await s.report(works, [end === 'fails' ? { type: 'failed', error: 'Broke.' } : { type: 'stopped' }])
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await f.write()
  const last = (await f.turns()).at(-1)!
  assert.deepEqual([NEWS.test(last.prompt), /SECRET RESULT/.test(last.prompt), /Two\./.test(last.prompt)], end === 'is done' ? [false, false, false] : [true, false, true])
  await s.done(await s.works(last.id))
  await calm(s)
  await f.write('And then?')
  assert.doesNotMatch((await f.turns()).at(-1)!.prompt, NEWS)
})

test('a title that came from text of someone else is neither kept nor told', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Please read this', project: null, outside: true })
  const f = await family(s, 1, { issueId: 'MAIL' })
  await s.done(f.main)
  await removes(s, f.subs[0]!.session)
  assert.deepEqual(await kept(s), [null])
  const [wake] = await f.wakes()
  assert.match(wake!.prompt, /A1 was deleted by the person/)
  assert.doesNotMatch(wake!.prompt, /Part 1/)
})

for (const when of ['before', 'after'] as const) test(`a title from a document that became private ${when} the deletion is not told`, async () => {
  const s = await bench()
  await s.write('documents', 'B', page)
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { title: 'The PRICE of Mai' })
  const close = async () => {
    await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
    await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  }
  if (when === 'before') await close()
  await removes(s, sub.session)
  assert.deepEqual(await kept(s), [when === 'before' ? null : 'The PRICE of Mai'])
  if (when === 'after') await close()
  await s.done(f.main)
  await calm(s)
  await f.write()
  const prompts = (await f.turns()).slice(1)
  assert.equal(prompts.some(({ prompt }) => /A1 was deleted by the person/.test(prompt)), true)
  for (const { prompt } of prompts) assert.doesNotMatch(prompt, /PRICE/)
})
