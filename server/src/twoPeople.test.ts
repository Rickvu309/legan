import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ask, Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, recordsOf, waitsFor, whoFinds, whoIsTold } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { platform, channels, fresh, owner, admin, member, colleague, guest, stranger } = place

const read = (who: Person) => recordsOf(place, who)
const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const listed = [{ person: colleague.accountId, role: 'Can view' }]

await owner.put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: [owner.accountId] })
await owner.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId, colleague.accountId] })

test('B1 a restricted document, one of only its owner and a draft are read by their owner and the people on their list', async t => {
  const own = { owner: member.accountId }
  await member.put('documents', 'restricted', { ...own, title: 'Alderney', body: [paragraph('Brightling')], visibility: 'Restricted', access: listed })
  await member.put('documents', 'personal', { ...own, title: 'Carrowmore', body: [paragraph('Dunmore')], visibility: 'Only you' })
  await member.put('documents', 'draft', { ...own, title: 'Eastleigh', body: [paragraph('Fernhill')], visibility: 'Workspace', draft: true })
  const shared = ['Alderney', 'Brightling']
  const unlisted = ['Carrowmore', 'Dunmore', 'Eastleigh', 'Fernhill']
  assert.deepEqual(await whoFinds([member], [...shared, ...unlisted], read), eachFinds([member], [...shared, ...unlisted]))
  assert.deepEqual(await whoFinds([colleague], shared, read), eachFinds([colleague], shared))
  assert.deepEqual(await whoFinds([stranger], [...shared, ...unlisted], read), [])
  await waitsFor(t, '2b, 2c', async () => {
    assert.deepEqual([...await whoFinds([owner, admin, guest], [...shared, ...unlisted], read), ...await whoFinds([colleague], unlisted, read)], [])
  })
})

test('B2 a document of a private team is read by the people of the team', async t => {
  const words = ['Galloway', 'Hartland']
  await member.put('documents', 'quiet-plan', { owner: member.accountId, title: 'Galloway', body: [paragraph('Hartland')], visibility: 'Quiet', team: 'quiet' })
  assert.deepEqual(await whoFinds([member, colleague], words, read), eachFinds([member, colleague], words))
  assert.deepEqual(await whoFinds([stranger], words, read), [])
  await waitsFor(t, '2b, 2c', async () => assert.deepEqual(await whoFinds([owner, admin], words, read), []))
})

test('B2 a document of an open team is read by everybody but a guest', async t => {
  const words = ['Inverness', 'Jedburgh']
  await owner.put('documents', 'studio-plan', { owner: owner.accountId, title: 'Inverness', body: [paragraph('Jedburgh')], visibility: 'Studio', team: 'studio' })
  assert.deepEqual(await whoFinds([owner, admin, member, colleague], words, read), eachFinds([owner, admin, member, colleague], words))
  assert.deepEqual(await whoFinds([stranger], words, read), [])
  await waitsFor(t, 'door 2', async () => assert.deepEqual(await whoFinds([guest], words, read), []))
})

test('B11 a kind of record without a declared reader is read by the owner of the workspace', async t => {
  const words = ['Kelmscott']
  await owner.put('kindWithoutReader', 'one', { title: 'Kelmscott' })
  assert.deepEqual(await whoFinds([owner], words, read), eachFinds([owner], words))
  assert.deepEqual(await whoFinds([stranger], words, read), [])
  await waitsFor(t, '2c', async () => assert.deepEqual(await whoFinds([admin, member, colleague, guest], words, read), []))
})

test('C1 the versions of a document are read by who may read the document now', async t => {
  const id = 'versioned'
  const words = ['Lavenham', 'Montrose']
  await member.put('documents', id, { owner: member.accountId, title: 'Versions', body: [paragraph('Start')], visibility: 'Restricted', access: listed })
  for (const word of words) {
    const rev = (await member.all('documents')).find(one => one.id === id)?.rev
    await member.ok('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: rev, title: word, body: [paragraph(word)], newVersion: true })
  }
  const { versions } = await member.ok<{ versions: Array<{ n: number }> }>('GET', `/documents/${id}/versions`)
  assert.ok(versions.length >= 2)
  const asks: Array<(id: string) => Ask> = [one => ({ path: `/documents/${one}/versions` }), ...versions.map(({ n }) => (one: string) => ({ path: `/documents/${one}/versions/${n}` }))]
  const versionsOf = async (who: Person) => {
    const answers: string[] = []
    for (const ask of asks) answers.push((await who.ask('GET', ask(id))).text)
    return answers.join('\n')
  }
  assert.deepEqual(await whoFinds([member, colleague], words, versionsOf), eachFinds([member, colleague], words))
  assert.deepEqual(await whoIsTold([stranger], id, asks), [])
  await waitsFor(t, '4a', async () => assert.deepEqual(await whoIsTold([owner, admin, guest], id, asks), []))
})

const bytes = (id: string) => ({ path: `/files/${id}` })
const text = (id: string) => ({ path: `/files/${id}/text` })

test('E3 a file on a document is read by who may read the document', async t => {
  const form = new FormData()
  form.set('file', new Blob(['Northwold'], { type: 'text/plain' }), 'Orford.txt')
  const { id } = await member.ok<{ id: string }>('POST', '/files', form)
  await member.put('documents', 'with-file', { owner: member.accountId, title: 'With a file', body: [{ id: 'b1', type: 'picture', file: id, alt: '', width: 20, height: 20 }], visibility: 'Restricted', access: listed })
  for (const who of [member, colleague]) {
    const opened = await who.ask('GET', bytes(id))
    assert.deepEqual([opened.status, opened.text], [200, 'Northwold'])
    assert.match(opened.named ?? '', /Orford/)
    assert.match((await who.ask('GET', text(id))).text, /Northwold/)
  }
  assert.deepEqual(await whoIsTold([stranger], id, [bytes, text]), [])
  await waitsFor(t, '5a', async () => assert.deepEqual(await whoIsTold([owner, admin, guest], id, [bytes, text]), []))
})

test('F8 the computer of the owner and its agent account are in the records of the owner alone', async () => {
  const computer = await standInComputer(place, owner, 'Penrith desk')
  const words = ['Penrith desk', computer.machineId, await computer.connect()]
  assert.deepEqual(await whoFinds([owner], words, read), eachFinds([owner], words))
  assert.deepEqual(await whoFinds([admin, member, colleague, guest, stranger], words, read), [])
})

test('F8 the computer of a member is in the records of the member alone', async t => {
  await standInComputer(place, member, 'Quorn desk')
  assert.deepEqual(await whoFinds([stranger], ['Quorn desk'], read), [])
  await waitsFor(t, 'door', async () => assert.deepEqual(await whoFinds([owner, admin, member, colleague, guest], ['Quorn desk'], read), eachFinds([member], ['Quorn desk'])))
})

const DAY = platform.clock.now().toISOString().slice(0, 10)
const CONVERSATION: ReadonlyArray<readonly [method: string, ask: Ask]> = [
  ['GET', { path: '/bot/history' }],
  ['GET', { path: `/bot/days/${DAY}?zone=UTC` }],
  ['POST', { path: '/bot/search', body: { words: 'Rannoch' } }],
  ['GET', { path: '/bot/export' }],
  ['GET', { path: '/bot/facts' }],
]

test('G1 the conversation of the owner is in nobody’s records and is told to the owner alone', async t => {
  await owner.ok('POST', '/channels/app/messages', { id: 'message-owner', text: 'Remember: Rannoch is blue', seen: null })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
  const heard = async (who: Person) => {
    const answers: string[] = []
    for (const [method, ask] of CONVERSATION) if ((await who.ask(method, ask)).text.includes('Rannoch is blue')) answers.push(`${who.name}: ${ask.path}`)
    return answers
  }
  assert.deepEqual(await heard(owner), CONVERSATION.map(([, { path }]) => `${owner.name}: ${path}`))
  assert.deepEqual(await heard(stranger), [])
  assert.deepEqual(await whoFinds([admin, member, colleague, guest, stranger], ['Rannoch'], read), [])
  await waitsFor(t, 'door', async () => {
    const found: string[] = []
    for (const who of [admin, member, colleague, guest]) found.push(...await heard(who))
    assert.deepEqual(found, [])
  })
})

test('H2 an issue imported as private without a project is read by the owner of the workspace', async t => {
  const words = ['Selkirk', 'Tarbert']
  await owner.put('issues', 'imported', { title: 'Selkirk', description: 'Tarbert', importedPrivate: true, project: null, status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] })
  assert.deepEqual(await whoFinds([owner], words, read), eachFinds([owner], words))
  assert.deepEqual(await whoFinds([stranger], words, read), [])
  await waitsFor(t, 'door', async () => assert.deepEqual(await whoFinds([admin, member, colleague, guest], words, read), []))
})
