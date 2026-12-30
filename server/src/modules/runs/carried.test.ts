import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId, type RunId } from '../../platform/index.ts'
import { carriedBy } from './carried.ts'
import type { StartInput } from './index.ts'
import { CHAT_NOTE } from './reach.ts'
import { outsideBench } from './testing/grokOutside.ts'
import { setStarter } from './testing/kept.ts'
import { newAccount } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof outsideBench>>

const OWN = ['work', true]
const HELD = ['outside', false]

const working = async (s: Bench, more: Partial<StartInput> = {}) => {
  const run = await s.start({ pick: { agent: 'claude' }, ...more })
  const [spec] = await s.beat()
  assert.equal(spec?.id, run.id)
  return spec!
}
const reach = async (s: Bench, id: RunId) => {
  const { mode, web } = await s.run(id)
  return [mode, web]
}
const chat = async (s: Bench, id: string) => (await s.records.get(s.person.accountId, 'agentSessions', id))?.data ?? null

const MAINS: { name: string; main: (s: Bench) => Promise<{ id: RunId }>; has: unknown[]; gives: unknown[] }[] = [
  { name: 'own work', main: s => working(s), has: OWN, gives: OWN },
  { name: 'text from outside', main: async s => { await s.issue('MAIL', { outside: true }); return working(s, { issueId: 'MAIL' }) }, has: HELD, gives: HELD },
  { name: 'text from outside, and the person’s yes to the web', main: async s => {
    await s.issue('MAIL', { outside: true })
    await s.records.allowWeb(s.person.accountId, 'MAIL', { requestId: 'yes', allowed: true })
    return working(s, { issueId: 'MAIL' })
  }, has: ['outside', true], gives: HELD },
  { name: 'a Factory chat', main: s => working(s, { factory: { record: null } }), has: ['work', false], gives: HELD },
]

for (const { name, main, has, gives } of MAINS) test(`work that carries words of ${name} gets no more than that, now and in every later turn`, async () => {
  const s = await outsideBench('claude')
  const { id } = await main(s)
  assert.deepEqual(await reach(s, id), has)
  const part = await s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [id] })
  assert.deepEqual(await reach(s, part.id), gives)
  assert.deepEqual([...await s.runs.chats.holdOutside(s.platform.db, s.person.accountId, ['part', 'nothing'])], gives === OWN ? ['nothing'] : ['part', 'nothing'])
  await s.runs.stop(s.person.accountId, part.id)
  assert.deepEqual(await reach(s, (await s.start({ sessionId: 'part', pick: { agent: 'claude' } })).id), gives)
})

test('work that may not use the web gives none to what carries it', async () => {
  const s = await outsideBench('claude')
  const main = await s.start({ sessionId: 'main', pick: { agent: 'claude' } })
  await s.platform.db.query('update runs_runs set web = false where id = $1', [main.id])
  assert.deepEqual([...await s.runs.chats.holdOutside(s.platform.db, s.person.accountId, ['main'])], ['main'])
  assert.deepEqual(await reach(s, (await s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [main.id] })).id), HELD)
})

test('one run from outside among several is enough, and a clean chat that carries it later is held from then on', async () => {
  const s = await outsideBench('claude')
  await s.issue('MAIL', { outside: true })
  const [own, mail] = [await s.start({ pick: { agent: 'claude' } }), await s.start({ pick: { agent: 'claude' }, issueId: 'MAIL' })]
  const clean = await s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [own.id] })
  assert.deepEqual(await reach(s, clean.id), OWN)
  await s.runs.stop(s.person.accountId, clean.id)
  assert.deepEqual(await reach(s, (await s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [own.id, mail.id] })).id), HELD)
})

for (const agent of Object.keys(AGENTS) as AgentId[]) for (const outside of [false, true]) test(`${agent} ${outside ? 'gets words from outside only when it can hold them, and a refusal leaves no chat' : 'gets a person’s own words'}`, async t => {
  const s = await outsideBench('claude')
  s.platform.config.outsideTextFor = () => () => true
  const all = Object.values(AGENTS).map(({ can }) => ({ can, before: can.outsideText }))
  t.after(() => { for (const { can, before } of all) can.outsideText = before })
  for (const { can } of all) can.outsideText = true
  await s.issue('MAIL', { outside: true })
  const main = await s.start({ pick: { agent: 'claude' }, ...(outside && { issueId: 'MAIL' }) })
  for (const able of [false, true]) {
    AGENTS[agent].can.outsideText = able
    const input = { sessionId: `part-${able}`, pick: { agent, chosen: true as const }, carries: [main.id] }
    const answer = await s.runs.resolve(s.person.accountId, { kind: 'chat', pick: input.pick, carries: input.carries }, { person: s.person.accountId })
    if (outside && !able) {
      assert.equal(answer.refused?.reason, 'not_held')
      await assert.rejects(s.start(input), { code: 'not_held' })
      assert.equal(await chat(s, input.sessionId), null)
      assert.equal((await s.runs.chats.newest(s.platform.db, s.person.accountId, [input.sessionId])).size, 0)
    } else {
      assert.equal(answer.refused, null)
      assert.deepEqual(await reach(s, (await s.start(input)).id), outside ? HELD : OWN)
    }
  }
})

test('the mark of the web comes along: from a run that used it, and from one that still works and may have', async () => {
  const s = await outsideBench('claude')
  const marked = async (sessionId: string, carries: RunId[]) => {
    const { id } = await s.start({ sessionId, pick: { agent: 'claude' }, carries })
    return (await s.platform.db.query<{ used_web: boolean | null }>('select used_web from runs_runs where id = $1', [id])).rows[0]?.used_web
  }
  const main = await working(s)
  assert.equal(await marked('during', [main.id]), true)
  await s.finish(s.desk, main.id, main.leaseToken, { type: 'done', text: 'Done.', usedWeb: false })
  assert.equal(await marked('after', [main.id]), null)
})

test('it carries only runs of the same person', async () => {
  const s = await outsideBench('claude')
  const theirs = await s.start({ pick: { agent: 'claude' } })
  await setStarter(s.platform.db, s.person.accountId, newAccount(), { id: theirs.id })
  for (const id of [newId('run') as RunId, theirs.id]) {
    await assert.rejects(s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [id] }), { code: 'not_found' })
    assert.equal(await chat(s, 'part'), null)
  }
})

test('the server names the chat a new chat belongs to', async () => {
  const s = await outsideBench('claude')
  await s.start({ sessionId: 'main', pick: { agent: 'claude' } })
  await s.start({ sessionId: 'part', parent: 'main', pick: { agent: 'claude' } })
  assert.deepEqual([(await chat(s, 'part'))?.['parent'], (await chat(s, 'main'))?.['parent']], ['main', undefined])
})

test('what is written with a run exists together with it, or neither does', async () => {
  const s = await outsideBench('claude')
  await s.platform.db.query('create table beside (run text primary key)')
  const kept = async () => (await s.platform.db.query<{ run: string }>('select run from beside')).rows.map(({ run }) => run)
  const start = (sessionId: string, fails = false) => s.runs.start(s.person.accountId, { sessionId, requestId: `req:${sessionId}`, message: 'Go', startedBy: s.person.accountId, pick: { agent: 'claude' } }, {
    also: async (tx, run) => {
      await tx.query('insert into beside values ($1)', [run.id])
      if (fails) throw new Error('No room')
    },
  })
  await assert.rejects(start('one', true), /No room/)
  assert.deepEqual([await kept(), await chat(s, 'one')], [[], null])
  const run = await start('one')
  assert.deepEqual(await kept(), [run.id])
  assert.equal((await start('one')).id, run.id)
  assert.deepEqual(await kept(), [run.id])
})

const allowed = async (s: Bench, issues: string[]) => {
  for (const id of issues) {
    await s.issue(id, { outside: true })
    await s.records.allowWeb(s.person.accountId, id, { requestId: `yes-${id}`, allowed: true })
  }
}
const noteOf = async (s: Bench, id: RunId) => (await s.platform.db.query<{ note: string | null; prompt: string }>('select note, prompt from runs_runs where id = $1', [id])).rows[0]!

test('words from outside that a start carries end the web for its chat, whatever yes there is for an issue', async () => {
  const s = await outsideBench('claude')
  await allowed(s, ['A', 'B'])
  const about = { pick: { agent: 'claude' as const }, issueId: 'A' }
  const main = await s.start({ ...about, sessionId: 'main' })
  assert.deepEqual(await reach(s, main.id), ['outside', true])
  const other = await s.start({ pick: { agent: 'claude' }, issueId: 'B' })
  for (const id of [main.id, other.id]) await s.runs.stop(s.person.accountId, id)
  const woken = await s.start({ ...about, sessionId: 'main', carries: [other.id] })
  assert.deepEqual(await reach(s, woken.id), HELD)
  const { note, prompt } = await noteOf(s, woken.id)
  assert.equal(note, CHAT_NOTE)
  assert.match(prompt, /You cannot use the web in this work/)
  assert.doesNotMatch(prompt, /you can allow it on/)
  const lab = await s.computer('Lab')
  const moved = await s.runs.rerun(s.person.accountId, woken.id, { startedBy: s.person.accountId, pick: { agent: 'claude', machine: lab.machineId } })
  assert.deepEqual([moved.id, ...await reach(s, moved.id)], [woken.id, ...HELD])
  await s.runs.stop(s.person.accountId, woken.id)
  const again = await s.runs.rerun(s.person.accountId, woken.id, { startedBy: s.person.accountId })
  assert.notEqual(again.id, woken.id)
  assert.deepEqual(await reach(s, again.id), HELD)
  await s.runs.stop(s.person.accountId, again.id)
  const next = await s.start({ ...about, sessionId: 'main' })
  assert.deepEqual(await reach(s, next.id), HELD)
  await s.runs.stop(s.person.accountId, next.id)
  assert.deepEqual(await reach(s, (await s.start(about)).id), ['outside', true], 'a new chat has the web')
})

test('a document with a yes gives no web to a start that carries words from outside, nor to the next message there', async () => {
  const s = await outsideBench('claude')
  await s.issue('MAIL', { outside: true })
  await s.write('documents', 'DOC', { title: 'D', kind: 'report', body: 'x', issue: null, project: null })
  s.records.policy('documents', { owner: 'documents', reads: 'document' })
  await s.records.mutate(s.person.accountId, 'server:documents', [{ mutationId: 'documents:outside', collection: 'documents', id: 'DOC', op: 'patch', data: { outside: true, web: { by: s.person.accountId, at: '2026-01-01' } } }])
  const about = { pick: { agent: 'claude' as const }, documentId: 'DOC' }
  const alone = await s.start(about)
  assert.deepEqual(await reach(s, alone.id), ['outside', true])
  const mail = await s.start({ pick: { agent: 'claude' }, issueId: 'MAIL' })
  const part = await s.start({ ...about, sessionId: 'part', carries: [mail.id] })
  assert.deepEqual(await reach(s, part.id), HELD)
  await s.runs.stop(s.person.accountId, part.id)
  assert.deepEqual(await reach(s, (await s.start({ ...about, sessionId: 'part' })).id), HELD)
})

test('a start that carries no run is a usual start', async () => {
  const s = await outsideBench('claude')
  await s.issue('MAIL', { outside: true })
  const run = await s.start({ pick: { agent: 'codex' }, issueId: 'MAIL', carries: [] })
  assert.equal((await s.run(run.id)).state, 'failed', 'it is written, with why it ended')
})

test('an old run that says nothing about its reach counts as from outside', async () => {
  const s = await outsideBench('claude')
  const old = await s.start({ sessionId: 'old', pick: { agent: 'claude' } })
  await s.platform.db.query('update runs_runs set mode = null where id = $1', [old.id])
  assert.deepEqual([...await s.runs.chats.holdOutside(s.platform.db, s.person.accountId, ['old'])], ['old'])
  assert.deepEqual(await reach(s, (await s.start({ pick: { agent: 'claude' }, carries: [old.id] })).id), HELD)
})

const NONE = async () => new Set<RunId>()

test('a run of another workspace and a turn of the bot can’t be carried, and another workspace learns nothing', async () => {
  const s = await outsideBench('claude')
  const run = await s.start({ sessionId: 'own', pick: { agent: 'claude' } })
  const { db } = s.platform
  const me = s.person.accountId
  assert.deepEqual(await carriedBy(db, me, me, [run.id], NONE), { outside: false, usedWeb: true })
  await assert.rejects(carriedBy(db, newAccount(), me, [run.id], NONE), { code: 'not_found' })
  assert.deepEqual([...await s.runs.chats.holdOutside(db, newAccount(), ['own'])], ['own'])
  await db.query("update runs_runs set turn = 'turn', mode = 'chat', web = false, message = '', prompt = '' where id = $1", [run.id])
  await assert.rejects(carriedBy(db, me, me, [run.id], NONE), { code: 'not_found' })
})

test('the mark of the web counts the run itself and the runs before it that began, and none after it', async () => {
  const s = await outsideBench('claude')
  const me = s.person.accountId
  const runs = []
  for (let i = 0; i < 3; i++) {
    const run = await s.start({ sessionId: 'talk', pick: { agent: 'claude' } })
    await s.runs.stop(me, run.id)
    runs.push(run.id)
  }
  const [first, middle, last] = runs as [RunId, RunId, RunId]
  const mark = async (id: RunId, usedWeb: boolean, began: boolean) => s.platform.db.query('update runs_runs set used_web = $2, claimed_by = $3 where id = $1', [id, usedWeb, began ? s.desk.machineId : null])
  const usedWeb = async () => {
    const carried = (await carriedBy(s.platform.db, me, me, [middle], NONE)).usedWeb
    assert.equal(carried, (await s.runs.usedWeb(me, [middle])).get(middle) === true)
    return carried
  }
  await mark(first, false, true)
  await mark(middle, false, true)
  await mark(last, true, true)
  assert.equal(await usedWeb(), false)
  await mark(first, true, false)
  assert.equal(await usedWeb(), false, 'a run that never began')
  await mark(first, true, true)
  assert.equal(await usedWeb(), true)
  await mark(first, false, true)
  await mark(middle, true, false)
  assert.equal(await usedWeb(), true, 'its own mark, also when it was stopped before it began')
})

test('work that is prepared again keeps what it carries, and tries again with the person’s own words as before', async () => {
  const s = await outsideBench('claude')
  await allowed(s, ['A', 'B'])
  await s.write('documents', 'DOC', { title: 'D', body: [{ type: 'p', text: 'Draft' }] })
  const other = await s.start({ pick: { agent: 'claude' }, issueId: 'B' })
  await s.runs.stop(s.person.accountId, other.id)
  const run = await s.start({ pick: { agent: 'claude' }, issueId: 'A', sources: ['DOC'], message: '> **My own list**\n> one', carries: [other.id] })
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'gone', collection: 'documents', id: 'DOC', op: 'delete' }])
  for (let i = 0; i < 3; i++) await s.beat()
  assert.equal((await s.run(run.id)).state, 'running')
  assert.deepEqual(await reach(s, run.id), HELD)
  const { note, prompt } = await noteOf(s, run.id)
  assert.match(prompt, /has since been deleted or closed to Legan/)
  assert.doesNotMatch(prompt, /you can allow it on/)
  assert.match(note ?? '', new RegExp(CHAT_NOTE))
  await s.runs.stop(s.person.accountId, run.id)
  await s.platform.db.query("update runs_runs set state = 'stopped', ended_at = now() where id = $1", [run.id])
  const again = await s.runs.rerun(s.person.accountId, run.id, { startedBy: s.person.accountId })
  assert.equal((await s.platform.db.query<{ quote: unknown }>('select quote from runs_runs where id = $1', [again.id])).rows[0]?.quote, null)
})

test('a chat that carried only a person’s own words keeps the web that the person allows later', async () => {
  const s = await outsideBench('claude')
  await allowed(s, ['A'])
  const own = await s.start({ pick: { agent: 'claude' } })
  const part = await s.start({ sessionId: 'part', pick: { agent: 'claude' }, carries: [own.id] })
  await s.runs.stop(s.person.accountId, part.id)
  assert.deepEqual(await reach(s, (await s.start({ sessionId: 'part', pick: { agent: 'claude' }, issueId: 'A' })).id), ['outside', true])
})
