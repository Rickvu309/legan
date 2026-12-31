import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endRun } from '../../runs/testing/turns.ts'
import { MISSING } from '../scope.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import { idsOf, itemsOf, readsOf } from '../testing/office.ts'
import { NO_CASES } from './factory.ts'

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

test('the setting “Your other chats” closes runs to a connected agent too, and tells nothing about which exist', async t => {
  const { ask, put, place, full } = await setup(t)
  const run = await ask('ses-one', 'A-1', 'Picnic by the river', 'Bring a blanket.')
  await put(place, [['settings', 'computer', { otherChats: 'named' }]])
  const [one, none] = [await full.use('read', { ids: [run] }), await full.use('read', { ids: [NOWHERE] })]
  assert.equal(JSON.stringify(one).replaceAll(run, ''), JSON.stringify(none).replaceAll(NOWHERE, ''))
  assert.match(one.content[0].text, /keeps their other chats closed/)
  assert.equal((await full.use('find', { kind: 'run' })).isError, true)
  assert.deepEqual(idsOf(await full.use('find', { words: 'picnic' })), [])
})

test('the result of a chat that wrote a test case is held back', async t => {
  const { ask, save, readOne } = await setup(t)
  const run = await ask('ses-one', 'A-1', 'Picnic by the river', 'Step one: open the saffron door.')
  const at = '2026-12-10T08:00:00.000Z'
  await save('put', 'factorySuggestions', 'fsg_a', { id: 'fsg_a', project: 'launch', session: 'ses-one', run, kind: 'testCase', of: null, why: '', state: 'open', changes: [], record: null, made: null, at, updatedAt: at, decidedAt: null })
  const shown = await readOne(run)
  assert.deepEqual([shown['status'], shown['note'], shown.parts], ['done', NO_CASES, []])
})
