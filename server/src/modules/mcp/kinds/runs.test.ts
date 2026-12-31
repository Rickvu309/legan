import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agedChats, endRun, wentOnWithout } from '../../runs/testing/turns.ts'
import { MISSING } from '../scope.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import { factOf, idsOf, itemsOf, readsOf } from '../testing/office.ts'
import { leftOut, NO_CASES } from './cases.ts'

const NOWHERE = 'run_01KDVDNA0000000000000000AA'
const issue = (project: string) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [] })

async function setup(t: Parameters<typeof factoryDesk>[0]) {
  const s = await factoryDesk(t)
  await s.put(s.place, [['issues', 'A-1', issue('launch')], ['issues', 'A-2', issue('later')]])
  const ask = async (session: string, issueId: string, title: string, text: string) => {
    const id = await s.chat(session, { issueId })
    await endRun(s.c.db, id, { state: 'done', text })
    await s.records.mutate<string>(s.place, 'browser', [{ mutationId: `title-${session}`, collection: 'agentSessions', id: session, op: 'patch', data: { title } }])
    return id
  }
  return { ...s, ask }
}

test('a run is read with its state, result and issue, and found by the words of its chat', async t => {
  const { ask, readOne, full } = await setup(t)
  const run = await ask('ses-one', 'A-1', 'Picnic by the river', 'Bring a blanket.')
  const shown = await readOne(run)
  assert.deepEqual([shown['kind'], shown['status'], shown['title'], shown['issue']], ['run', 'done', 'Picnic by the river', { id: 'A-1' }])
  assert.deepEqual(shown.parts.map(({ part, text, outside }) => [part, text, outside]), [['result', 'Bring a blanket.', true]])
  assert.deepEqual([idsOf(await full.use('find', { kind: 'run', words: 'picnic' })), idsOf(await full.use('find', { kind: 'run', status: 'failed' }))], [[run], []])
})

test('a connection of one project finds and reads only the runs of that project, and a run outside answers like a missing one', async t => {
  const { ask, near, full } = await setup(t)
  const [inside, outside] = [await ask('ses-one', 'A-1', 'Picnic near', 'Bring a blanket.'), await ask('ses-two', 'A-2', 'Picnic far', 'Bring a lamp.')]
  assert.deepEqual(new Set(idsOf(await full.use('find', { kind: 'run', words: 'picnic' }))), new Set([inside, outside]))
  assert.deepEqual(itemsOf(await near.use('find', { kind: 'run', words: 'picnic' })).map(({ id, title }) => [id, title]), [[inside, 'Picnic near']])
  assert.equal((await near.use('read', { ids: [outside] })).content[0].text.trim(), `${outside}: ${MISSING}`)
  assert.equal((await near.use('read', { ids: [NOWHERE] })).content[0].text.trim(), `${NOWHERE}: ${MISSING}`)
  assert.equal(readsOf(await near.use('read', { ids: [inside] }))[0]?.['status'], 'done')
})

for (const otherChats of ['named', 'ask']) test(`“Your other chats” set to “${otherChats}” closes runs to a connected agent too, and tells nothing about which exist`, async t => {
  const { ask, put, place, full } = await setup(t)
  const run = await ask('ses-one', 'A-1', 'Picnic by the river', 'Bring a blanket.')
  await put(place, [['settings', 'computer', { otherChats }]])
  const [one, none] = [await full.use('read', { ids: [run] }), await full.use('read', { ids: [NOWHERE] })]
  assert.equal(JSON.stringify(one).replaceAll(run, ''), JSON.stringify(none).replaceAll(NOWHERE, ''))
  assert.match(one.content[0].text, /keeps their other chats closed/)
  assert.equal((await full.use('find', { kind: 'run' })).isError, true)
  assert.deepEqual(idsOf(await full.use('find', { words: 'picnic' })), [])
})

test('runs are found by project and status however many newer chats there are, and every word must match', async t => {
  const { c, chat, near, full } = await setup(t)
  const wanted = await chat('ses-near', { issueId: 'A-1' })
  const waiting = await chat('ses-wait', { issueId: 'A-1' })
  await endRun(c.db, waiting, { state: 'waiting_input', question: 'Which?' })
  for (let n = 0; n < 55; n++) await chat(`ses-far-${n}`, { issueId: 'A-2' })
  await agedChats(c.db, ['ses-near', 'ses-wait'])
  const both = [wanted, waiting].toSorted()
  assert.deepEqual(idsOf(await near.use('find', { kind: 'run' })).toSorted(), both)
  assert.deepEqual(itemsOf(await full.use('find', { kind: 'run', project: 'The launch' })).map(({ id, project }) => [id, project]).toSorted(), both.map(id => [id, 'launch']))
  assert.deepEqual(idsOf(await full.use('find', { kind: 'run', status: 'waiting_input' })), [waiting])
  assert.equal(factOf(await full.use('find', { kind: 'run', words: 'picnic' }))['total'], 57)
  assert.deepEqual(idsOf(await full.use('find', { kind: 'run', words: 'picnic zebra' })), [])
})

test('a chat that began in another project is missing with its later runs, and a run that went on without that start comes without the title', async t => {
  const { c, chat, records, place, near, full } = await setup(t)
  const first = await chat('ses-one', { issueId: 'A-2' })
  await endRun(c.db, first, { state: 'done', text: 'Far.' })
  const later = await chat('ses-one', { issueId: 'A-1' })
  await records.mutate<string>(place, 'browser', [{ mutationId: 'named', collection: 'agentSessions', id: 'ses-one', op: 'patch', data: { title: 'Lanterns' } }])
  assert.deepEqual(itemsOf(await full.use('find', { kind: 'run', words: 'lanterns' })).map(({ id, title }) => [id, title]), [[later, 'Lanterns']])
  assert.equal(readsOf(await full.use('read', { ids: [later] }))[0]?.['title'], 'Lanterns')
  assert.deepEqual(idsOf(await near.use('find', { kind: 'run' })), [])
  for (const run of [first, later]) assert.equal((await near.use('read', { ids: [run] })).content[0].text.trim(), `${run}: ${MISSING}`)
  await wentOnWithout(c.db, later, first)
  assert.deepEqual(itemsOf(await near.use('find', { kind: 'run' })).map(({ id, title }) => [id, title]), [[later, 'Untitled chat']])
  const shown = readsOf(await near.use('read', { ids: [later] }))[0]
  assert.deepEqual([shown?.['title'], shown?.['outside']], ['Untitled chat', false])
  assert.deepEqual(idsOf(await near.use('find', { kind: 'run', words: 'lanterns' })), [])
})

test('the result of a chat that wrote a test case is held back', async t => {
  const { ask, save, readOne } = await setup(t)
  const run = await ask('ses-one', 'A-1', 'Picnic by the river', 'Step one: open the saffron door.')
  const at = '2026-12-10T08:00:00.000Z'
  await save('put', 'factorySuggestions', 'fsg_a', { id: 'fsg_a', project: 'launch', session: 'ses-one', run, kind: 'testCase', of: null, why: '', state: 'open', changes: [], record: null, made: null, at, updatedAt: at, decidedAt: null })
  const shown = await readOne(run)
  assert.deepEqual([shown['status'], shown['note'], shown.parts], ['done', leftOut('the question and the result of this run'), []])
  assert.ok(String(shown['note']).endsWith(NO_CASES))
})
