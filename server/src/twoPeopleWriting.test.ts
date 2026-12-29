import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { asForNobody, type Ask, type Person } from './testing/addresses.ts'
import { eachFinds, oneWorkspace, recordsOf, waitsFor, whoFinds } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { fresh, owner, admin, member, colleague, guest, stranger } = place

type Data = Record<string, unknown>
type Try = readonly [name: string, method: string, ask: (id: string, rev: number) => Ask]

const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const entry = (who: Person, role: 'Owner' | 'Can edit' | 'Can view') => ({ person: who.accountId, role })
const mutation = (collection: string, op: 'put' | 'patch' | 'delete', data?: Data, more: Data = {}) => (id: string): Ask => ({ path: '/sync/mutations', body: { mutations: [{ mutationId: fresh(), collection, id, op, ...(data && { data }), ...more }] } })
const written = (words: string) => ({ title: words, body: [paragraph(words)] })
const patches = (collection: string, name: string, data: Data): Try => [name, 'POST', mutation(collection, 'patch', data)]

async function stored(who: Person, collection: string, id: string) {
  const found = (await who.all(collection)).find(one => one.id === id)
  assert.ok(found, `${who.name} finds no ${collection} ${id}`)
  return found
}

async function document(who: Person, id: string, data: Data): Promise<string[]> {
  const words = [`Title ${id}.`, `Text ${id}.`]
  await who.put('documents', id, { owner: who.accountId, title: words[0], body: [paragraph(words[1] ?? '')], ...data })
  const { rev } = await stored(who, 'documents', id)
  await who.ok('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: rev, title: words[0], body: [paragraph(words[1] ?? '')], newVersion: true })
  return words
}

async function whatChanges(who: Person, reader: Person, collection: string, id: string, tries: readonly Try[]): Promise<string[]> {
  const changed: string[] = []
  const now = async () => ({ record: (await reader.all(collection)).find(one => one.id === id), versions: collection === 'documents' ? (await reader.ask('GET', { path: `/documents/${id}/versions` })).text : null })
  for (const [name, method, ask] of tries) {
    const before = await now()
    const { status, text } = await who.ask(method, ask(id, before.record?.rev ?? 0))
    assert.ok(status < 500, `${name} answered ${status}: ${text}`)
    if (JSON.stringify(await now()) !== JSON.stringify(before)) changed.push(`${who.name}: ${name}`)
  }
  return changed
}

const WRITES: readonly Try[] = [
  patches('documents', 'changes the record', { title: 'Changed record' }),
  ['saves', 'POST', (id, rev) => ({ path: `/documents/${id}/save`, body: { requestId: fresh(), baseRev: rev, ...written('Changed by a save') } })],
  ['saves from an old text', 'POST', id => ({ path: `/documents/${id}/save`, body: { requestId: fresh(), baseRev: 1, ...written('Changed from an old text') } })],
  ['restores a version', 'POST', id => ({ path: `/documents/${id}/versions/1/restore`, body: { requestId: fresh() } })],
]
const DELETES: Try = ['deletes', 'POST', mutation('documents', 'delete')]

async function changesNothing(t: TestContext, piece: string, people: readonly Person[], reader: Person, collection: string, id: string, tries: readonly Try[]) {
  await waitsFor(t, piece, async () => {
    const changed: string[] = []
    for (const who of people) changed.push(...await whatChanges(who, reader, collection, id, tries))
    assert.deepEqual(changed, [])
  })
}

test('D1 a person who can view a document changes nothing in it', async t => {
  const id = 'to-view'
  await document(member, id, { visibility: 'Restricted', access: [entry(colleague, 'Can view')] })
  assert.deepEqual(await whatChanges(member, member, 'documents', id, WRITES.slice(0, 2)), WRITES.slice(0, 2).map(([name]) => `${member.name}: ${name}`))
  await changesNothing(t, '3a, 4a', [colleague], member, 'documents', id, WRITES)
})

test('D2 a write to a closed document is answered like one to a document that does not exist', async t => {
  const asks: readonly Try[] = [...WRITES, ['saves a form that is not whole', 'POST', one => ({ path: `/documents/${one}/save`, body: { requestId: fresh() } })], DELETES]
  const told = async (who: Person) => {
    const id = `closed-to-${who.name}`
    await document(member, id, { visibility: 'Restricted' })
    const differs: string[] = []
    for (const [name, method, ask] of asks) {
      const { theirs, none } = await asForNobody(who, id, one => ask(one, 1), method)
      if (JSON.stringify(theirs) !== JSON.stringify(none)) differs.push(`${who.name}: ${name} answered ${theirs.status} ${theirs.text.slice(0, 80)}, not ${none.status} ${none.text.slice(0, 80)}`)
    }
    return differs
  }
  assert.deepEqual(await told(stranger), [])
  assert.deepEqual(await whatChanges(member, member, 'documents', `closed-to-${stranger.name}`, WRITES.slice(1, 2)), [`${member.name}: saves`])
  await waitsFor(t, '3a', async () => assert.deepEqual([...await told(admin), ...await told(owner), ...await told(guest)], []))
})

test('D3 a person who can edit a document adds people who can edit at most', async t => {
  const id = 'to-edit'
  const editor = entry(colleague, 'Can edit')
  await document(member, id, { visibility: 'Restricted', access: [editor] })
  const lists: readonly Try[] = [
    patches('documents', 'makes themselves owner on the list', { access: [entry(colleague, 'Owner')] }),
    patches('documents', 'adds an owner', { access: [editor, entry(admin, 'Owner')] }),
  ]
  const adds = patches('documents', 'adds a person who can edit', { access: [editor, entry(admin, 'Can edit')] })
  await waitsFor(t, '3a', async () => {
    assert.deepEqual(await whatChanges(colleague, member, 'documents', id, lists), [])
    assert.deepEqual(await whatChanges(colleague, member, 'documents', id, [adds]), [`${colleague.name}: ${adds[0]}`])
  })
})

test('D3 a guest who can edit a document adds nobody', async t => {
  const id = 'guest-edits'
  const editor = entry(guest, 'Can edit')
  await document(member, id, { visibility: 'Restricted', access: [editor] })
  await changesNothing(t, 'door 2', [guest], member, 'documents', id, [patches('documents', 'adds a person', { access: [editor, entry(admin, 'Can view')] })])
})

test('D4 only the owner of a document removes and lowers people, hands it over, moves and deletes it', async t => {
  const id = 'owned'
  const list = [entry(colleague, 'Can edit'), entry(admin, 'Can edit')]
  await document(member, id, { visibility: 'Restricted', access: list })
  const tries: readonly Try[] = [
    patches('documents', 'removes a person', { access: [entry(colleague, 'Can edit')] }),
    patches('documents', 'lowers a person', { access: [entry(colleague, 'Can edit'), entry(admin, 'Can view')] }),
    patches('documents', 'hands it over', { owner: colleague.accountId }),
    patches('documents', 'opens it to the workspace', { visibility: 'Workspace' }),
    patches('documents', 'moves it to a team', { team: 'studio' }),
    patches('documents', 'moves it to a project', { project: 'launch' }),
    DELETES,
  ]
  await changesNothing(t, '3a', [colleague], member, 'documents', id, tries)
})

test('D5 of two changes to one person at the same moment the smaller right stays, in both orders', async t => {
  const before = [entry(colleague, 'Can edit')]
  const ends: unknown[] = []
  for (const [name, one, other] of [['removed', [], [entry(colleague, 'Can view')]], ['lowered', [entry(colleague, 'Can view')], [entry(colleague, 'Owner')]]] as const) {
    for (const order of [[one, other], [other, one]]) {
      const id = `${name}-${ends.length}`
      await document(member, id, { visibility: 'Restricted', access: before })
      const { rev } = await stored(member, 'documents', id)
      for (const access of order) await member.ask('POST', mutation('documents', 'patch', { access }, { baseRev: rev, from: { access: before } })(id))
      ends.push((await stored(member, 'documents', id)).data['access'])
    }
  }
  await waitsFor(t, '3a', async () => assert.deepEqual(ends, [[], [], [entry(colleague, 'Can view')], [entry(colleague, 'Can view')]]))
})

test('D6 a write under the key of another person’s write is told nothing of it', async t => {
  const words = await document(member, 'keyed', { visibility: 'Restricted' })
  await document(colleague, 'own-keyed', { visibility: 'Restricted' })
  const sends = { mutationId: 'key-of-a-change', collection: 'documents', id: 'keyed', op: 'patch', data: { description: 'Zennor' } }
  await member.ok('POST', '/sync/mutations', { mutations: [sends] })
  const { rev } = await stored(member, 'documents', 'keyed')
  const save = { requestId: 'key-of-a-save', baseRev: rev, title: words[0], body: [paragraph('Yarrow')], newVersion: true }
  await member.ok('POST', '/documents/keyed/save', save)
  const again = await member.ask('POST', { path: '/sync/mutations', body: { mutations: [sends] } })
  assert.match(again.text, /Zennor/)
  const answers = [
    await colleague.ask('POST', { path: '/sync/mutations', body: { mutations: [{ ...sends, id: 'own-keyed', data: { description: 'Other' } }] } }),
    await colleague.ask('POST', { path: '/documents/keyed/save', body: save }),
    await colleague.ask('POST', { path: '/documents/own-keyed/save', body: { ...save, body: [paragraph('Other')] } }),
  ]
  await waitsFor(t, '3a', async () => assert.deepEqual(answers.map(({ text }) => ['Zennor', 'Yarrow', ...words].filter(word => text.includes(word))), [[], [], []]))
})

const send = async (who: Person, words: string) => {
  const form = new FormData()
  form.set('file', new Blob([words], { type: 'text/plain' }), `${words}.txt`)
  return who.ok<{ id: string; name: string }>('POST', '/files', form, { 'idempotency-key': 'key-of-a-file' })
}

test('D6 a file sent under the key of another person’s file is a file of its own', async () => {
  const theirs = await send(member, 'Whitby')
  assert.deepEqual(await send(member, 'Whitby'), theirs)
  const own = await send(colleague, 'Other')
  assert.notEqual(own.id, theirs.id)
  assert.equal(own.name, 'Other.txt')
  assert.deepEqual(await send(colleague, 'Other'), own)
  const { rows } = await place.platform.db.query<{ id: string; uploader: string }>('select id, uploader from files_files where id = any($1)', [[theirs.id, own.id]])
  assert.deepEqual(new Map(rows.map(row => [row.id, row.uploader])), new Map([[theirs.id, member.accountId], [own.id, colleague.accountId]]))
})

test('D12 a write is answered without the record of a closed document', async t => {
  const words = await document(member, 'closed-answer', { visibility: 'Restricted' })
  const asks = [mutation('documents', 'put', written('Mine'), { baseRev: 0 }), mutation('documents', 'patch', { title: 'Mine' }, { baseRev: 1, from: { title: 'Older' } }), mutation('documents', 'patch', { description: 'Mine' })]
  const answersOf = async (who: Person) => {
    const answers: string[] = []
    for (const ask of asks) answers.push((await who.ask('POST', ask('closed-answer'))).text)
    return answers.join('\n')
  }
  assert.deepEqual(await whoFinds([stranger], words, answersOf), [])
  const conflict = await member.ask('POST', (asks[0] ?? assert.fail())('closed-answer'))
  assert.match(conflict.text, /Text closed-answer\./)
  await waitsFor(t, '3a', async () => assert.deepEqual(await whoFinds([owner, admin, colleague, guest], words, answersOf), []))
})

const read = (who: Person) => recordsOf(place, who)

test('D8 an email address on the list of a document opens it for nobody', async t => {
  const words = await document(member, 'by-mail', { visibility: 'Restricted', access: [{ email: 'admin@kestrel.example', role: 'Can view' }] })
  assert.deepEqual(await whoFinds([member], words, read), eachFinds([member], words))
  await waitsFor(t, '3a, door', async () => assert.deepEqual(await whoFinds([admin], words, read), []))
})

test('D9 a deleted document that is made again keeps who may read it', async t => {
  const id = 'made-again'
  const access = [entry(colleague, 'Can view')]
  await document(member, id, { visibility: 'Restricted', access })
  await member.ok('POST', '/sync/mutations', mutation('documents', 'delete')(id).body)
  await member.put('documents', id, { owner: member.accountId, visibility: 'Workspace', ...written('Again') })
  const { data } = await stored(member, 'documents', id)
  await waitsFor(t, '3a', async () => assert.deepEqual([data['visibility'], data['access']], ['Restricted', access]))
})

await owner.put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: [owner.accountId] })
await owner.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId] })
await owner.put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'quiet', members: [member.accountId] })
for (const [who, role] of [[owner, 'Owner'], [admin, 'Admin'], [member, 'Member'], [colleague, 'Member'], [guest, 'Guest']] as const) await owner.put('people', who.accountId, { id: who.accountId, name: who.name, role })

const adds = (who: Person): Try => patches('teams', 'adds themselves to the team', { members: [member.accountId, who.accountId] })

test('D10 a member and an admin do not add themselves to a private team or its project, and do not open the team', async t => {
  await waitsFor(t, '3b', async () => {
    const changed: string[] = []
    for (const who of [admin, colleague, guest]) {
      changed.push(...await whatChanges(who, owner, 'teams', 'quiet', [adds(who), patches('teams', 'opens the team', { access: 'open' })]))
      changed.push(...await whatChanges(who, owner, 'projects', 'launch', [patches('projects', 'adds themselves to the project', { members: [member.accountId, who.accountId] })]))
      await owner.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId] })
    }
    assert.deepEqual(changed, [])
  })
})

test('H14 an admin manages people and open teams, and makes nobody an owner', async t => {
  assert.deepEqual(await whatChanges(owner, owner, 'teams', 'studio', [patches('teams', 'renames the open team', { name: 'Atelier' })]), [`${owner.name}: renames the open team`])
  await waitsFor(t, 'W2', async () => {
    const addsOne = patches('teams', 'adds a person to the open team', { members: [owner.accountId, colleague.accountId] })
    assert.deepEqual(await whatChanges(admin, owner, 'teams', 'studio', [addsOne]), [`${admin.name}: ${addsOne[0]}`])
    const raises = patches('people', 'makes somebody an owner', { role: 'Owner' })
    assert.deepEqual([
      ...await whatChanges(admin, owner, 'people', admin.accountId, [raises]),
      ...await whatChanges(admin, owner, 'people', colleague.accountId, [raises]),
      ...await whatChanges(admin, owner, 'people', owner.accountId, [patches('people', 'lowers the owner', { role: 'Member' })]),
    ], [])
  })
})

test('H15 a member and a guest change no role, no other person and no access of a team', async t => {
  await waitsFor(t, 'W2', async () => {
    const changed: string[] = []
    for (const who of [member, guest]) {
      const other = `other-of-${who.name}`
      await owner.put('people', other, { id: other, name: other, role: 'Member' })
      changed.push(...await whatChanges(who, owner, 'people', who.accountId, [patches('people', 'raises themselves', { role: 'Admin' })]))
      changed.push(...await whatChanges(who, owner, 'people', other, [patches('people', 'changes another person', { name: 'Renamed' }), ['removes another person', 'POST', mutation('people', 'delete')]]))
      changed.push(...await whatChanges(who, owner, 'teams', 'studio', [patches('teams', 'closes the open team', { access: 'invite' })]))
    }
    assert.deepEqual(changed, [])
  })
})
