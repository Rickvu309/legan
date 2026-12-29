import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { listening, type Ask, type Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, pageOf, recordsOf, waitsFor, whoFinds, whoIsTold } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { platform, channels, fresh, owner, admin, member, colleague, guest, stranger } = place

const read = (who: Person) => recordsOf(place, who)
const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const issue = (data: Record<string, unknown>) => ({ status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })
const listed = [{ person: colleague.accountId, role: 'Can view' }]

await owner.put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: [owner.accountId] })
await member.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId, colleague.accountId] })

const everyone = [owner, admin, member, colleague, guest]

async function document(who: Person, id: string, data: Record<string, unknown>): Promise<string[]> {
  const words = [`Title ${id}.`, `Text ${id}.`]
  await who.put('documents', id, { owner: who.accountId, title: words[0], body: [paragraph(words[1] ?? '')], ...data })
  return words
}

async function keeps(collection: string, id: string, data: Record<string, unknown>) {
  const results = await place.records.mutate(owner.accountId, 'browser', [{ mutationId: fresh(), collection, id, op: 'put', data }])
  assert.deepEqual(results.map(({ status }) => status), ['applied'], `${collection} ${id}`)
}

async function keptDocument(id: string, data: Record<string, unknown>): Promise<string[]> {
  const words = [`Title ${id}.`, `Text ${id}.`]
  await keeps('documents', id, { owner: member.accountId, title: words[0], body: [paragraph(words[1] ?? '')], ...data })
  return words
}

async function rewrite(who: Person, id: string, title: string, words: string) {
  const rev = (await who.all('documents')).find(one => one.id === id)?.rev
  await who.ok('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: rev, title, body: [paragraph(words)], newVersion: true })
}

async function onlyFor(t: TestContext, piece: string | null, words: readonly string[], may: readonly Person[], { control = may.filter(who => who !== guest), asked = everyone, from = read }: { control?: readonly Person[]; asked?: readonly Person[]; from?: (who: Person) => Promise<string> } = {}) {
  assert.deepEqual(await whoFinds(control, words, from), eachFinds(control, words))
  assert.deepEqual(await whoFinds([stranger], words, from), [])
  const check = async () => assert.deepEqual(await whoFinds(asked, words, from), eachFinds(asked.filter(who => may.includes(who)), words))
  if (piece) await waitsFor(t, piece, check)
  else await check()
}

test('A12 what is stored for the first person of the page belongs to the owner of the workspace', async t => {
  await owner.put('teams', 'page', { id: 'page', name: 'Page', access: 'invite', members: ['mv'] })
  const own = [
    ...await document(owner, 'page-owner', { owner: 'mv', visibility: 'Restricted' }),
    ...await document(owner, 'page-draft', { owner: 'mv', visibility: 'Workspace', draft: true }),
    ...await document(owner, 'page-team', { owner: 'mv', visibility: 'Page', team: 'page' }),
  ]
  await onlyFor(t, null, own, [owner])
})

test('A12 a document listed for the first person of the page is read by the owner of the workspace', async t => {
  await onlyFor(t, null, await document(member, 'page-listed', { visibility: 'Restricted', access: [{ person: 'mv', role: 'Can view' }] }), [owner, member])
})

test('B1 a restricted document is read by its owner and the people on its list', async t => {
  await onlyFor(t, null, await document(member, 'restricted', { visibility: 'Restricted', access: listed }), [member, colleague])
})

test('B1 a document of only its owner and a draft are read by their owner', async t => {
  const words = [...await document(member, 'personal', { visibility: 'Only you' }), ...await document(member, 'draft', { visibility: 'Workspace', draft: true })]
  await onlyFor(t, null, words, [member])
})

test('B2 a document of a private team is read by the people of the team', async t => {
  await onlyFor(t, null, await document(member, 'quiet-plan', { visibility: 'Quiet', team: 'quiet' }), [member, colleague])
})

test('B2 a document of an open team is read by everybody but a guest', async t => {
  await onlyFor(t, null, await document(owner, 'studio-plan', { visibility: 'Studio', team: 'studio' }), [owner, admin, member, colleague])
})

test('B3 a document of a private team project is read by the team', async t => {
  await member.put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'quiet', members: [admin.accountId] })
  await onlyFor(t, null, await document(member, 'launch-plan', { project: 'launch', visibility: 'Quiet' }), [member, colleague])
})

test('B3 a guest listed on a private team project still needs team access', async t => {
  await member.put('projects', 'visit', { id: 'visit', name: 'Visit', team: 'quiet', members: [guest.accountId] })
  await onlyFor(t, null, await document(member, 'visit-plan', { project: 'visit', visibility: 'Quiet' }), [member, colleague])
})

test('B4 a document of the whole workspace is read by everybody but a guest', async t => {
  await onlyFor(t, null, await document(member, 'shared-plan', { visibility: 'Workspace' }), [owner, admin, member, colleague])
})

test('B5 the list of a document adds people to those of its team', async t => {
  await onlyFor(t, null, await document(member, 'quiet-and-listed', { visibility: 'Quiet', team: 'quiet', access: [{ person: admin.accountId, role: 'Can view' }] }), [admin, member, colleague])
})

test('B5 a guest on the list of a document reads it', async t => {
  await onlyFor(t, null, await document(member, 'guest-listed', { visibility: 'Restricted', access: [{ person: guest.accountId, role: 'Can view' }] }), [member, guest])
})

test('B6 a document without an owner is read by the owner of the workspace', async t => {
  await onlyFor(t, null, await document(owner, 'without-owner', { owner: null, visibility: 'Restricted' }), [owner])
})

test('B6 a document whose place is not known is read by its owner', async t => {
  const words = [
    ...await document(member, 'no-place', {}),
    ...await document(member, 'other-place', { visibility: 'Somewhere' }),
    ...await keptDocument('gone-team', { visibility: 'Studio', team: 'gone' }),
    ...await keptDocument('gone-project', { visibility: 'Workspace', project: 'gone' }),
    ...await document(member, 'team-by-name', { visibility: 'Studio' }),
  ]
  await onlyFor(t, null, words, [member])
})

test('B7 the name of a team changes nothing about who reads its documents', async t => {
  await member.put('teams', 'north', { id: 'north', name: 'Harbour', access: 'invite', members: [member.accountId] })
  await colleague.put('teams', 'south', { id: 'south', name: 'Harbour', access: 'open', members: [colleague.accountId] })
  const words = await document(member, 'harbour-plan', { visibility: 'Harbour', team: 'north' })
  await member.put('teams', 'north', { id: 'north', name: 'Studio', access: 'invite', members: [member.accountId] })
  await onlyFor(t, null, words, [member])
})

test('B8 an older text of a document is read by who may read the document now', async () => {
  const id = 'once-shared'
  const before = await document(member, id, { visibility: 'Workspace' })
  await rewrite(member, id, 'Title now closed.', 'Text now closed.')
  await member.patch('documents', id, { visibility: 'Restricted' })
  const now = ['Title now closed.', 'Text now closed.']
  assert.deepEqual(await whoFinds([member], now, read), eachFinds([member], now))
  assert.deepEqual(await whoFinds(everyone.filter(who => who !== member), [...before, ...now], read), [])
})

test('B9 a page of a person taken off the list starts over without the document', async t => {
  const id = 'taken-back'
  const shared = { visibility: 'Restricted', access: listed }
  const words = await document(member, id, shared)
  const { goesOn } = await pageOf(colleague)
  assert.deepEqual(await whoFinds([colleague], words, read), eachFinds([colleague], words))
  const open = await listening(place, colleague, goesOn, async () => {
    await member.patch('documents', id, { access: [] })
    await document(colleague, 'after-taken-back', { visibility: 'Restricted' })
  }, 'Title after-taken-back.', true)
  const later = await listening(place, colleague, goesOn, async () => {}, 'event: ready', true)
  await waitsFor(t, '2c', async () => {
    assert.deepEqual([open, later].map(said => said.includes('event: resync')), [true, true])
    for (const word of words) assert.ok(![open, later].some(said => said.includes(word)), word)
    assert.deepEqual(await whoFinds(everyone, words, read), eachFinds([member], words))
  })
})

const ifNew = (headers: Record<string, string>) => colleague.ask('GET', { path: '/sync/snapshot', headers })

test('B10 a page with a copy from before a change of rights is sent a new one', async () => {
  const words = await document(member, 'copied', { visibility: 'Restricted', access: listed })
  const copy = await ifNew({})
  const held = { 'if-none-match': 'W/"' + JSON.parse(copy.text).seq + '"' }
  const current = await ifNew(held)
  assert.equal(current.status, 200)
  assert.equal(current.headers['etag'], undefined)
  assert.ok(words.every(word => current.text.includes(word)))
  await member.patch('documents', 'copied', { access: [] })
  const next = await ifNew(held)
  assert.deepEqual([next.status, next.headers['etag'], words.filter(word => next.text.includes(word))], [200, undefined, []])
})

const numbersOf = async (who: Person) => JSON.stringify((await who.ok<{ numbers: object }>('GET', '/sync/snapshot')).numbers)

test('B12 the counts of issues do not name a team whose issues a person may not read', async () => {
  for (const who of [stranger, member]) await who.put('issues', 'QUI-41', issue({ title: 'Counted', team: 'quiet' }))
  assert.deepEqual(await whoFinds([stranger], ['QUI'], numbersOf), eachFinds([stranger], ['QUI']))
  assert.deepEqual(await whoFinds([admin, guest], ['QUI'], numbersOf), [])
})

const pageWithout = async (who: Person) => {
  const { resume: _resume, seq, ...page } = JSON.parse((await pageOf(who)).text) as Record<string, unknown>
  return JSON.stringify(typeof seq === 'string' ? page : { seq, ...page })
}

test('B12 the page of a person is the same before and after a write they may not read', async () => {
  const before = [await pageWithout(member), await pageWithout(colleague)]
  await document(member, 'uncounted', { visibility: 'Restricted' })
  const after = [await pageWithout(member), await pageWithout(colleague)]
  assert.notEqual(after[0], before[0])
  assert.equal(after[1], before[1])
})

test('B14 a document kept from a removed project is restricted and has no team', async t => {
  const id = 'kept-plan'
  await owner.put('projects', 'ending', { id: 'ending', name: 'Ending', team: 'studio', members: [] })
  await document(member, id, { project: 'ending', visibility: 'Studio' })
  await member.ok('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'projects', id: 'ending', op: 'delete' }] })
  await waitsFor(t, '4b.1', async () => {
    const kept = (await member.all('documents')).find(one => one.id === id)?.data
    assert.deepEqual([kept?.['visibility'], kept?.['team'] ?? null, kept?.['project'] ?? null], ['Restricted', null, null])
  })
})

test('B11 a kind of record without a declared reader is read by the owner of the workspace', async t => {
  await owner.put('kindWithoutReader', 'one', { title: 'Kelmscott' })
  await onlyFor(t, '2c', ['Kelmscott'], [owner])
})

test('C1 the versions of a document are read by who may read the document now', async () => {
  const id = 'versioned'
  const words = ['Lavenham', 'Montrose']
  await member.put('documents', id, { owner: member.accountId, title: 'Versions', body: [paragraph('Start')], visibility: 'Restricted', access: listed })
  for (const word of words) await rewrite(member, id, word, word)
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
  assert.deepEqual(await whoIsTold([owner, admin, guest], id, asks), [])
})

test('C2 the versions of a deleted document are told to nobody', async () => {
  const id = 'deleted'
  await document(member, id, { visibility: 'Restricted', access: listed })
  const asks = [(one: string) => ({ path: `/documents/${one}/versions` }), (one: string) => ({ path: `/documents/${one}/versions/1` })]
  await rewrite(member, id, 'Kept', 'Kept')
  for (const ask of asks) assert.equal((await member.ask('GET', ask(id))).status, 200)
  await member.ok('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'documents', id, op: 'delete' }] })
  assert.deepEqual(await whoIsTold([stranger], id, asks), [])
  assert.deepEqual(await whoIsTold(everyone, id, asks), [])
})

const bytes = (id: string) => ({ path: `/files/${id}` })
const text = (id: string) => ({ path: `/files/${id}/text` })

async function upload(who: Person, name: string, words: string): Promise<string> {
  const form = new FormData()
  form.set('file', new Blob([words], { type: 'text/plain' }), name)
  return (await who.ok<{ id: string }>('POST', '/files', form)).id
}

const holding = (file: string) => ({ body: [{ id: 'b1', type: 'picture', file, alt: '', width: 20, height: 20 }] })

test('E1 a file that is on nothing yet is read by who sent it', async () => {
  const id = await upload(member, 'alone.txt', 'Alone')
  assert.equal((await member.ask('GET', bytes(id))).text, 'Alone')
  assert.deepEqual(await whoIsTold([stranger], id, [bytes, text]), [])
  assert.deepEqual(await whoIsTold([owner, admin, colleague, guest], id, [bytes, text]), [])
})

test('E2 a file on two documents is read by who reads one of them, and by nobody when both are deleted', async () => {
  const id = await upload(member, 'twice.txt', 'Twice')
  await document(member, 'holds-one', { ...holding(id), visibility: 'Restricted' })
  await document(member, 'holds-two', { ...holding(id), visibility: 'Restricted', access: listed })
  const opens = async () => {
    const people: Person[] = []
    for (const who of everyone) if ((await who.ask('GET', bytes(id))).status === 200) people.push(who)
    return people.map(({ name }) => name)
  }
  assert.deepEqual(await opens(), [member.name, colleague.name])
  await member.ok('POST', '/sync/mutations', { mutations: ['holds-one', 'holds-two'].map(held => ({ mutationId: fresh(), collection: 'documents', id: held, op: 'delete' })) })
  assert.deepEqual(await opens(), [])
})

test('E3 a file on a document is read by who may read the document', async () => {
  const id = await upload(member, 'Orford.txt', 'Northwold')
  await member.put('documents', 'with-file', { owner: member.accountId, title: 'With a file', ...holding(id), visibility: 'Restricted', access: listed })
  for (const who of [member, colleague]) {
    const opened = await who.ask('GET', bytes(id))
    assert.deepEqual([opened.status, opened.text], [200, 'Northwold'])
    assert.match(opened.named ?? '', /Orford/)
    assert.match((await who.ask('GET', text(id))).text, /Northwold/)
  }
  assert.deepEqual(await whoIsTold([stranger], id, [bytes, text]), [])
  assert.deepEqual(await whoIsTold([owner, admin, guest], id, [bytes, text]), [])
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
const CONVERSATION: ReadonlyArray<readonly [method: string, ask: Ask, told: RegExp]> = [
  ['GET', { path: '/bot/history' }, /Rannoch is blue/],
  ['GET', { path: `/bot/days/${DAY}?zone=UTC` }, /"messages":[1-9]/],
  ['POST', { path: '/bot/search', body: { words: 'Rannoch' } }, /Rannoch is blue/],
  ['GET', { path: '/bot/export' }, /Rannoch is blue/],
  ['GET', { path: '/bot/facts' }, /Rannoch is blue/],
]

test('G1 the conversation of the owner is in nobody’s records and is told to the owner alone', async t => {
  await owner.ok('POST', '/channels/app/messages', { id: 'message-owner', text: 'Remember: Rannoch is blue', seen: null })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
  const heard = async (who: Person) => {
    const answers: string[] = []
    for (const [method, ask, told] of CONVERSATION) if (told.test((await who.ask(method, ask)).text)) answers.push(`${who.name}: ${ask.path}`)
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

test('H1 templates and house rules are read by everybody in the workspace', async t => {
  const words = ['documentTemplates', 'documentGuidelines', 'deckTemplates'].map(collection => `Name ${collection}.`)
  for (const word of words) await owner.put(word.slice(5, -1), 'house', { name: word })
  await onlyFor(t, '2b, 2c', words, [owner, admin, member, colleague], { control: [owner], asked: [owner, admin, member, colleague] })
})

test('H1 a guest reads the templates and house rules', async t => {
  await owner.put('documentGuidelines', 'visitors', { name: 'Name visitors.' })
  await onlyFor(t, 'door 2', ['Name visitors.'], everyone, { control: [owner] })
})

test('H2 an issue imported as private without a project is read by the owner of the workspace', async t => {
  await owner.put('issues', 'imported', issue({ title: 'Selkirk', description: 'Tarbert', importedPrivate: true }))
  await onlyFor(t, null, ['Selkirk', 'Tarbert'], [owner])
})

test('H3 a line of activity about a document is read by who reads the document', async t => {
  await owner.put('issues', 'talked-about', issue({ title: 'Talked about' }))
  await document(member, 'named-plan', { visibility: 'Restricted', access: listed })
  await keeps('activity', 'line', { kind: 'event', who: member.accountId, issue: 'talked-about', text: 'Ullapool', document: 'named-plan' })
  await onlyFor(t, '2c with sources', ['Ullapool'], [member, colleague], { control: [] })
})

test('H6 the settings, sidebar, recent pages, favorites, views and drafts of the owner are read by the owner', async () => {
  const names = ['sidebar', 'recents', 'favorites', 'issuesList']
  const words = [...names, 'settings', 'draft'].map(name => `Own ${name}.`)
  for (const name of names) await owner.put('storeValues', name, { value: [`Own ${name}.`] })
  await owner.put('storeValues', 'settings', { value: { username: 'Own settings.' } })
  await owner.put('drafts', 'own', { value: { text: 'Own draft.' } })
  assert.deepEqual(await whoFinds([...everyone, stranger], words, read), eachFinds([owner], words))
})

test('H6 pins and saved views follow their own sharing rules', async t => {
  await owner.put('storeValues', 'pins', { value: ['Own pins.'] })
  await owner.put('savedViews', 'own', { name: 'Own view.' })
  await onlyFor(t, '2b, 2c', ['Own pins.', 'Own view.'], [owner])
})

test('H7 issues, teams, projects and labels are read by everybody but a guest', async t => {
  await owner.put('issues', 'ordinary', issue({ title: 'Plain issue.', team: 'studio' }))
  await owner.put('teams', 'ordinary', { id: 'ordinary', name: 'Plain team.', access: 'open', members: [owner.accountId] })
  await owner.put('projects', 'ordinary', { id: 'ordinary', name: 'Plain project.', team: 'studio', members: [] })
  await owner.put('labels', 'ordinary', { name: 'Plain label.' })
  await onlyFor(t, null, ['Plain issue.', 'Plain team.', 'Plain project.', 'Plain label.'], [owner, admin, member, colleague], { control: [owner] })
})

test('H8 the issues of a private team are read by the people of the team', async t => {
  await member.put('issues', 'quiet-issue', issue({ title: 'Quiet issue.', team: 'quiet' }))
  await onlyFor(t, null, ['Quiet issue.'], [member, colleague], { control: [] })
})

test('H9 a guest reads their projects and the issues in them, and nothing of a project they left', async () => {
  await owner.put('projects', 'guided', { id: 'guided', name: 'Guided project.', team: 'studio', members: [guest.accountId] })
  await owner.put('issues', 'guided', issue({ title: 'Guided issue.', team: 'studio', project: 'guided' }))
  await owner.put('issues', 'beside', issue({ title: 'Beside issue.', team: 'studio' }))
  const words = ['Guided project.', 'Guided issue.', 'Beside issue.']
  assert.deepEqual(await whoFinds([owner], words, read), eachFinds([owner], words))
  assert.deepEqual(await whoFinds([guest], words, read), eachFinds([guest], words.slice(0, 2)))
  await owner.put('projects', 'guided', { id: 'guided', name: 'Guided project.', team: 'studio', members: [] })
  assert.deepEqual(await whoFinds([guest], words, read), [])
})

test('H10 an issue of a private team stays with the team in a project of other people', async t => {
  await owner.put('projects', 'mixed', { id: 'mixed', name: 'Mixed', team: 'studio', members: [admin.accountId] })
  await member.put('issues', 'mixed-issue', issue({ title: 'Mixed issue.', team: 'quiet', project: 'mixed' }))
  await onlyFor(t, null, ['Mixed issue.'], [member, colleague], { control: [] })
})

const settingsOf = async (who: Person) => (await who.all('storeValues')).find(({ id }) => id === 'settings')?.data ?? null

test('H11 each person has settings of their own', async () => {
  const own = { value: { username: 'Username owner.' } }
  const theirs = { value: { username: 'Username member.' } }
  await owner.put('storeValues', 'settings', own)
  assert.equal(await settingsOf(member), null)
  await member.put('storeValues', 'settings', theirs)
  assert.deepEqual(await settingsOf(owner), own)
  const saved = await settingsOf(member)
  assert.ok(saved)
  assert.equal((saved['value'] as typeof theirs.value).username, theirs.value.username)
  await owner.put('storeValues', 'settings', own)
  assert.deepEqual(await settingsOf(member), saved)
})

test('H11 only the Owner may enable the factory', async () => {
  for (const who of everyone) {
    const state = await who.ok<{ mayEnable: boolean }>('GET', '/factory')
    assert.equal(state.mayEnable, who === owner, who.name)
  }
})

test('H13 the inbox of a person is read by that person', async t => {
  await waitsFor(t, 'move to main with run sources', async () => {
    await member.put('inbox', 'notice', { issue: null, who: member.accountId, kind: 'mention', line: 'Whithorn', read: false, archived: false, snoozed: null })
    assert.deepEqual(await whoFinds([...everyone, stranger], ['Whithorn'], read), eachFinds([member], ['Whithorn']))
  })
})

for (const opens of [false, true]) {
  const direction = opens ? 'opens' : 'closes'
  for (const reconnect of [false, true]) {
    const page = reconnect ? 'a page reconnecting with its earlier cursor' : 'an open page'
    test(`when a document ${direction}, ${page} reads the new list`, async () => {
      const id = direction + (reconnect ? '-again' : '-live')
      const words = await document(member, id, { visibility: 'Restricted', access: opens ? [] : listed })
      const before = await pageOf(colleague)
      const change = async () => {
        await member.patch('documents', id, { access: opens ? listed : [] })
        await document(colleague, id + '-next', { visibility: 'Restricted' })
      }
      if (reconnect) await change()
      const said = await listening(place, colleague, before.goesOn, reconnect ? async () => {} : change, reconnect ? 'event: ready' : 'Title ' + id + '-next.', true)
      const after = await pageOf(colleague)
      assert.match(said, /event: resync/)
      assert.deepEqual(words.filter(word => said.includes(word)), [])
      assert.deepEqual(words.filter(word => before.text.includes(word)), opens ? [] : words)
      assert.deepEqual(words.filter(word => after.text.includes(word)), opens ? words : [])
    })
  }
}

test('a saved answer belongs to the person who read it', async () => {
  const words = await document(member, 'saved-answer', { visibility: 'Only you' })
  const copy = await member.ask('GET', { path: '/sync/snapshot' })
  assert.equal(copy.status, 200)
  assert.ok(words.every(word => copy.text.includes(word)))
  const held = { 'if-none-match': '*' }
  const same = await member.ask('GET', { path: '/sync/snapshot', headers: held })
  assert.equal(same.status, 200)
  assert.ok(words.every(word => same.text.includes(word)))
  for (const answer of [copy, same]) assert.equal(answer.headers['etag'], undefined)
  const other = await ifNew(held)
  assert.equal(other.status, 200)
  assert.equal(other.headers['etag'], undefined)
  assert.deepEqual(words.filter(word => other.text.includes(word)), [])
})

test('an inbox entry without a source is absent from the snapshot and the stream', async () => {
  const { goesOn } = await pageOf(member)
  const said = await listening(place, member, goesOn, async () => {
    await member.put('inbox', 'unbound', { issue: null, who: member.accountId, kind: 'mention', line: 'Kilmory', read: false, archived: false, snoozed: null })
    await document(member, 'after-inbox', { visibility: 'Only you' })
  }, 'Title after-inbox.')
  const { text: snapshot } = await pageOf(member)
  for (const answer of [said, snapshot]) {
    assert.match(answer, /Title after-inbox\./)
    assert.doesNotMatch(answer, /Kilmory/)
  }
})

test('a conditional request sees a change of role between reads of the same records', async () => {
  const words = await document(member, 'same-revision', { visibility: 'Workspace' })
  const before = await ifNew({})
  assert.ok(words.every(word => before.text.includes(word)))
  const held = { 'if-none-match': 'W/"' + JSON.parse(before.text).seq + '"' }
  await place.members.setRole(colleague.accountId, 'Guest')
  try {
    const next = await ifNew(held)
    assert.equal(next.status, 200)
    assert.equal(next.headers['etag'], undefined)
    assert.deepEqual(words.filter(word => next.text.includes(word)), [])
  } finally {
    await place.members.setRole(colleague.accountId, 'Member')
  }
})

test('the visible change after private work has only its own event and a text cursor', async () => {
  const before = await pageOf(colleague)
  const seq = JSON.parse(before.text).seq
  const said = await listening(place, colleague, before.goesOn, async () => {
    await document(member, 'only-mine', { visibility: 'Only you' })
    await document(member, 'next-shared', { visibility: 'Workspace' })
  }, 'Title next-shared.')
  const events = said.split('\n\n').filter(block => block.includes('event: change'))
  assert.equal(events.length, 1)
  assert.doesNotMatch(said, /only-mine/)
  assert.equal(typeof seq, 'string')
  for (const block of said.split('\n\n').filter(part => /event: (change|ready)/.test(part))) {
    const cursor = JSON.parse(block.split('data: ')[1]!).seq
    assert.equal(typeof cursor, 'string')
    assert.equal(cursor.length, seq.length)
    if (block.includes('event: change')) assert.equal(block.split('\n')[0], 'id: ' + cursor)
  }
})

test('an item outside the reader’s team does not advance a visible prefix', async () => {
  await owner.put('teams', 'prefix', { id: 'prefix', name: 'Public', key: 'PUB', access: 'open', members: [owner.accountId] })
  await member.put('issues', 'PUB-5', issue({ title: 'Shown', team: 'prefix' }))
  const before = await numbersOf(admin)
  assert.equal(JSON.parse(before).PUB, 5)
  await member.put('issues', 'PUB-99', issue({ title: 'Private', team: 'quiet' }))
  assert.equal(await numbersOf(admin), before)
})

test('a shared write and its duplicate give the record without a sequence', async () => {
  for (const who of [owner, admin, member]) {
    const id = fresh()
    const mutations = [{ mutationId: fresh(), op: 'put', collection: 'issues', id, data: issue({ title: 'Note' }) }]
    const post = async () => (await who.ok<{ results: Record<string, unknown>[] }>('POST', '/sync/mutations', { mutations })).results[0]!
    const first = await post()
    const again = await post()
    assert.equal(first['status'], 'applied')
    assert.equal(again['status'], 'duplicate')
    assert.deepEqual(again['first'], { status: 'applied', record: first['record'] })
    assert.ok(!Object.hasOwn(first, 'seq'))
  }
})

test('a membership change can wake an open stream without a record change', async () => {
  const before = await pageOf(colleague)
  const another = await pageOf(colleague)
  assert.notEqual(before.goesOn, another.goesOn)
  const stop = new AbortController()
  const response = await place.app.request('/api' + before.goesOn, { headers: colleague.headers, signal: stop.signal })
  assert.equal(response.status, 200)
  const stream = response.body!.getReader()
  const decoder = new TextDecoder()
  const timer = setTimeout(() => stop.abort(), 10_000)
  let said = ''
  const until = async (event: string) => {
    while (!said.includes('event: ' + event)) {
      const part = await stream.read()
      assert.ok(!part.done, said)
      said += decoder.decode(part.value)
    }
  }
  try {
    await until('ready')
    await place.members.setRole(colleague.accountId, 'Guest')
    await platform.db.tx(tx => place.records.wakeReaders(tx, owner.accountId))
    await until('resync')
    assert.doesNotMatch(said, /event: change/)
  } finally {
    clearTimeout(timer)
    stop.abort()
    await stream.cancel()
    await place.members.setRole(colleague.accountId, 'Member')
  }
})
