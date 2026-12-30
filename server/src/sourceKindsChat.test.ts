import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace } from './testing/twoPeople.ts'

type Data = Record<string, unknown>

const place = await oneWorkspace()
const { owner, member, colleague, platform, channels, bot, send } = place
const desk = await standInComputer(place, owner, 'owner desk')
await owner.put('teams', 'open', { id: 'open', name: 'Open', access: 'open', members: [owner.accountId, member.accountId, colleague.accountId] })
await colleague.put('teams', 'small', { id: 'small', name: 'Small', access: 'invite', members: [colleague.accountId] })

const issue = (team: string, data: Data = {}) => ({ title: 'Plan', status: 'todo', team, project: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })
const page = (who: Person, visibility: string, data: Data = {}) => ({ title: 'Notes', owner: who.accountId, body: [], visibility, ...data })

const settle = async () => {
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
}

const heard = async () => (await desk.claim()).find(({ mode }) => mode === 'chat')

async function hears(id: string, text: string) {
  const { entries } = JSON.parse((await owner.ask('GET', { path: '/bot/history' })).text) as { entries: Array<{ id: string }> }
  await owner.ok('POST', '/channels/app/messages', { id, text, seen: entries[0]?.id ?? null })
  await settle()
  platform.clock.advance(1500)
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

test('the assistant follows the record it read when another record gets the same id', async t => {
  await owner.put('settings', 'computer', { agent: 'claude', models: {}, machine: desk.machineId })
  await member.put('documents', 'willow', page(member, 'Workspace', { title: 'Bembridge' }))
  await colleague.put('projects', 'orchard', { name: 'Niton', team: 'open', members: [colleague.accountId] })

  const taken = async (id: string) => {
    platform.clock.advance(1000)
    await colleague.put('projects', id, { name: 'Willow', team: 'small', members: [colleague.accountId] })
    await colleague.put('issues', id, issue('small', { title: 'Ventnor' }))
  }

  await t.test('a private project and a private issue with the id of an open document leave it in the answer', async () => {
    const { readsWork, says } = await hears('message-one', 'What is new?')
    assert.match(await readsWork('willow'), /Bembridge/)
    await taken('willow')
    const again = await readsWork('willow')
    assert.deepEqual([again.includes('Bembridge'), again.includes('Ventnor'), await says('Ryde is open.')], [true, false, true])
  })

  await t.test('an open document does not stand in for a project that closed', async () => {
    const { readsWork, says } = await hears('message-two', 'What is new today?')
    assert.match(await readsWork('orchard'), /Niton/)
    platform.clock.advance(1000)
    await member.put('documents', 'orchard', page(member, 'Workspace'))
    await colleague.patch('projects', 'orchard', { team: 'small' })
    assert.equal(await says('Niton is late.'), false)
  })

  await t.test('the assistant reads only the open one of the records with the same id', async () => {
    await member.put('documents', 'linden', page(member, 'Workspace', { title: 'Brighstone' }))
    await taken('linden')
    const { readsWork, says } = await hears('message-shared', 'What is new here?')
    const text = await readsWork('linden')
    assert.deepEqual([text.includes('Brighstone'), text.includes('Ventnor')], [true, false])
    await says('Done.')
  })
})
