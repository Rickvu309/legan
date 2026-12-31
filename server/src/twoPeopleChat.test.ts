import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from './modules/machines/index.ts'
import type { Person } from './testing/addresses.ts'
import { standInComputer, type StandIn } from './testing/standInComputer.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { pickOf } from './testing/twoPeople.ts'

type Entry = { id: string; text: string | null }

const place = await invitedWorkspace()
const { platform, bot, channels, fresh, send, owner, member, stranger } = place
Object.assign(member.headers, place.named(member))
const entry = (who: Person) => ({ person: who.accountId, role: 'Can view' })

async function document(id: string, word: string, access: readonly object[] = []) {
  await member.put('documents', id, { owner: member.accountId, title: `${word} plan`, body: [{ id: 'b1', type: 'p', text: `${word} text` }], visibility: 'Restricted', access })
}

const desks: StandIn[] = []
for (const who of [owner, stranger]) {
  const desk = await standInComputer(place, who, `${who.name} desk`)
  await pickOf(place, who, desk)
  await who.put('settings', 'computer', { agent: 'claude', models: {}, machine: desk.machineId })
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

test('G2 Legan finds, names and reads for a person only what that person may open', async () => {
  await document('found-closed', 'Polperro')
  assert.deepEqual(await told(stranger), [])
  assert.deepEqual(await told(owner), [])
  await member.patch('documents', 'found-closed', { access: [entry(owner)] })
  const own = await told(owner)
  assert.ok(own.includes('finds it') && own.includes('reads it'), own.join(', '))
})

test('G3 what Legan said of a document that is closed now stays there and is not given to a new answer', async () => {
  await document('said-before', 'Mevagissey', [entry(owner)])
  const first = await turnOf(owner, 'What is it called?')
  assert.match(await uses(first.spec, 'read_work', { id: 'said-before' }), /Mevagissey text/)
  await says(first, 'It is called Mevagissey plan.')
  const again = await turnOf(owner, 'And what else?')
  assert.match(again.spec.prompt, /Mevagissey/)
  await says(again, 'Nothing else.')
  await member.patch('documents', 'said-before', { access: [] })
  const later = await turnOf(owner, 'What was that?')
  const given = [later.spec.prompt, await uses(later.spec, 'find_messages', { words: 'Mevagissey' })].map(text => text.includes('Mevagissey plan'))
  await says(later, 'I can’t tell.')
  const stays = (await historyOf(owner)).some(({ text }) => text?.includes('Mevagissey plan'))
  assert.ok(stays)
  assert.deepEqual(given, [false, false])
})

test('a private team keeps its project and issue out of the workspace owner’s bot', async () => {
  await member.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId] })
  await member.put('projects', 'launch', { id: 'launch', name: 'Lamorna launch', team: 'quiet', members: [member.accountId] })
  await member.put('issues', 'start-issue', { title: 'Lamorna issue', dueDate: '2020-01-01', status: 'todo', team: 'quiet', project: 'launch', priority: 'none', assignee: null, creator: null, labels: [] })
  const check = async (visible: boolean) => {
    const turn = await turnOf(owner, 'What work is there?')
    const found = await uses(turn.spec, 'find_work', { words: 'Lamorna' })
    for (const [id, title] of [['launch', 'Lamorna launch'], ['start-issue', 'Lamorna issue']] as const) {
      assert.equal(found.includes(title), visible)
      assert.equal((await uses(turn.spec, 'read_work', { id })).includes(title), visible)
    }
    if (!visible) assert.doesNotMatch(turn.spec.prompt, /Lamorna/)
    assert.equal(JSON.stringify(await owner.ok('GET', '/needs')).includes('Lamorna issue'), visible)
    await says(turn, 'That is all.')
  }
  await check(false)
  await member.patch('teams', 'quiet', { members: [member.accountId, owner.accountId] })
  await check(true)
})

test('a reply in progress cannot reveal a document after its author withdraws access', async () => {
  await document('withdrawn', 'Padstow', [entry(owner)])
  const turn = await turnOf(owner, 'What is the title?')
  const read = () => uses(turn.spec, 'read_work', { id: 'withdrawn' })
  assert.match(await read(), /Padstow text/)
  await turn.desk.report(turn.spec, { type: 'started' }, { type: 'text', text: 'Padstow' })
  const preview = async () => JSON.stringify(await owner.ok('GET', `/runs/${turn.spec.id}/events`))
  assert.match(await preview(), /Padstow/)
  await member.patch('documents', 'withdrawn', { access: [] })
  assert.doesNotMatch(await preview(), /Padstow/)
  assert.doesNotMatch(await read(), /Padstow/)
  await turn.desk.report(turn.spec, { type: 'done', text: 'It is Padstow plan.', files: [] })
  await settle()
  assert.ok(!(await historyOf(owner)).some(({ text }) => text?.includes('Padstow')))
})
