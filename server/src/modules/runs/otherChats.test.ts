import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { createSearch } from './search.ts'
import { setup } from './testing/setup.ts'
import { writeInside } from './testing/turns.ts'

async function chatOf(turns: number) {
  const s = await setup()
  const { accountId: me } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(me)
  s.runs.search.openFor('all')
  const ids: string[] = []
  for (let turn = 1; turn <= turns; turn++) {
    const { id } = await s.start(me, { sessionId: 'ses-1', message: `Question ${turn}` })
    const [spec] = await s.claim(token)
    assert.ok(spec)
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: `Answer ${turn}` }])
    ids.push(id)
  }
  const reader = { workspace: me, person: me }
  const { db } = s.platform
  const shown = async () => (await db.tx(tx => s.runs.search.read(tx, reader, 'ses-1', { turn: 1 }, 100_000)))?.turns.map(turn => (turn.leftOut ? 'left out' : turn.answer))
  return { ...s, me, token, db, ids, shown }
}

test('a turn that repeats a deleted message is left out like the message itself', async () => {
  const s = await chatOf(3)
  const [first, , third] = s.ids
  await s.db.query('update runs_runs set repeats = $1 where id = $2', [first, third])
  assert.deepEqual(await s.shown(), ['Answer 1', 'Answer 2', 'Answer 3'])
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => id === first)))
  assert.deepEqual(await s.shown(), ['left out', 'Answer 2', 'left out'])
})

test('what was built on an agreement that does not stand anymore is left out', async () => {
  const s = await chatOf(3)
  const [first, second] = s.ids
  await s.db.query("update runs_runs set agreed = 'own' where id = $1", [first])
  await s.db.query("update runs_runs set agreed = 'held', agreed_from = $1 where id = $2", [first, second])
  let isStanding = true
  s.runs.standing(async () => isStanding)
  assert.deepEqual(await s.shown(), ['Answer 1', 'Answer 2', 'Answer 3'])
  isStanding = false
  assert.deepEqual(await s.shown(), ['left out', 'left out', 'Answer 3'])
})

test('work that has ended is not given the text of another chat, also when it asked before it ended', async () => {
  const s = await chatOf(1)
  const { id } = await s.start(s.me, { sessionId: 'ses-2', message: 'Read it' })
  const saw = () => s.db.tx(tx => s.runs.search.saw(tx, s.me, id, { shown: true, texts: [s.ids[0] as typeof id], chats: ['ses-1'] }))
  assert.equal(await saw(), false)
  const [spec] = await s.claim(s.token)
  assert.ok(spec)
  assert.equal(await saw(), true)
  await s.report(s.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Done.' }])
  assert.equal(await saw(), false)
})

const AGENTS_WORD = { run: 'run_main', document: null, wrote: { by: 'agent', chat: 'ses-main0000' } }
const LEGANS_WORD = { run: null, document: null, wrote: { by: 'legan' } }

test('a message says who wrote it, also on a new try and in a list, and what Legan wrote is not found by its words', async () => {
  const s = await chatOf(4)
  const [first, second, third, fourth] = s.ids
  const reader = { workspace: s.me, person: s.me }
  await s.db.query('update runs_runs set quote = $1 where id = $2', [JSON.stringify([{ run: 'run_x', document: null }, AGENTS_WORD]), second])
  await s.db.query("update runs_runs set message = 'Zebra', quote = $1 where id = $2", [JSON.stringify([LEGANS_WORD]), third])
  await s.db.query('update runs_runs set repeats = $1 where id = $2', [second, fourth])
  await s.db.query('delete from runs_search')
  await s.db.query('update runs_runs set searched = false')
  const search = createSearch(s.platform, s.records)
  search.openFor('all')
  await search.fill()
  const agent = { by: 'agent', chat: 'chat-main0000' }
  const read = await s.db.tx(tx => s.runs.search.read(tx, reader, 'ses-1', { turn: 1 }, 100_000))
  assert.deepEqual(read?.turns.map(turn => [turn.message, turn.writer]), [['Question 1', null], ['Question 2', agent], ['Zebra', { by: 'legan' }], ['', null]])
  const [glance] = await s.db.tx(tx => s.runs.search.glance(tx, reader, [{ sessionId: 'ses-1', runId: second as never }]))
  assert.deepEqual([glance?.hit?.writer, glance?.last?.message, glance?.last?.writer], [agent, 'Question 2', agent])
  const runs = async (words: string) => (await s.runs.search.look(reader, words, null, 10)).map(found => [found.runId, found.kind])
  assert.deepEqual([await runs('question 1'), await runs('question 2'), await runs('zebra')], [[[first, 'message']], [[second, 'message']], []])
})

const words = (told: { later: { message: string }[] } | null | undefined) => told?.later.map(one => one.message)

test('a list tells the messages from inside every attempt up to the one it shows, and long ones use up the room', async () => {
  const s = await chatOf(3)
  const [first, second, third] = s.ids
  const reader = { workspace: s.me, person: s.me }
  await s.db.query('update runs_runs set repeats = $1 where id = any($2)', [first, [second, third]])
  for (const [i, id] of s.ids.entries()) await writeInside(s.db, id, `Inside ${i + 1}`)
  const [glance] = await s.db.tx(tx => s.runs.search.glance(tx, reader, [{ sessionId: 'ses-1', runId: second as never }]))
  assert.deepEqual([words(glance?.hit), words(glance?.last)], [['Inside 1', 'Inside 2'], ['Inside 1', 'Inside 2', 'Inside 3']])
  const turns = async () => (await s.db.tx(tx => s.runs.search.read(tx, reader, 'ses-1', { turn: 1 }, 1000)))?.turns.map(turn => turn.later.length)
  assert.deepEqual(await turns(), [1, 1, 1])
  await writeInside(s.db, second!, 'long '.repeat(200))
  assert.deepEqual(await turns(), [1])
})

const HOLDS: readonly { name: string; set: string; outside: boolean }[] = [
  { name: 'own work with the web', set: 'searched = searched', outside: false },
  { name: 'work on a repository, which has no web', set: 'web = false', outside: true },
  { name: 'work with outside text and the web', set: "mode = 'outside'", outside: true },
  { name: 'a run from before Legan kept how it works', set: 'mode = null', outside: true },
  { name: 'own work with a file that was judged when it started', set: `inputs = '[{"path":"input/a.pdf","fileId":"file_a"}]'`, outside: false },
]

for (const { name, set, outside } of HOLDS) test(`${name} ${outside ? 'closes' : 'leaves open'} the chat and its title for work with the web, like it does for a start that carries it`, async () => {
  const s = await chatOf(2)
  const glance = async () => {
    const [chat] = await s.db.tx(tx => s.runs.search.glance(tx, { workspace: s.me, person: s.me }, [{ sessionId: 'ses-1' }]))
    return [chat?.outside, chat?.titleOutside]
  }
  const again = async () => {
    await s.db.query('delete from runs_search')
    await s.db.query('update runs_runs set searched = false')
    const search = createSearch(s.platform, s.records)
    search.openFor('all')
    await search.fill()
  }
  assert.deepEqual(await glance(), [false, false])
  await s.db.query(`update runs_runs set ${set} where id = $1`, [s.ids[1]])
  assert.deepEqual(await glance(), [outside, false], 'the title is from before')
  await again()
  assert.deepEqual(await glance(), [outside, outside], 'nobody can tell if the title is from before')
  assert.equal((await s.runs.chats.holdOutside(s.db, s.me, ['ses-1'])).has('ses-1'), outside)
})

test('a short name is looked up only among the chats of the person', async () => {
  const s = await chatOf(1)
  const named = async () => [...(await s.db.tx(tx => s.runs.search.named(tx, { workspace: s.me, person: s.me }, ['chat-ses1']))).keys()]
  assert.deepEqual(await named(), ['chat-ses1'])
  await s.db.query("update runs_search set person_id = 'acct_other'")
  assert.deepEqual(await named(), [])
})
