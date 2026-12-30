import assert from 'node:assert/strict'
import { test } from 'node:test'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { owner, member, colleague, fresh, platform, channels, bot, send } = place
const desk = await standInComputer(place, owner, 'owner desk')
const pick = await pickOf(place, owner, desk)
await owner.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
await owner.put('teams', 'open', { id: 'open', name: 'Open', access: 'open', members: [owner.accountId, member.accountId, colleague.accountId] })
await colleague.put('teams', 'small', { id: 'small', name: 'Small', access: 'invite', members: [colleague.accountId] })

const issue = (team: string) => ({ title: 'Plan', status: 'todo', team, project: null, priority: 'none', assignee: null, creator: null, labels: [] })
const page = (who: { accountId: string }, visibility: string) => ({ title: 'Notes', owner: who.accountId, body: [], visibility })
const starts = async (more: Record<string, unknown>) => (await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Falmouth numbers', pick, ...more })).run.id
const settle = async () => {
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
}

async function hears(id: string, text: string) {
  const { entries } = JSON.parse((await owner.ask('GET', { path: '/bot/history' })).text) as { entries: Array<{ id: string }> }
  await owner.ok('POST', '/channels/app/messages', { id, text, seen: entries[0]?.id ?? null })
  await settle()
  platform.clock.advance(1500)
  const heard = async () => (await desk.claim()).find(({ mode }) => mode === 'chat')
  const first = await heard()
  await bot.look()
  const turn = first ?? await heard()
  assert.ok(turn)
  const { path = '', token = '' } = turn.tools ?? {}
  const readsWork = async (work: string) => (await send('POST', { path: path.replace(/^\/api/, ''), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_work', arguments: { id: work } } } })).text
  const says = async (words: string) => {
    await desk.report(turn, { type: 'started' }, { type: 'done', text: words, files: [] })
    await settle()
    return (await owner.ask('GET', { path: '/bot/history' })).text.includes(words)
  }
  return { readsWork, says }
}

await member.put('documents', 'willow', { ...page(member, 'Workspace'), title: 'Bembridge' })
await owner.put('settings', 'computer', { agent: 'claude', models: {}, machine: desk.machineId })

test('the assistant answers about a document', async () => {
  const { readsWork, says } = await hears('message-one', 'What is new?')
  assert.match(await readsWork('willow'), /Bembridge/)
  assert.equal(await says('Ryde is open.'), true)
})

test('the assistant answers about a document when a project gets its id meanwhile', async () => {
  const { readsWork, says } = await hears('message-two', 'What is new today?')
  assert.match(await readsWork('willow'), /Bembridge/)
  await colleague.put('projects', 'willow', { name: 'Willow', team: 'small', members: [colleague.accountId] })
  const again = await readsWork('willow')
  assert.deepEqual([/Bembridge/.test(again), await says('Shanklin is open.')], [true, true], again)
})

test('Needs keeps a question whose source has the id of another record', async () => {
  await member.put('documents', 'alder', page(member, 'Workspace'))
  const id = await starts({ sources: ['alder'] })
  const spec = await desk.next(one => String(one.id) === id)
  await desk.report(spec, { type: 'started' }, { type: 'question', text: 'Which entrance?' })
  const listed = async () => (await owner.ask('GET', { path: '/needs' })).text.includes('Which entrance?') || (await owner.ask('GET', { path: '/needs' })).text.includes(id)
  assert.equal(await listed(), true, (await owner.ask('GET', { path: '/needs' })).text.slice(0, 500))
  await colleague.put('issues', 'alder', issue('small'))
  assert.equal(await listed(), true)
})
