import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { markOutside } from '../runs/testing/turns.ts'
import type { RunSpec } from '../machines/index.ts'
import { bench, type Bench, type Computer } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { beforeQuery } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { calm } from './testing/work.ts'

const NEWS = /was deleted by the person, so there will be no result\./g
const HAD = /SECRET RESULT/
const TELLS = /^\s*insert into subagents_told/

const removes = async (s: Bench, session: string) => {
  await s.write('agentSessions', session, null)
  await calm(s)
}
const told = (prompt: string) => [prompt.match(NEWS)?.length ?? 0, HAD.test(prompt), /Two\./.test(prompt)]
const taken = async (s: Bench, id: string) => (await s.poll(s.desk)).find(spec => spec.id === id) ?? s.works(id)

async function waiting(more: object = {}) {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.specs[0]!, { text: 'SECRET RESULT', ...more })
  await calm(s)
  const [wake] = await f.wakes()
  assert.deepEqual([wake!.state, told(wake!.prompt)], ['queued', [0, true, true]])
  return { s, f, wake: wake!, sub: f.subs[0]!.session }
}

test('a turn that waits has no text of a sub-agent that the person deletes, says so once, and keeps the other result', async () => {
  const { s, f, wake, sub } = await waiting()
  await removes(s, sub)
  const spec = await taken(s, wake.id)
  assert.deepEqual(told(spec.prompt), [1, false, true])
  await s.done(spec)
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [0, false, false])
})

test('the message of the person that took a result along says it too', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.specs[0]!, { text: 'SECRET RESULT' })
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.main)
  await f.write('What did they find?')
  await calm(s)
  const last = (await f.turns()).at(-1)!
  const had = told(last.prompt)
  await removes(s, f.subs[0]!.session)
  const { prompt } = await taken(s, last.id)
  assert.deepEqual([had[1], told(prompt).slice(0, 2)], [true, [1, false]])
  assert.match(prompt, /What did they find\?/)
})

test('both sub-agents of a waiting turn are deleted, one after the other', async () => {
  const { s, f, wake, sub } = await waiting()
  await removes(s, sub)
  await removes(s, f.subs[1]!.session)
  const spec = await taken(s, wake.id)
  assert.deepEqual(told(spec.prompt), [2, false, false])
})

test('a file of the deleted sub-agent goes with its text', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.specs[0]!, { text: 'SECRET RESULT', files: [await makes(s, f.specs[0]!, 'out/note.md', 'note')] })
  await calm(s)
  const [wake] = await f.wakes()
  const { inputs } = await s.run(wake!.id)
  assert.deepEqual(inputs.map(({ path }) => path), ['A1/note.md'])
  await removes(s, f.subs[0]!.session)
  const spec = await taken(s, wake!.id)
  assert.deepEqual([told(spec.prompt), spec.inputs], [[1, false, true], []])
})

for (const when of ['before the deletion', 'after it'] as const) test(`a result with text from someone else, marked ${when}: the waiting turn starts without it`, async () => {
  const { s, f, wake, sub } = await waiting()
  const marks = () => markOutside(s.platform.db, f.subs[0]!.run as RunId, true)
  if (when === 'before the deletion') await marks()
  await removes(s, sub)
  if (when === 'after it') await marks()
  assert.deepEqual(told((await taken(s, wake.id)).prompt), [1, false, true])
})

test('a question of the deleted sub-agent goes from the waiting turn too, and the deletion is told there and nowhere else', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.report(f.specs[0]!, [{ type: 'question', text: 'Is it the SECRET RESULT?' }])
  await calm(s)
  const [wake] = await f.wakes()
  assert.deepEqual([wake!.state, told(wake!.prompt)], ['queued', [0, true, false]])
  await removes(s, f.subs[0]!.session)
  const spec = await taken(s, wake!.id)
  assert.deepEqual(told(spec.prompt), [1, false, false])
  await s.done(spec)
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await calm(s)
  assert.deepEqual(told((await f.wakes()).at(-1)!.prompt), [0, false, true])
})

test('a computer takes the turn while the sub-agent is deleted: the news comes with the next turn', async () => {
  const { s, f, wake, sub } = await waiting()
  let spec: Awaited<ReturnType<Bench['works']>> | undefined
  beforeQuery(s, TELLS, async () => { spec = await s.works(wake.id) })
  await removes(s, sub)
  assert.deepEqual(told(spec!.prompt), [0, true, true])
  await s.done(spec!)
  await calm(s)
  const [, next, ...more] = await f.wakes()
  assert.deepEqual([told(next!.prompt), more.length], [[1, false, false], 0])
  await s.done(await taken(s, next!.id))
  await calm(s)
  assert.equal((await f.wakes()).length, 2)
})

type Taken = Awaited<ReturnType<typeof waiting>> & { spec: RunSpec; two: Computer }

async function takenUp(isTaken = true): Promise<Taken> {
  const s = await bench()
  const two = await s.pair('Two')
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.specs[0]!, { text: 'SECRET RESULT', files: [await makes(s, f.specs[0]!, 'out/note.md', 'note')] })
  await calm(s)
  const wake = (await f.wakes())[0]!
  const spec = isTaken ? await s.works(wake.id) : null!
  if (isTaken) assert.deepEqual([told(spec.prompt), spec.inputs.length], [[0, true, true], 1])
  return { s, f, wake, sub: f.subs[0]!.session, spec, two }
}
const marks = async (s: Bench) => (await s.platform.db.query("select 1 from subagents_told where what = 'had_text'")).rowCount

async function outAgain(s: Bench, id: string, at: Computer): Promise<RunSpec> {
  for (let i = 0; i < 12; i++) {
    const spec = (await s.poll(at)).find(one => one.id === id)
    if (spec) return spec
    s.platform.clock.advance(3000)
    await calm(s)
  }
  throw new Error('The turn never went out again.')
}

const BACK: Record<string, (c: Taken) => Promise<Computer>> = {
  'the same computer asks again': async ({ s }) => s.desk,
  'its computer is removed and another one takes it': async ({ s, two }) => {
    assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok)
    return two
  },
  'its computer is away for an hour and comes back': async ({ s }) => {
    s.platform.clock.advance(60 * 60_000)
    await s.runs.sweep()
    return s.desk
  },
  'its computer has no such conversation any more': async ({ s, spec }) => {
    assert.ok(spec.resumeSessionId)
    assert.equal((await s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'failed', error: 'No conversation', reason: 'conversation_gone' }] })).status, 200)
    return s.desk
  },
}

for (const [what, back] of Object.entries(BACK)) test(`a turn that was taken and never began goes out again because ${what}: it has no text and no file of the deleted sub-agent, and says the deletion once`, async () => {
  const c = await takenUp()
  const { s, f, wake, sub } = c
  await removes(s, sub)
  assert.equal(await marks(s), 1)
  const computer = await back(c)
  const again = await outAgain(s, wake.id, computer)
  assert.deepEqual([told(again.prompt), again.inputs], [[1, false, true], []])
  assert.equal(await marks(s), 0)
  await s.call(`/api/runner/runs/${again.id}/events`, computer.token, { leaseToken: again.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-again' }, { seq: 2, type: 'done', text: 'Done.' }] })
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [0, false, false])
})

test('a turn that had the text and was read: the deletion is never told, and no mark is left', async () => {
  const { s, f, sub, spec } = await takenUp()
  await removes(s, sub)
  assert.equal(await marks(s), 1)
  await s.done(spec)
  await calm(s)
  assert.deepEqual([await marks(s), (await f.wakes()).length], [0, 1])
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [0, false, false])
})

for (const end of ['fails', 'is stopped'] as const) test(`a turn that had the text and ${end} leaves no mark, and the next turn says the deletion`, async () => {
  const { s, f, sub, spec, wake } = await takenUp()
  await removes(s, sub)
  if (end === 'is stopped') await s.runs.stop(s.me, wake.id)
  await s.report(spec, [end === 'fails' ? { type: 'failed', error: 'Broke.' } : { type: 'stopped' }])
  await calm(s)
  assert.equal(await marks(s), 0)
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [1, false, true])
})

test('a sub-agent works on with an answer of the person and is deleted while its question is in a taken turn: that turn goes out without the question, and the deletion is said once', async () => {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  await s.report(f.specs[0]!, [{ type: 'question', text: 'Is it the SECRET RESULT?' }])
  await calm(s)
  const wake = (await f.wakes())[0]!
  assert.deepEqual(told((await s.works(wake.id)).prompt), [0, true, false])
  const answered = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'answer', message: 'Yes', startedBy: s.me })
  await calm(s)
  assert.equal((await s.run(answered.id)).state, 'queued')
  await removes(s, f.subs[0]!.session)
  const again = await outAgain(s, wake.id, s.desk)
  assert.deepEqual(told(again.prompt), [1, false, false])
  await s.done(again)
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [0, false, false])
})

const sends = async (s: Bench, spec: RunSpec, at: Computer, ...events: object[]) => {
  const res = await s.call(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events: events.map((event, i) => ({ seq: i + 1, ...event })) })
  assert.equal(res.status, 200)
  await calm(s)
}
const FAILS = { type: 'failed', error: 'Broke.' }

const stopsIt = async ({ s, spec }: Taken) => {
  await sends(s, spec, s.desk, { type: 'started', sessionId: 'agent-wake' }, { type: 'step', id: 's1', tool: 'read', label: 'Read A1/note.md' })
  await s.runs.stop(s.me, spec.id as RunId)
  const res = await s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 3, type: 'stopped' }] })
  assert.equal(res.status, 200)
  await calm(s)
  assert.equal((await s.run(spec.id)).state, 'stopped')
}

const BEFORE: Record<string, (c: Taken) => Promise<Computer>> = {
  'began and was stopped': async c => {
    await stopsIt(c)
    return c.s.desk
  },
  'began and was stopped, and another computer goes on': async c => {
    await stopsIt(c)
    assert.ok((await c.s.app.request(`/api/machines/${c.s.desk.machineId}`, { method: 'DELETE', headers: c.s.person.headers })).ok)
    return c.two
  },
  'waited': async c => c.s.desk,
  'waited and was stopped': async ({ s, wake }) => {
    await s.runs.stop(s.me, wake.id)
    return s.desk
  },
  'was taken and came back to the line': BACK['its computer is away for an hour and comes back']!,
  'failed before it began': async ({ s, spec }) => {
    await sends(s, spec, s.desk, FAILS)
    return s.desk
  },
  'began and failed, and another computer goes on': async ({ s, spec, two }) => {
    await sends(s, spec, s.desk, { type: 'started', sessionId: 'agent-wake' }, FAILS)
    assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok)
    return two
  },
}

for (const [what, before] of Object.entries(BEFORE)) for (const isDeleted of [true, false]) test(`the turn with a file of a sub-agent ${what}, and the person writes: the file ${isDeleted ? 'of the deleted sub-agent stays away and is not named' : 'comes along once'}`, async () => {
  const c = await takenUp(!what.startsWith('waited'))
  const { s, f, sub } = c
  if (isDeleted) await removes(s, sub)
  const computer = await before(c)
  const spec = await outAgain(s, (await f.write('New')).id, computer)
  assert.deepEqual([told(spec.prompt), /note\.md/.test(spec.prompt), spec.inputs.map(({ path }) => path)], isDeleted ? [[1, false, true], false, []] : [[0, true, true], true, ['A1/note.md']])
  await sends(s, spec, computer, { type: 'started', sessionId: 'agent-new' }, { type: 'done', text: 'Done.' })
  assert.equal(await marks(s), 0)
})

test('a file that the main agent had in a turn that it read goes along to another computer', async () => {
  const { s, f, spec, two } = await takenUp()
  await s.done(spec)
  await calm(s)
  assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok)
  const next = await outAgain(s, (await f.write('New')).id, two)
  assert.deepEqual(next.inputs.map(({ path }) => path), ['A1/note.md'])
})

test('a lost turn that the person goes on from leaves no mark', async () => {
  const { s, f, spec, sub } = await takenUp()
  await sends(s, spec, s.desk, { type: 'started', sessionId: 'agent-wake' })
  await removes(s, sub)
  assert.equal(await marks(s), 1)
  s.platform.clock.advance(60 * 60_000)
  await s.runs.sweep()
  await calm(s)
  assert.equal((await s.run(spec.id)).state, 'lost')
  await s.done(await outAgain(s, (await f.write('New')).id, s.desk))
  await calm(s)
  assert.equal(await marks(s), 0)
})

for (const [what, { isBack, late }] of Object.entries({
  'another computer goes on': { isBack: false },
  'another computer goes on, and the lost one says later that it was done': { isBack: false, late: { type: 'done', text: 'Late.' } },
  'another computer goes on, and the lost one says later that it failed': { isBack: false, late: FAILS },
  'the lost computer comes back and goes on': { isBack: true },
} as Record<string, { isBack: boolean; late?: object }>)) test(`the computer of a turn with a file of a sub-agent is lost, the person writes, and ${what}: the file is there, and the result comes again once`, async () => {
  const { s, f, spec, two } = await takenUp()
  await sends(s, spec, s.desk, { type: 'started', sessionId: 'agent-wake' })
  s.platform.clock.advance(60 * 60_000)
  await s.runs.sweep()
  await calm(s)
  assert.equal((await s.run(spec.id)).state, 'lost')
  const computer = isBack ? s.desk : two
  const writes = async (message: string, before?: (next: RunSpec) => Promise<unknown>) => {
    const next = await outAgain(s, (await f.write(message)).id, computer)
    await before?.(next)
    await sends(s, next, computer, { type: 'started', sessionId: `agent-${next.id.replace('_', '-')}` }, { type: 'done', text: 'Done.' })
    return [HAD.test(next.prompt), next.inputs.map(({ path }) => path)]
  }
  assert.deepEqual(await writes('New', async next => {
    assert.equal(next.folder, spec.folder)
    if (late) await sends(s, spec, s.desk, late)
  }), [false, isBack ? [] : ['A1/note.md']])
  assert.deepEqual([await writes('More'), await writes('And more')], [[true, ['A1/note.md']], [false, []]])
})
