import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WaitingAnswer } from '../../../../shared/index.ts'
import type { Row, RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { ADDS_TURN, READS_LINE_REQUEST } from '../runs/testing/turns.ts'
import { sourceOf } from './testing/bench.ts'
import { open } from './testing/messagesNow.ts'
import { CHAT, own, type Own, type Said } from './testing/ownLine.ts'

const HOUR = 60 * 60_000
type Spec = Awaited<ReturnType<Own['working']>>

const seen = ({ state, reason, revision }: WaitingAnswer) => ({ state, reason, revision })
const sends = (s: Own, id: string, shown: WaitingAnswer) => s.request<WaitingAnswer>('/api/runs/waiting/' + id + '/send', seen(shown))
const first = async (s: Own) => (await s.line())[0]!
const fails = async (s: Own, spec: Spec) => {
  await s.report(spec, [{ type: 'failed', error: 'Try again.' }])
  await s.drain()
}

async function stop(s: Own, { id }: Spec) {
  await s.runs.stop(s.me, id as RunId)
  await s.report(await s.works(id), [{ type: 'stopped' }])
  await s.drain()
}

async function member(chat = CHAT) {
  const s = await own()
  s.platform.config.invitesOpenFor = new Set([s.me])
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const { accountId, headers } = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(accountId, 'Member')
  const desk = await s.pair('Shared desk', accountId)
  await s.poll(desk)
  const doc = (visibility: string) => s.write('documents', 'doc-team', { title: 'Plan', body: [], owner: s.me, visibility, draft: false, access: [] })
  await doc('Workspace')
  const send = (requestId: string, more = {}) => s.request<Said>('/api/runs', { sessionId: chat, requestId, message: requestId, waits: true, ...more }, s, { ...headers, 'x-legan-workspace': s.me })
  return { s, desk, doc, send, leaves: () => members.leave(accountId) }
}

test('a message written during stopped work waits for Send while a later turn asks or works', async () => {
  const s = await own()
  const work = await s.working()
  await stop(s, work)
  const next = await s.working('Next')
  await s.report(next, [{ type: 'question', text: 'Which one?' }])
  const { waiting } = await s.send('One', { duringRun: work.id })
  assert.deepEqual([waiting?.state, waiting?.reason], ['paused', 'stopped'])
})

test('a message for the work itself stays out of a later turn when its own work was stopped', async () => {
  const s = await open()
  const work = await s.begin()
  await s.runs.stop(s.me, work.id as RunId)
  await s.says(work, { type: 'stopped' })
  await s.drain()
  const next = await s.begin('Next')
  const one = await s.writes('One', { duringRun: work.id })
  assert.deepEqual([one.state, one.reason, await s.gets(next)], ['paused', 'stopped', []])
})

for (const [which, state] of [['later', 'paused'], ['earlier', 'waiting']] as const) test(`a Stop of the ${which} turn leaves a message ${state}`, async () => {
  const s = await own()
  const work = await s.working()
  if (which === 'later') await s.ends()
  else await stop(s, work)
  const next = await s.working('Next')
  if (which === 'later') {
    await s.runs.stop(s.me, next.id as RunId)
    const { waiting } = await s.send('One', { duringRun: work.id })
    assert.equal(waiting?.state, state)
  } else assert.equal((await s.waits('One', { duringRun: next.id })).state, state)
})

test('a message written while the chat moves to another computer goes on with the chat', async () => {
  const s = await own()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.roomy(laptop)
  await s.poll(laptop)
  const work = await s.working()
  assert.equal((await s.request(`/api/runs/${work.id}/move`, { pick: { source: sourceOf('claude'), machine: laptop.machineId } })).status, 200)
  assert.equal((await s.waits('One', { duringRun: work.id })).state, 'waiting')
})

test('a message written during work whose document was closed starts when it arrives', async () => {
  const { s, desk, doc, send } = await member('ses-member')
  const { run } = await send('Go', { documentId: 'doc-team' })
  assert.ok(run)
  await s.poll(desk)
  s.platform.clock.advance(1000)
  await doc('Restricted')
  await s.poll(desk, { running: [run.id] })
  await s.drain()
  assert.equal((await s.run(run.id)).reason, 'source_closed')
  await doc('Workspace')
  const { run: next, waiting } = await send('One', { documentId: 'doc-team', duringRun: run.id })
  assert.deepEqual([!!next, waiting], [true, undefined])
})

test('a repeated request gives no turn to a person who leaves at that moment', async () => {
  const { s, send, leaves } = await member()
  assert.ok((await send('Go')).run)
  assert.ok((await send('Go')).run)
  const { db } = s.platform
  const query = db.query.bind(db)
  db.query = async <R extends Row>(...args: Parameters<typeof query<R>>) => {
    const result = await query<R>(...args)
    if (args[0].includes(READS_LINE_REQUEST)) await leaves()
    return result
  }
  const again = await send('Go').finally(() => { db.query = query })
  assert.deepEqual([again.status, again.run], [404, undefined])
})

test('each action gives a later revision at the same clock time', async () => {
  const s = await own()
  await s.working()
  const { fileId } = await s.file('plan.txt')
  const { id } = await s.waits('One')
  await stop(s, await s.newest())
  const stopped = await first(s)
  const next = await s.working('Next')
  await s.press('send', id)
  await stop(s, next)
  const again = await first(s)
  assert.ok(again.revision! > stopped.revision!)
  assert.equal((await sends(s, id, stopped)).state, 'paused')
  await s.press('remove', id)

  await s.working('Last')
  const two = await s.waits('Two', { files: [{ fileId }] })
  await s.files.remove(s.me, fileId)
  await s.ends()
  const refused = await first(s)
  assert.equal(refused.state, 'refused')
  await stop(s, await s.working('More'))
  assert.ok((await first(s)).revision! > refused.revision!)
  assert.equal(two.id, refused.id)
})

test('a message that goes into the work has a later revision at the same clock time', async () => {
  const s = await open()
  const work = await s.begin()
  const one = await s.waits('One')
  await s.runs.stop(s.me, work.id as RunId)
  await s.says(work, { type: 'stopped' })
  await s.drain()
  await s.begin('Next')
  const paused = (await s.line())[0]!
  assert.equal(paused.id, one.id)
  s.platform.clock.advance(Number(BigInt(paused.revision!) / 1000n) - s.platform.clock.now().getTime())
  const handed = await s.request<WaitingAnswer>('/api/runs/waiting/' + one.id + '/now', seen(paused))
  assert.equal(handed.state, 'handed')
  assert.ok(handed.revision! > paused.revision!)
})

test('Send leaves a message in the work that has it', async () => {
  const s = await open()
  const work = await s.begin()
  const [one] = await s.handed(work, 'One')
  assert.equal((await s.press('send', one!)).state, 'handed')
  assert.deepEqual(await s.rows(), ['One handed'])
})

test('Remove of a message that was read refreshes an earlier list', async () => {
  const s = await open()
  const work = await s.begin()
  const [one] = await s.handed(work, 'One')
  const earlier = await s.line()
  await s.says(work, s.about(one!, 'read'))
  await s.records.mutate(s.me, 'server:runs', [{ mutationId: 'runs:earlier-line', collection: 'agentSessions', id: CHAT, op: 'patch', data: { line: earlier } }])
  assert.equal((await s.line()).length, 1)
  assert.equal((await s.press('remove', one!)).state, 'read')
  assert.deepEqual(await s.line(), [])
})

test('Stop keeps the reason of a message that already waits for Send', async () => {
  const s = await own()
  const work = await s.working()
  await s.waits('One')
  await fails(s, work)
  s.platform.clock.advance(2 * HOUR)
  const next = await s.working('Next')
  assert.equal((await first(s)).reason, 'away')
  await stop(s, next)
  assert.equal((await first(s)).reason, 'away')
})

test('a refusal is said in the chat after Send, and not in the inbox again', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  const work = await s.working()
  const one = await s.waits('One', { files: [{ fileId }] })
  await fails(s, work)
  await s.files.remove(s.me, fileId)
  const before = await s.inbox()
  assert.equal((await s.press('send', one.id)).state, 'refused')
  assert.deepEqual(await s.inbox(), before)
})

test('a message that waited for hours behind long work keeps its place through a new turn within the hour', async () => {
  const s = await own()
  const work = await s.working()
  await s.waits('One')
  s.platform.clock.advance(3 * HOUR)
  await s.poll(s.desk)
  await fails(s, await s.works(work.id))
  assert.equal((await s.request(`/api/runs/${work.id}/rerun`, { requestId: 'again' })).status, 200)
  const { state, reason } = await first(s)
  assert.deepEqual([state, reason], ['waiting', undefined])
})

test('a message waits for Send when the hour ends while it starts', async () => {
  const s = await own()
  const work = await s.working()
  await s.waits('One')
  await s.done(work)
  s.platform.clock.advance(HOUR - 60_000)
  const { db } = s.platform
  const { tx } = db
  let isLate = false
  db.tx = async <R>(...[act, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      if (!isLate && ADDS_TURN.test(sql)) {
        isLate = true
        s.platform.clock.advance(120_000)
      }
      return query(sql, values)
    }) as typeof held.query
    return act(held)
  }, ...more)
  try {
    await s.drain()
  } finally {
    db.tx = tx
  }
  assert.ok(isLate)
  assert.deepEqual([await s.messages(), (await first(s))?.reason], [['Go'], 'away'])
})

test('cleanup leaves a quote whose document is open again at that moment', async () => {
  const s = await own()
  const plan = { title: 'Plan', content: 'Words' }
  await s.write('documents', 'doc-1', plan)
  await s.working()
  const one = await s.waits('One\n\n> **Words**', { quote: [{ run: null, document: 'doc-1' }] })
  await s.write('documents', 'doc-1', null)
  const { db } = s.platform
  const { tx } = db
  let isBack = false
  db.tx = async <R>(...args: Parameters<typeof tx<R>>) => {
    const result = await tx<R>(...args)
    if (result === true && !isBack) {
      isBack = true
      await s.write('documents', 'doc-1', plan)
    }
    return result
  }
  try {
    await s.tidy()
  } finally {
    db.tx = tx
  }
  assert.ok(isBack)
  assert.deepEqual([await s.states(), (await s.read(one.id)).text], [['waiting'], 'One\n\n> **Words**'])
})

test('a source of unknown origin is closed, and one that is not saved yet is not', async () => {
  const s = await own()
  const { unknownOrigin } = s.records
  const isClosed = await s.platform.db.tx(tx => s.records.closedRunSources(tx, { workspace: s.me, person: s.me }, [unknownOrigin, 'issue-fresh']))
  assert.deepEqual([isClosed(unknownOrigin), isClosed('issue-fresh')], [true, false])
})
