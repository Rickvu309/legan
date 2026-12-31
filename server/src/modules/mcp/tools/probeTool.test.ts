import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../../platform/index.ts'
import { waitFor } from '../../../platform/testing/index.ts'
import { endRun, markWaiting, probeRun } from '../../runs/testing/turns.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import type { Parts } from '../types.ts'

type Data = Record<string, unknown>
const lines: string[] = []
const say = (...words: unknown[]) => void lines.push(words.map(one => typeof one === 'string' ? one : JSON.stringify(one)).join(' '))
const within = async (ms: number, sent: Promise<Sent>): Promise<string> => {
  const at = performance.now()
  sent.catch(() => {})
  const got = await Promise.race([sent, new Promise<null>(r => setTimeout(r, ms, null))])
  return got ? `${Math.round(performance.now() - at)} ms: ${got.content[0].text}` : `NO ANSWER in ${ms} ms`
}
const issue = (project: string, more: Data = {}) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [], ...more })
async function desk(t: TestContext, through?: (parts: Parts) => Parts) {
  const s = await factoryDesk(t, through && { through })
  await s.put(s.place, [['issues', 'A-1', issue('launch')], ['issues', 'A-2', issue('later')]])
  let n = 0
  const poke = () => s.put(s.place, [['issues', `P-${++n}`, issue('later')]])
  const cursorOf = async (id?: string, use = s.full.use) => (await use('wait', id ? { id } : {})).structuredContent?.['cursor']
  return { ...s, poke, cursorOf }
}

test('A second question on the same attempt, between two calls', async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  await s.page(`/work-orders/${order.id}/ready`, {})
  const attempt = await s.build('launch', order, { state: 'waiting_input', shown: null })
  const r1 = await s.chat(`ses-${order.id}`), r2 = 'run_01KDVDNA0000000000000000AB'
  await endRun(s.c.db, r1 as RunId, { state: 'waiting_input', question: 'One?', work: { action: 'build', order: order.id, attempt: 1 } })
  await s.save('patch', 'workAttempts', attempt, { run: r1 })
  const first = await s.full.use('wait', {})
  const [cursor, byOrder] = [first.structuredContent?.['cursor'], await s.cursorOf(order.id)]
  say('A first', first.content[0].text)
  await s.save('patch', 'workAttempts', attempt, { state: 'running', run: r2 })
  await s.save('patch', 'workOrders', order.id, { stage: 'running' })
  await s.save('patch', 'workAttempts', attempt, { state: 'waiting_input' })
  await s.save('patch', 'workOrders', order.id, { stage: 'needs_input' })
  say('A no id', await within(6_000, s.full.use('wait', { cursor })))
  say('A by order (control)', await within(6_000, s.full.use('wait', { id: order.id, cursor: byOrder })))
})

test('B a second question quickly after the first, during the wait', async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  await s.page(`/work-orders/${order.id}/ready`, {})
  const attempt = await s.build('launch', order, { state: 'waiting_input', shown: null })
  const cursor = await s.cursorOf()
  const sent = s.full.use('wait', { cursor })
  await waitFor('listen', () => s.records.listenerCount() > 0)
  await new Promise(r => setTimeout(r, 100))
  await s.save('patch', 'workOrders', order.id, { stage: 'running' })
  await s.save('patch', 'workAttempts', attempt, { run: 'run_01KDVDNA0000000000000000AC' })
  await s.save('patch', 'workOrders', order.id, { stage: 'needs_input' })
  say('B', await within(5_000, sent))
})

test('C a run goes there and back; a new reason with the same cause', async t => {
  const s = await desk(t)
  const run = await s.chat('ses-one', { issueId: 'A-1' }) as RunId
  await markWaiting(s.c.db, run, 'chosen_offline', '“Desk” is offline.')
  const cursor = await s.cursorOf(run)
  await markWaiting(s.c.db, run, 'chosen_offline', '“Laptop” is offline.')
  await s.poke()
  say('C same cause, other computer', await within(3_000, s.full.use('wait', { id: run, cursor })))
  await markWaiting(s.c.db, run, 'sign_in', 'Sign in.')
  await s.poke()
  say('C other cause', await within(3_000, s.full.use('wait', { id: run, cursor })))
})

test('D the cursor of one record given with another', async t => {
  const s = await desk(t)
  const [a, b] = [await s.chat('ses-one', { issueId: 'A-1' }), await s.chat('ses-two', { issueId: 'A-1' })]
  say('D', await within(3_000, s.full.use('wait', { id: b, cursor: await s.cursorOf(a) })))
  say('D needs cursor', await within(3_000, s.full.use('wait', { id: b, cursor: await s.cursorOf() })))
})

test('E a member of the workspace asks for the owner’s Factory records', async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  const attempt = await s.build('launch', order)
  const { delivery } = await s.finish(order, 'launch')
  const run = await s.chat('ses-one')
  const guest = await s.c.join(s.owner, await s.c.person('Guest'))
  const { use } = await s.connect(guest)
  for (const id of [order.id, 'WO-1', attempt, delivery, run, 'ses-one', 'run_01KDVDNA0000000000000000AA', 'wor_none']) say('E', id, (await use('wait', { id })).content[0].text === MISSING ? 'MISSING' : await use('wait', { id }))
  say('E needs', (await use('wait', {})).content[0].text)
})

test('F an error in the middle of a wait frees its listener', async t => {
  const held = { broken: false }
  const s = await desk(t, parts => ({ ...parts, runs: { ...parts.runs, get: async (...asked) => { if (held.broken) throw new Error('broken'); return parts.runs.get(...asked) } } }))
  const run = await s.chat('ses-one', { issueId: 'A-1' })
  const sent = s.full.use('wait', { id: run, cursor: await s.cursorOf(run) })
  await waitFor('listen', () => s.records.listenerCount() > 0)
  held.broken = true
  await s.poke()
  say('F', await within(4_000, sent), 'listeners', s.records.listenerCount())
})

test('G a cursor after the scope was narrowed, of a deleted record, and time of outside against missing', async t => {
  const s = await desk(t)
  const run = await s.chat('ses-two', { issueId: 'A-2' })
  const { order } = await s.plan('later')
  const cursor = await s.cursorOf(run)
  await s.c.change(s.owner, s.full.id, { level: 'full', projects: 'all', repositories: 'all' }, { level: 'full', projects: ['launch'], repositories: 'all' }, { projects: [{ id: 'launch', name: 'The launch' }], repositories: [] })
  say('G narrowed', await within(3_000, s.full.use('wait', { id: run, cursor })))
  const middle = async (id: string) => {
    const all: number[] = []
    for (let n = 0; n < 60; n++) { const at = performance.now(); await s.near.use('wait', { id }); all.push(performance.now() - at) }
    return Number(all.toSorted((a, b) => a - b)[30]!.toFixed(2))
  }
  for (const round of [1, 2]) say('G ms', round, { runOutside: await middle(run), runNone: await middle('run_01KDVDNA0000000000000000AA'), chatOutside: await middle('ses-two'), chatNone: await middle('ses-none'), orderOutside: await middle(order.id), orderNone: await middle('wor_none') })
})

test('H twenty-five things need the person', async t => {
  const s = await desk(t)
  await s.put(s.place, Array.from({ length: 25 }, (_, n) => ['issues', `D-${n + 1}`, issue('launch', { dueDate: '2020-01-05' })] as const))
  const { content, structuredContent } = await s.full.use('wait', {})
  say('H', content[0].text.split('\n').length, content[0].text.split('\n').at(0), content[0].text.slice(-120), Object.keys(structuredContent ?? {}), Array.isArray(structuredContent?.['items']) && structuredContent['items'].length)
})

test('I a build that only starts: does it end a wait without an id', async t => {
  const s = await desk(t)
  const cursor = await s.cursorOf()
  await s.chat('ses-one', { issueId: 'A-1' })
  say('I', await within(3_000, s.full.use('wait', { cursor })))
  assert.ok(true)
})

test('N a run that is on its way to another computer', async t => {
  const s = await desk(t)
  const run = await s.chat('ses-one', { issueId: 'A-1' }) as RunId
  const move = (state: string, more: Data = {}) => probeRun(s.c.db, run, 'stopped', { state, machine: 'm2', computer: 'Laptop', agent: 'claude', at: '2026-12-10T08:00:00.000Z', ...more })
  await probeRun(s.c.db, run, 'running', null)
  const cursor = await s.cursorOf(run)
  await move('starting')
  await s.poke()
  const told = await s.full.use('wait', { id: run, cursor })
  say('N while it moves', told.content[0].text)
  await move('refused', { text: 'Laptop has no place.' })
  await s.poke()
  say('N refused move', await within(3_000, s.full.use('wait', { id: run, cursor: told.structuredContent?.['cursor'] })))
})

test('Z report', () => assert.fail(`REPORT\n${lines.join('\n')}\nEND`))
