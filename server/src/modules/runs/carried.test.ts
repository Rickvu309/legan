import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId, type RunId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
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
  const all = Object.values(AGENTS).map(({ can }) => ({ can, before: can.outsideText }))
  t.after(() => { for (const { can, before } of all) can.outsideText = before })
  for (const { can } of all) can.outsideText = true
  await s.issue('MAIL', { outside: true })
  const main = await s.start({ pick: { agent: 'claude' }, ...(outside && { issueId: 'MAIL' }) })
  for (const able of [false, true]) {
    AGENTS[agent].can.outsideText = able
    const input = { sessionId: `part-${able}`, pick: { agent, chosen: true as const }, carries: [main.id] }
    const answer = await s.runs.resolve(s.person.accountId, { kind: 'chat', pick: input.pick, carries: input.carries })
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
