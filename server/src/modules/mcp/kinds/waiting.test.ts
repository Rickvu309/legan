import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endRun } from '../../runs/testing/turns.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import { factOf, idsOf, itemsOf } from '../testing/office.ts'

const issue = (project: string) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [], assignee: 'mv' })

test('waiting lists what needs the person with the next step, inside the scope and only when it is asked for', async t => {
  const { c, put, place, plan, build, chat, full, near } = await factoryDesk(t)
  await put(place, [['issues', 'A-1', issue('launch')], ['issues', 'A-2', issue('later')]])
  for (const project of ['launch', 'later']) await build(project, (await plan(project)).order)
  for (const [session, issueId] of [['ses-one', 'A-1'], ['ses-two', 'A-2']] as const) await endRun(c.db, await chat(session, { issueId }), { state: 'waiting_input', question: 'Which day?' })
  const about = async ({ use }: typeof full) => itemsOf(await use('find', { kind: 'waiting' })).map(one => String(one['about'] ?? one['issue'])).toSorted()
  assert.deepEqual(await about(full), ['A-1', 'A-2', 'WO-1', 'WO-2'])
  assert.deepEqual(await about(near), ['A-1', 'WO-1'])
  assert.doesNotMatch(JSON.stringify(await near.use('find', { kind: 'waiting' })), /later/)
  const [order] = itemsOf(await full.use('find', { kind: 'waiting', words: 'wo-1' }))
  assert.deepEqual([order?.['status'], order?.['step'], order?.['project']], ['waiting', { text: 'Review the attempt', outside: true }, 'launch'])
  assert.ok(!idsOf(await full.use('find', { words: 'order of' })).some(id => String(id).includes('review')))
})

test('waiting goes on for the office when the Factory is off', async t => {
  const { c, put, place, plan, build, chat, turn, full } = await factoryDesk(t)
  await put(place, [['issues', 'A-1', issue('launch')]])
  await build('launch', (await plan('launch')).order)
  await endRun(c.db, await chat('ses-one', { issueId: 'A-1' }), { state: 'waiting_input', question: 'Which day?' })
  await turn(false)
  const sent = await full.use('find', { kind: 'waiting' })
  assert.deepEqual([factOf(sent)['total'], itemsOf(sent)[0]?.['issue']], [1, 'A-1'])
})

test('everything that waits, waits for the person: assignee me leaves nothing out', async t => {
  const { plan, build, full } = await factoryDesk(t)
  await build('launch', (await plan('launch')).order)
  assert.equal(itemsOf(await full.use('find', { kind: 'waiting', assignee: 'me' })).length, 1)
})

test('with “Your other chats” closed, waiting leaves the question of a chat out and keeps the work order without its run', async t => {
  const { c, put, place, plan, build, save, chat, full } = await factoryDesk(t)
  await put(place, [['issues', 'A-1', issue('launch')]])
  const { order } = await plan('launch')
  const attempt = await build('launch', order, { session: 'ses-build' })
  const built = await chat('ses-build')
  await endRun(c.db, built, { state: 'done', text: 'Built.', work: { action: 'build', order: order.id, attempt: 1 } })
  await save('patch', 'workAttempts', attempt, { run: built })
  const asked = await chat('ses-one', { issueId: 'A-1' })
  await endRun(c.db, asked, { state: 'waiting_input', question: 'Which day?' })
  const about = async () => itemsOf(await full.use('find', { kind: 'waiting' })).map(one => String(one['about'] ?? one['issue'])).toSorted()
  assert.deepEqual(await about(), ['A-1', 'WO-1'])
  assert.match(JSON.stringify(await full.use('find', { kind: 'waiting', words: 'wo-1' })), new RegExp(built))
  await put(place, [['settings', 'computer', { otherChats: 'named' }]])
  assert.deepEqual(await about(), ['WO-1'])
  assert.doesNotMatch(JSON.stringify(await full.use('find', { kind: 'waiting' })), new RegExp([built, asked, 'ses-'].join('|')))
})
