import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunMove } from '../../../../../shared/index.ts'
import type { RunId } from '../../../platform/index.ts'
import { waitFor } from '../../../platform/testing/index.ts'
import { markMoving, markWaiting } from '../../runs/testing/turns.ts'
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


test('H many needs: cursor length and time', async t => {
  const s = await desk(t)
  const due = (from: number, count: number) => s.put(s.place, Array.from({ length: count }, (_, n) => ['issues', `D-${from + n}`, issue('launch', { dueDate: '2020-01-05' })] as [string, string, Data]))
  for (const [from, count] of [[0, 25], [25, 275]] as const) {
    await due(from, count)
    const at = performance.now()
    const { content, structuredContent } = await s.full.use('wait', {})
    const cursor = String(structuredContent?.['cursor'])
    say('H', from + count, Math.round(performance.now() - at), 'ms, cursor', cursor.length, content[0].text.split('\n').at(0), 'answer', content[0].text.length, structuredContent?.['cut'])
  }
  const cursor = await s.cursorOf()
  const sent = within(6_000, s.full.use('wait', { cursor }))
  await new Promise(r => setTimeout(r, 300))
  await due(301, 1)
  say('H one more', (await sent).slice(0, 90))
})

test('I an edit of an order that waits for the person, seen in nothing', async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  await s.page(`/work-orders/${order.id}/ready`, {})
  const first = await s.full.use('wait', {})
  const textOf = (text: string) => text.split('\n').filter(line => !/^(Cursor|Changed|How it)/.test(line)).join('\n')
  await s.save('patch', 'workOrders', order.id, { updatedAt: '2026-12-31T08:00:00.000Z' })
  const told = await Promise.race([s.full.use('wait', { cursor: first.structuredContent?.['cursor'] }), new Promise<null>(r => setTimeout(r, 3_000, null))])
  say('I', told ? `answered, same text: ${textOf(told.content[0].text) === textOf(first.content[0].text)}` : 'NO ANSWER in 3 s', textOf(first.content[0].text))
})

test('N a move in wait, read and find, and a chain of two moves', async t => {
  const s = await desk(t)
  const run = await s.chat('ses-one', { issueId: 'A-1' }) as RunId
  const move = (state: RunMove['state'], more: Partial<RunMove> = {}): RunMove => ({ state, machine: 'm2', computer: 'Laptop', agent: 'claude', ...more }) as RunMove
  await markMoving(s.c.db, run, 'running', null)
  const byChat = await s.cursorOf('ses-one'), cursor = await s.cursorOf(run)
  await markMoving(s.c.db, run, 'stopped', move('starting'))
  await s.poke()
  say('N wait', await within(3_000, s.full.use('wait', { id: run, cursor })))
  say('N wait chat', await within(3_000, s.full.use('wait', { id: 'ses-one', cursor: byChat })))
  say('N read', (await s.full.use('read', { ids: [run] })).content[0].text)
  for (const status of ['stopped', 'stopping']) say('N find', status, (await s.full.use('find', { kind: 'run', status })).content[0].text)
  const moving = await s.cursorOf(run)
  await markMoving(s.c.db, run, 'stopped', null)
  const second = await s.chat('ses-one', { issueId: 'A-1' }) as RunId
  await markMoving(s.c.db, run, 'stopped', move('moved', { next: second }))
  await markMoving(s.c.db, second, 'stopped', null)
  const third = await s.chat('ses-one', { issueId: 'A-1' }) as RunId
  await markMoving(s.c.db, second, 'stopped', move('moved', { next: third }))
  await s.poke()
  say('N chain, third is', third, await within(3_000, s.full.use('wait', { id: run, cursor: moving })))
  await markMoving(s.c.db, third, 'stopped', move('refused', { text: 'Laptop has no place.' }))
  const after = await s.cursorOf(third)
  say('N refused', await within(3_000, s.full.use('wait', { id: third })))
  const fresh = await s.chat('ses-one', { issueId: 'A-1' })
  await s.poke()
  say('N a new message after a refused move, not followed from the run', fresh, await within(1_500, s.full.use('wait', { id: third, cursor: after })))
})

test('O names of one record: key, id, chat', async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  const run = await s.chat('ses-one', { issueId: 'A-1' })
  for (const [from, to] of [['WO-1', 'wo-1'], ['WO-1', order.id], [run, 'ses-one']] as const) say('O', from, to, (await within(1_000, s.full.use('wait', { id: to, cursor: await s.cursorOf(from) }))).split('\n')[0])
})

test('P a slow list of the needs', { timeout: 60_000 }, async t => {
  const s = await desk(t, parts => ({ ...parts, needs: { ...parts.needs, list: async (...asked) => {
    await new Promise(r => setTimeout(r, 12_000))
    return parts.needs.list(...asked)
  } } }))
  say('P', (await within(20_000, s.full.use('wait', {}))).slice(0, 160))
})

test('Z report', () => assert.fail(`REPORT\n${lines.join('\n')}\nEND`))
