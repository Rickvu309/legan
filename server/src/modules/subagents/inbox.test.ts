import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { markWaiting } from '../runs/testing/turns.ts'
import { bench, turn, type Bench } from './testing/bench.ts'
import { lookerOf } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const LIMIT = { type: 'failed', error: 'Limit', reason: 'plan_limit' }

async function told(s: Bench, session: string) {
  const heard: string[] = []
  let last = ''
  const look = async () => {
    const found = (await s.records.list(s.me, 'inbox')).find(record => record.data?.['session'] === session)?.data
    if (!found || found['read'] || `${String(found['at'])} ${String(found['run'])}` === last) return
    last = `${String(found['at'])} ${String(found['run'])}`
    heard.push(String(found['outcome']))
  }
  return async (act?: () => Promise<unknown>) => {
    s.platform.clock.advance(5)
    await act?.()
    await look()
    for (let pass = 0; pass < 2; pass++) {
      await s.drain()
      await look()
    }
    return [...heard]
  }
}

async function chat(count = 2) {
  const s = await bench()
  const f = await family(s, count)
  return { s, ...f, after: await told(s, f.session), fresh: (spec: { id: string }) => s.works(spec.id) }
}

const last = async (wakes: () => Promise<{ id: RunId }[]>) => (await wakes()).at(-1)!

test('a chat with sub-agents reports that it finished once, after the turn that comes when they are done', async () => {
  const { s, main, specs, wakes, after, fresh } = await chat()
  assert.deepEqual(await after(() => s.done(main)), [])
  assert.deepEqual(await after(() => s.done(specs[0]!)), [])
  assert.deepEqual(await after(() => s.done(specs[1]!)), [], 'the wake-up is still to come')
  assert.deepEqual(await after(async () => s.done(await fresh(await last(wakes)))), ['done'])
  assert.deepEqual(await after(), ['done'])
})

test('of three sub-agents only the one that needs an answer is in the Inbox, and the main chat comes once at the end', async () => {
  const s = await bench()
  const { main, session, specs, subs, wakes } = await family(s, 3)
  const shown = async () => (await s.records.list(s.me, 'inbox')).map(record => [record.data?.['session'], record.data?.['outcome']])
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'question', text: 'May I use the web for this?' }])
  await s.done(specs[1]!)
  await s.report(specs[2]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  const asks = [subs[0]!.session, 'waiting_input']
  assert.deepEqual(await shown(), [asks])
  const answered = await s.runs.answer(s.me, specs[0]!.id, { text: 'No', requestId: 'answer-1', startedBy: s.me })
  await s.done(await s.works(answered.id))
  await s.drain()
  const hears = await told(s, session)
  for (let pass = 0; pass < 3; pass++) {
    const next = (await wakes()).find(({ state }) => state === 'queued' || state === 'running')
    await hears(async () => { if (next) await s.done(await s.works(next.id)) })
  }
  assert.deepEqual(await hears(), ['done'])
  assert.deepEqual((await shown()).map(([of]) => of).toSorted(), [session, subs[0]!.session].toSorted(), 'the others never came')
})

test('a chat whose sub-agents ended before its own turn did reports only after the turn that reads them', async () => {
  const { s, main, specs, wakes, after, fresh } = await chat(1)
  await after(() => s.done(specs[0]!))
  assert.deepEqual(await after(async () => s.done(await fresh(main))), [])
  assert.deepEqual(await after(async () => s.done(await fresh(await last(wakes)))), ['done'])
})

test('a chat without sub-agents, and the person’s own talk with a sub-agent, report at once', async () => {
  const s = await bench()
  const plain = await s.main()
  await s.done(plain)
  const heard = await told(s, (await s.run(plain.id)).sessionId)
  assert.deepEqual(await heard(), ['done'])
  const { main, subs, specs } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!)
  await s.drain()
  const own = await s.runs.start(s.me, { sessionId: subs[0]!.session, requestId: 'own-1', message: 'One more thing', startedBy: s.me })
  const ownTalk = await told(s, subs[0]!.session)
  const spec = await s.works(own.id)
  await s.done(spec)
  assert.equal((await s.records.list(s.me, 'inbox')).find(record => record.data?.['session'] === subs[0]!.session)?.data?.['outcome'], 'done')
  assert.deepEqual(await ownTalk(), ['done'])
})

const ATONCE: { name: string; event: object; hears: string }[] = [
  { name: 'fails', event: { type: 'failed', error: 'Broken' }, hears: 'failed' },
  { name: 'is at its limit', event: LIMIT, hears: 'failed' },
  { name: 'asks the person', event: { type: 'question', text: 'Which year?' }, hears: 'waiting_input' },
]
for (const { name, event, hears } of ATONCE) test(`a main turn that ${name} is reported at once, while its sub-agents work`, async () => {
  const { s, main } = await chat()
  await s.report(main, [event])
  const [notice] = (await s.records.list(s.me, 'inbox')).map(record => record.data)
  assert.equal(notice?.['outcome'], hears)
})

type Ends = Awaited<ReturnType<typeof chat>>
const NO_WAKE: { name: string; before: (c: Ends) => Promise<unknown>; hears: string[] }[] = [
  { name: 'the switch of the server is off', before: async ({ s }) => turn(s.platform, 'off'), hears: ['done'] },
  { name: 'the person turned sub-agents off', before: ({ s }) => s.settings(null, { subagents: { on: false } }), hears: ['done'] },
]
for (const { name, before, hears } of NO_WAKE) test(`when the last sub-agent ends and no turn comes, because ${name}, the person hears it once`, async () => {
  const c = await chat()
  const { s, main, specs, after, wakes } = c
  assert.deepEqual(await after(() => s.done(main)), [])
  await before(c)
  assert.deepEqual(await after(() => s.done(specs[0]!)), [])
  assert.deepEqual(await after(() => s.done(specs[1]!)), hears)
  assert.deepEqual(await after(), hears)
  assert.equal((await wakes()).length, 0)
})

test('after a wake-up that failed, the end of the last sub-agent is reported too, once', async () => {
  const { s, main, specs, after, wakes, fresh } = await chat()
  await after(() => s.done(main))
  await after(() => s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }]))
  assert.deepEqual(await after(async () => s.report(await fresh(await last(wakes)), [{ type: 'failed', error: 'Broken' }])), ['failed'], 'the failed turn itself')
  assert.deepEqual(await after(async () => s.done(await fresh(specs[1]!))), ['failed', 'failed'])
  assert.deepEqual(await after(), ['failed', 'failed'])
  assert.equal((await wakes()).length, 1)
})

test('a chat that waited and is stopped with all its sub-agents reports that it is over', async () => {
  const { s, main, session, specs, after } = await chat()
  await after(() => s.done(main))
  await after(() => s.subagents.stopAll(s.me, s.me, session))
  await after(() => s.report(specs[0]!, [{ type: 'stopped' }]))
  assert.deepEqual(await after(() => s.report(specs[1]!, [{ type: 'stopped' }])), ['done'])
})

test('a stop by the person of a working main chat is no news to them', async () => {
  const { s, main, specs, after } = await chat(1)
  await after(() => s.runs.stop(s.me, main.id))
  await after(() => s.report(main, [{ type: 'stopped' }]))
  assert.deepEqual(await after(() => s.report(specs[0]!, [{ type: 'stopped' }])), [])
})

test('when the person deletes the only sub-agent that works, the main chat goes on with that news and reports after it, once', async () => {
  const { s, main, subs, after, wakes } = await chat(1)
  assert.deepEqual(await after(() => s.done(main)), [])
  assert.deepEqual(await after(() => s.write('agentSessions', subs[0]!.session, null)), [])
  assert.deepEqual(await after(async () => s.done(await s.works((await wakes())[0]!.id))), ['done'])
  s.platform.clock.advance(600_000)
  assert.deepEqual(await after(), ['done'])
})

test('a deleted main chat reports nothing', async () => {
  const { s, main, session, specs, after } = await chat(1)
  await after(() => s.done(main))
  await after(() => s.write('agentSessions', session, null))
  assert.deepEqual(await after(() => s.report(specs[0]!, [{ type: 'stopped' }])), [])
})

test('a main chat that was deleted a moment ago, before Legan tidied up after it, reports nothing either', async () => {
  const { s, main, session, specs, after } = await chat(1)
  await after(() => s.done(main))
  await s.write('agentSessions', session, null)
  await s.done(specs[0]!)
  await lookerOf(s)(s.me, session)
  assert.deepEqual((await s.records.list(s.me, 'inbox')).filter(record => record.data?.['session'] === session), [])
})

test('a wake-up that Runs refuses leaves nobody in silence, and is reported once', async () => {
  const { s, main, session, specs, after, wakes } = await chat(1)
  await after(() => s.done(main))
  await s.done(specs[0]!)
  const look = lookerOf({ ...s, runs: { ...s.runs, start: () => Promise.reject(new HttpError(422, 'refused', 'Not here.')) } })
  await look(s.me, session)
  await look(s.me, session)
  const { rows } = await s.platform.db.query<{ n: number }>("select count(*)::int as n from subagents_told where main_session = $1 and what = 'reported' and sub_run = $2", [session, main.id])
  assert.deepEqual([rows[0]?.n, (await wakes()).length], [1, 0])
  const [notice] = (await s.records.list(s.me, 'inbox')).filter(record => record.data?.['session'] === session)
  assert.deepEqual([notice?.data?.['outcome'], notice?.rev], ['done', 1])
})

test('at a plan limit the person hears of the limit, and of the end after the turn that follows it', async () => {
  const { s, main, specs, after, wakes, fresh } = await chat(1)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  assert.deepEqual(await after(() => s.report(main, [{ ...LIMIT, limit: { window: 'five_hour', resetsAt } }])), ['failed'])
  assert.deepEqual(await after(() => s.done(specs[0]!)), ['failed'], 'a turn still comes')
  s.platform.clock.advance(3_600_000)
  await after()
  const wake: RunSpec = await fresh(await last(wakes))
  assert.deepEqual(await after(() => s.done(wake)), ['failed', 'done'])
})

test('a sub-agent that can’t start doesn’t keep the chat silent for ever', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  const session = (await s.run(main.id)).sessionId
  turn(s.platform, 'off')
  await markWaiting(s.platform.db, sub.run, 'chosen_offline', 'Desk is offline.')
  const after = await told(s, session)
  assert.deepEqual(await after(() => s.done(main)), [])
  s.platform.clock.advance(105_000)
  assert.deepEqual(await after(), ['done'])
})
