import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from './modules/machines/index.ts'
import type { Person } from './testing/addresses.ts'
import { standInComputer, type StandIn } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf, waitsFor } from './testing/twoPeople.ts'

type Entry = { id: string; text: string | null }

const place = await oneWorkspace()
const { platform, bot, channels, fresh, send, owner, member, colleague, stranger } = place
const entry = (who: Person) => ({ person: who.accountId, role: 'Can view' })

async function document(id: string, word: string, access: readonly object[] = []) {
  await member.put('documents', id, { owner: member.accountId, title: `${word} plan`, body: [{ id: 'b1', type: 'p', text: `${word} text` }], visibility: 'Restricted', access })
}

const desks: StandIn[] = []
for (const who of [owner, member, colleague, stranger]) {
  const desk = await standInComputer(place, who, `${who.name} desk`)
  await pickOf(place, who, desk)
  if (who === owner || who === stranger) await who.put('settings', 'computer', { agent: 'claude', models: {}, machine: desk.machineId })
  desks.push(desk)
}
await bot.lookAtNotices()

async function settle() {
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
}

const historyOf = async (who: Person) => (await who.ok<{ entries: Entry[] }>('GET', '/bot/history')).entries

async function turnOf(who: Person, text: string): Promise<{ desk: StandIn; spec: RunSpec }> {
  platform.clock.advance(1000)
  const [newest] = await historyOf(who)
  await who.ok('POST', '/channels/app/messages', { id: `message-${fresh()}`, text, seen: newest?.id ?? null })
  await settle()
  platform.clock.advance(1500)
  for (let round = 0; round < 2; round++) {
    for (const desk of desks) {
      const spec = (await desk.claim()).find(({ mode }) => mode === 'chat')
      if (spec) return { desk, spec }
    }
    await bot.look()
  }
  return assert.fail(`${who.name} got no answer`)
}

async function uses(spec: RunSpec, name: string, given: object): Promise<string> {
  const { path = '', token = '' } = spec.tools ?? {}
  const { status, text } = await send('POST', { path: path.replace(/^\/api/, ''), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } } })
  assert.equal(status, 200, text)
  return text
}

async function says({ desk, spec }: { desk: StandIn; spec: RunSpec }, text: string) {
  await desk.report(spec, { type: 'started' }, { type: 'done', text, files: [] })
  await settle()
}

const told = async (who: Person) => {
  const turn = await turnOf(who, 'What is new?')
  const found = [
    ...(turn.spec.prompt.includes('Polperro') ? ['is told of it'] : []),
    ...((await uses(turn.spec, 'find_work', { words: 'plan' })).includes('Polperro') ? ['finds it'] : []),
    ...((await uses(turn.spec, 'read_work', { id: 'found-closed' })).includes('Polperro text') ? ['reads it'] : []),
  ]
  await says(turn, 'Nothing is new.')
  return found
}

test('G2 Legan finds, names and reads for a person only what that person may open', async t => {
  await document('found-closed', 'Polperro')
  const own = await told(member)
  assert.ok(own.includes('finds it') && own.includes('reads it'), own.join(', '))
  assert.deepEqual(await told(stranger), [])
  await waitsFor(t, '7a', async () => assert.deepEqual(await told(colleague), []))
})

test('G3 what Legan said of a document that is closed now stays there and is not given to a new answer', async t => {
  await document('said-before', 'Mevagissey', [entry(colleague)])
  const first = await turnOf(colleague, 'What is it called?')
  assert.match(await uses(first.spec, 'read_work', { id: 'said-before' }), /Mevagissey text/)
  await says(first, 'It is called Mevagissey plan.')
  const again = await turnOf(colleague, 'And what else?')
  assert.match(again.spec.prompt, /Mevagissey/)
  await says(again, 'Nothing else.')
  await member.ok('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'documents', id: 'said-before', op: 'patch', data: { access: [] } }] })
  const later = await turnOf(colleague, 'What was that?')
  const given = [later.spec.prompt, await uses(later.spec, 'find_messages', { words: 'Mevagissey' })].map(text => text.includes('Mevagissey plan'))
  await says(later, 'I can’t tell.')
  const stays = (await historyOf(colleague)).some(({ text }) => text?.includes('Mevagissey plan'))
  assert.ok(stays)
  await waitsFor(t, '7a, 7b', async () => assert.deepEqual(given, [false, false]))
})
