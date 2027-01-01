import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import type { Mutation } from './modules/workspace/index.ts'
import type { RunSpec } from './modules/machines/index.ts'
import { ownedBy } from './modules/machines/testing/install.ts'
import { startModules, type MachineId, type RunId } from './platform/index.ts'
import { eraseAccount, testPlatform } from './platform/testing/index.ts'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, whoFinds } from './testing/twoPeople.ts'

type Data = Record<string, unknown>

const place = await oneWorkspace()
const { platform, runs, records, members, fresh, owner, admin, member, colleague, guest, stranger } = place
const everyone = [owner, admin, member, colleague, guest]
const inOpenTeam = [owner, admin, member, colleague]
const ONLY_THEM = { visibility: 'Only you', team: null, project: null }
const IN_LAUNCH = { visibility: 'Studio', team: 'open', project: 'launch' }
const DONE = { type: 'done', text: 'Done.', files: [] }

async function seedIssue(id: string, data: Data) {
  const issue = {
    title: 'Record of the call', description: '', status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [],
    due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: false, createdAt: platform.clock.now().toISOString(), outside: false, ...data,
  }
  const result = await records.createIssue(owner.accountId, 'server:documents', { mutationId: `documents:${fresh()}`, id, issue })
  assert.equal(result.status, 'applied')
}

const readerOf = ({ accountId: person }: Person) => ({ workspace: owner.accountId, person })
const readsDocuments = async (who: Person) => JSON.stringify(await records.list(readerOf(who), 'documents'))
const names = new Map(everyone.map(({ accountId, name }) => [accountId as string, name]))

async function source(id: string, data: Data, who = member): Promise<string> {
  await who.put('documents', id, { owner: who.accountId, title: 'Notes', body: [{ id: 'b1', type: 'p', text: `Text of ${id}` }], ...data })
  return id
}

async function change(who: Person, id: string, data: Data | null): Promise<void> {
  const { results: [result] } = await who.ok<{ results: Array<{ status: string }> }>('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection: 'documents', id, op: data ? 'patch' : 'delete', ...(data && { data, baseRev: (await records.get(owner.accountId, 'documents', id))?.rev }) }] })
  assert.equal(result?.status, 'applied')
}

await owner.put('teams', 'open', { id: 'open', name: 'Studio', access: 'open', members: [owner.accountId] })
await member.put('teams', 'closed', { id: 'closed', name: 'Quiet', access: 'invite', members: [member.accountId, admin.accountId] })
await member.put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'open', members: [member.accountId] })
await member.put('projects', 'quiet-launch', { id: 'quiet-launch', name: 'Quiet launch', team: 'closed', members: [member.accountId] })
await seedIssue('nobody', {})
await seedIssue('mine', { creator: member.accountId })
await seedIssue('of-colleague', { creator: owner.accountId, assignee: colleague.accountId })
await seedIssue('in-open-team', { creator: member.accountId, team: 'open' })
const restricted = await source('restricted', { visibility: 'Restricted', access: [{ person: colleague.accountId, role: 'Can view' }] })
const shared = await source('shared', { visibility: 'Studio', team: 'open' })

const deskFor = async (who: Person) => {
  const desk = await standInComputer(place, who, `${who.name} desk`)
  await ownedBy(platform.db, desk.machineId as MachineId, who.accountId)
  return desk
}
const desks = new Map([[member, await deskFor(member)], [colleague, await deskFor(colleague)]])
const deskOf = (who: Person) => desks.get(who) ?? assert.fail(`${who.name} has no computer`)

async function begins(who: Person, asked: Data): Promise<RunSpec> {
  const { run } = await who.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Write the record', agent: 'claude', model: 'haiku', machineId: deskOf(who).machineId, ...asked })
  return takes(who, run.id)
}

async function takes(who: Person, id: string): Promise<RunSpec> {
  const spec = await deskOf(who).next(one => one.id === id)
  await deskOf(who).report(spec, { type: 'started' })
  return spec
}

async function submitDocument(who: Person, spec: RunSpec, word: string): Promise<string> {
  const file = await deskOf(who).upload(spec, 'report.md', `# Record\n\n${word}.\n`)
  await deskOf(who).submit(spec, { type: 'done', text: 'Written.', files: [file] })
  return `doc-${spec.id}`
}

async function ends(who: Person, spec: RunSpec, word: string): Promise<string> {
  const id = await submitDocument(who, spec, word)
  await platform.outbox.drain()
  return id
}

async function stored(id: string) {
  const record = await records.get<string>(owner.accountId, 'documents', id)
  assert.ok(record?.data, id)
  const { owner: holder, createdBy, visibility, team = null, project = null, access } = record.data
  return { rev: record.rev, text: JSON.stringify(record.data), owner: names.get(String(holder)) ?? holder, createdBy, visibility, team, project, access }
}

const placeOf = async (id: string) => {
  const { owner: holder, visibility, team, project } = await stored(id)
  return { owner: holder, visibility, team, project }
}

const askerOf = async (id: string) => names.get(String((await platform.db.tx(tx => runs.askedBy(tx, owner.accountId, id as RunId)))?.person))
const readersOf = async (word: string) => (await whoFinds([...everyone, stranger], [word], readsDocuments)).map(one => one.split(':')[0])

const MADE: ReadonlyArray<readonly [word: string, where: string, asked: Data]> = [
  ['Bembridge', 'in a conversation', {}],
  ['Chale', 'for an issue that names nobody', { issueId: 'nobody' }],
  ['Freshwater', 'for an issue of the person who asked', { issueId: 'mine' }],
  ['Godshill', 'for an issue of that person in an open team', { issueId: 'in-open-team' }],
  ['Niton', 'in a project of a closed team', { projectId: 'quiet-launch' }],
]

test('a document made from another one is read by the person who asked, and by nobody who may not read that one', async t => {
  assert.deepEqual(await whoFinds([...everyone, stranger], ['Text of restricted'], readsDocuments), eachFinds([member, colleague], ['Text of restricted']))
  for (const [word, where, asked] of MADE) {
    const id = await ends(member, await begins(member, { sources: [restricted], ...asked }), word)
    const { rev: _rev, text, ...told } = await stored(id)
    assert.ok(text.includes(word), where)
    t.diagnostic(`${where}: ${JSON.stringify(told)}`)
    assert.deepEqual([where, await placeOf(id)], [where, { owner: member.name, ...ONLY_THEM }])
  }
  const words = MADE.map(([word]) => word)
  assert.deepEqual((await whoFinds([...everyone, stranger], words, readsDocuments)).toSorted(), eachFinds([member], words).toSorted())
})

test('a document made for the issue of somebody else belongs to the person who asked', async () => {
  const id = await ends(member, await begins(member, { issueId: 'of-colleague' }), 'Ryde')
  assert.deepEqual(await placeOf(id), { owner: member.name, ...ONLY_THEM })
  assert.deepEqual(await readersOf('Ryde'), [member.name])
})

test('a document stays in its project where everybody who gets in may read its sources', async () => {
  const id = await ends(member, await begins(member, { projectId: 'launch', sources: [shared] }), 'Ventnor')
  assert.deepEqual(await placeOf(id), { owner: member.name, ...IN_LAUNCH })
  assert.deepEqual(await readersOf('Ventnor'), inOpenTeam.map(({ name }) => name))

  const mixed = await ends(member, await begins(member, { projectId: 'launch', sources: [shared, restricted] }), 'Shalfleet')
  assert.deepEqual(await placeOf(mixed), { owner: member.name, ...ONLY_THEM })
})

test('the readers of a source count at the moment the document is stored, and a later change moves nothing', async () => {
  const [closes, opens] = [await source('closes', { visibility: 'Studio', team: 'open' }), await source('opens', { visibility: 'Restricted' })]
  const first = await begins(member, { projectId: 'launch', sources: [closes] })
  await change(member, closes, { visibility: 'Restricted', team: null })
  const closed = await ends(member, first, 'Seaview')
  assert.deepEqual(await placeOf(closed), { owner: member.name, ...ONLY_THEM })

  const second = await begins(member, { projectId: 'launch', sources: [opens] })
  await change(member, opens, { visibility: 'Studio', team: 'open' })
  const open = await ends(member, second, 'Wootton')
  assert.deepEqual(await placeOf(open), { owner: member.name, ...IN_LAUNCH })

  const before = [await stored(closed), await stored(open)]
  await change(member, closes, { visibility: 'Studio', team: 'open' })
  await change(member, opens, { visibility: 'Restricted', team: null })
  assert.deepEqual([await stored(closed), await stored(open)], before)
  assert.deepEqual([await readersOf('Seaview'), await readersOf('Wootton')], [[member.name], inOpenTeam.map(({ name }) => name)])
})

test('a source that is gone, in a place that is gone, or a file leaves the document to the person who asked', async () => {
  const [gone, lost] = [await source('gone', { visibility: 'Studio', team: 'open' }), await source('lost', { visibility: 'Studio', team: 'open' })]
  const first = await begins(member, { projectId: 'launch', sources: [gone] })
  const firstId = await submitDocument(member, first, 'Yaverland')
  assert.ok(await isGone(firstId))
  await change(member, gone, null)
  await platform.outbox.drain()
  assert.deepEqual(await placeOf(firstId), { owner: member.name, ...ONLY_THEM })

  const second = await begins(member, { projectId: 'launch', sources: [lost] })
  const secondId = await submitDocument(member, second, 'Arreton')
  assert.ok(await isGone(secondId))
  const { rev, data } = (await member.all('documents')).find(one => one.id === lost)!
  const moved = await records.mutate(owner.accountId, 'browser', [{ mutationId: fresh(), collection: 'documents', id: lost, op: 'put', baseRev: rev, data: { ...data, team: 'nowhere' } } as Mutation])
  assert.deepEqual(moved.map(({ status }) => status), ['applied'])
  await platform.outbox.drain()
  assert.deepEqual(await placeOf(secondId), { owner: member.name, ...ONLY_THEM })

  const form = new FormData()
  form.set('file', new Blob(['Words of a file'], { type: 'text/plain' }), 'notes.txt')
  const { id: fileId } = await member.ok<{ id: string }>('POST', '/files', form)
  const third = await begins(member, { projectId: 'launch', sources: [shared], files: [{ fileId }] })
  assert.deepEqual(await placeOf(await ends(member, third, 'Whippingham')), { owner: member.name, ...ONLY_THEM })
})

test('work belongs to the person who is signed in, whoever the request names', async () => {
  const named = { startedBy: owner.accountId, person: owner.accountId, accountId: owner.accountId, workspace: owner.accountId }
  const spec = await begins(member, named)
  assert.equal(await askerOf(spec.id), member.name)
  await deskOf(member).report(spec, { type: 'question', text: 'Which year?' })

  const { run: answered } = await member.ok<{ run: { id: string } }>('POST', `/runs/${spec.id}/answer`, { requestId: fresh(), text: 'This one', ...named })
  assert.equal(await askerOf(answered.id), member.name)
  await deskOf(member).report(await takes(member, answered.id), DONE)

  const { run: again } = await member.ok<{ run: { id: string } }>('POST', `/runs/${answered.id}/rerun`, { requestId: fresh(), ...named })
  assert.equal(await askerOf(again.id), member.name)
  await deskOf(member).report(await takes(member, again.id), DONE)

  const { run: asked } = await member.ok<{ run: { id: string } }>('POST', `/documents/${restricted}/ask`, { requestId: fresh(), sessionId: fresh(), message: 'Is this complete?', agent: 'claude', model: 'haiku', machineId: deskOf(member).machineId, ...named })
  assert.equal(await askerOf(asked.id), member.name)
  await deskOf(member).report(await takes(member, asked.id), DONE)
})

test('a document belongs to the person who asked after two answers, and nobody else can answer', async () => {
  let spec = await begins(member, { projectId: 'launch', sources: [shared] })
  for (const [text, more] of [['The first year', {}], ['The second year', { sources: [restricted] }]] as const) {
    await deskOf(member).report(spec, { type: 'question', text: 'Which year?' })
    for (const other of [colleague, owner]) {
      const before = await member.ok('GET', `/runs/${spec.id}`)
      const refused = await other.ask('POST', { path: `/runs/${spec.id}/answer`, body: { requestId: fresh(), text: 'Another year' } })
      assert.deepEqual([refused.status, JSON.parse(refused.text).error.code], [403, 'starter_answers'])
      assert.deepEqual(await member.ok('GET', `/runs/${spec.id}`), before)
    }
    const { run } = await member.ok<{ run: { id: string } }>('POST', `/runs/${spec.id}/answer`, { requestId: fresh(), text, ...more })
    spec = await takes(member, run.id)
  }
  assert.deepEqual(await placeOf(await ends(member, spec, 'Brading')), { owner: member.name, ...ONLY_THEM })
  assert.deepEqual(await readersOf('Brading'), [member.name])
})

test('a document from work that somebody else tries again belongs to them', async () => {
  const first = await begins(member, { issueId: 'mine' })
  await deskOf(member).report(first, { type: 'failed', error: 'It broke off.' })
  const { run } = await colleague.ok<{ run: { id: string } }>('POST', `/runs/${first.id}/rerun`, { requestId: fresh() })
  assert.deepEqual([await askerOf(first.id), await askerOf(run.id)], [member.name, colleague.name])
  assert.deepEqual(await placeOf(await ends(colleague, await takes(colleague, run.id), 'Calbourne')), { owner: colleague.name, ...ONLY_THEM })
  assert.deepEqual(await readersOf('Calbourne'), [colleague.name])
})

const told = async (id: string) => (await records.list<string>(owner.accountId, 'activity')).flatMap(({ data }) => (data?.['document'] === id ? [String(data['text'])] : []))

async function foundBy(who: Person, id: string, word: string): Promise<string[]> {
  const reader = readerOf(who)
  const listed = await records.list(reader, 'documents')
  const ways = {
    list: listed.some(one => one.id === id),
    text: JSON.stringify(listed).includes(word),
    one: (await records.get(reader, 'documents', id)) !== null,
    id: (await records.known(reader, [id])).length > 0,
    past: (await records.past(reader, 'documents', id, ['title'])).length > 0,
  }
  return Object.entries(ways).flatMap(([way, found]) => (found ? [`${who.name}: ${way}`] : []))
}

test('the person who asked keeps their document when they may no longer read its source, and nobody else finds it', async () => {
  const lent = await source('lent', { visibility: 'Restricted', access: [{ person: colleague.accountId, role: 'Can view' }] })
  const spec = await begins(colleague, { issueId: 'in-open-team', sources: [lent] })
  const id = await submitDocument(colleague, spec, 'Gurnard')
  assert.ok(await isGone(id))
  await change(member, lent, { access: [] })
  assert.equal(await records.get(readerOf(colleague), 'documents', lent), null)
  await platform.outbox.drain()
  assert.deepEqual(await placeOf(id), { owner: colleague.name, ...ONLY_THEM })
  assert.deepEqual(await told(id), ['Legan made a document for this work item. Only the person who asked can open it.'])
  for (const who of [owner, admin, member, guest]) assert.deepEqual(await foundBy(who, id, 'Gurnard'), [])
  assert.equal((await foundBy(colleague, id, 'Gurnard')).length, 5)

  const next = await begins(member, { issueId: 'in-open-team' })
  assert.ok(!JSON.stringify(next).includes(id) && !next.prompt.includes('Gurnard'))
  for (const { fileId } of next.inputs) assert.ok(!(await place.send('GET', { path: `/runner/runs/${next.id}/inputs/${fileId}`, headers: deskOf(member).headers })).text.includes('Gurnard'))
  await deskOf(member).report(next, DONE)
})

test('a document of a person who left stays closed to everybody, and opens when they come back', async () => {
  const spec = await begins(colleague, { projectId: 'launch', sources: [shared] })
  const id = await submitDocument(colleague, spec, 'Havenstreet')
  assert.ok(await isGone(id))
  await members.leave(colleague.accountId)
  try {
    await platform.outbox.drain()
    assert.deepEqual(await placeOf(id), { owner: colleague.name, ...ONLY_THEM })
    assert.equal((await runs.get(owner.accountId, spec.id))?.state, 'done')
    for (const who of everyone) assert.deepEqual(await foundBy(who, id, 'Havenstreet'), [])
  } finally {
    await members.join(colleague.accountId, 'Member')
  }
  assert.equal((await foundBy(colleague, id, 'Havenstreet')).length, 5)
  for (const who of [owner, admin, member, guest]) assert.deepEqual(await foundBy(who, id, 'Havenstreet'), [])
})

const documentOf = async (id: string) => (await records.get<string>(owner.accountId, 'issues', id))?.data?.['document'] ?? null

async function handed(who: Person, spec: RunSpec): Promise<string> {
  const files: string[] = []
  for (const { fileId } of spec.inputs) files.push((await place.send('GET', { path: `/runner/runs/${spec.id}/inputs/${fileId}`, headers: deskOf(who).headers })).text)
  return [spec.prompt, JSON.stringify(spec.inputs), ...files].join('\n')
}

test('work on an issue is given the issue’s document only when the person who starts it may open it, and goes on without it', async () => {
  const held = await source('held', { title: 'Ryde', visibility: 'Restricted' }, colleague)
  await seedIssue('holds-closed', { creator: colleague.accountId, document: held })
  const before = await stored(held)

  const own = await begins(colleague, { issueId: 'holds-closed' })
  assert.match(await handed(colleague, own), /Text of held/)
  await deskOf(colleague).report(own, DONE)

  const without = await begins(member, { issueId: 'holds-closed' })
  const given = await handed(member, without)
  for (const word of ['Text of held', 'Ryde', held]) assert.ok(!given.includes(word), word)
  const made = await ends(member, without, 'Yarmouth')
  assert.deepEqual(await stored(held), before)
  assert.equal(await documentOf('holds-closed'), held)
  assert.equal((await stored(made)).owner, member.name)

  const again = await begins(member, { issueId: 'holds-closed', sessionId: without.sessionId })
  const next = await handed(member, again)
  assert.match(next, /Yarmouth/)
  for (const word of ['Text of held', 'Ryde', held]) assert.ok(!next.includes(word), word)
  await deskOf(member).report(again, DONE)
})

test('a document that was linked while it was open and closed later stays linked, and work of somebody else on that issue neither gets it nor writes into it', async () => {
  const page = await source('closed-later', { title: 'Seaview', visibility: 'Studio', team: 'open', body: [{ id: 'b1', type: 'p', text: 'Appley' }] })
  await seedIssue('linked-while-open', { creator: member.accountId, document: page })
  const open = await begins(colleague, { issueId: 'linked-while-open' })
  assert.match(await handed(colleague, open), /Appley/)
  await deskOf(colleague).report(open, DONE)

  await change(member, page, { visibility: 'Restricted', team: null, access: [] })
  const before = await stored(page)
  const next = await begins(colleague, { issueId: 'linked-while-open' })
  const given = await handed(colleague, next)
  for (const word of ['Appley', 'Seaview', page]) assert.ok(!given.includes(word), word)
  const made = await ends(colleague, next, 'Whippingham')
  assert.equal(await documentOf('linked-while-open'), page)
  assert.deepEqual(await stored(page), before)
  assert.deepEqual(await placeOf(made), { owner: colleague.name, ...ONLY_THEM })
})

test('a request gets no file of a document that was closed to the person who sends it', async () => {
  const lent = await source('lent-again', { title: 'Brading', visibility: 'Restricted', access: [{ person: member.accountId, role: 'Can edit' }] }, colleague)
  const kept = await source('kept', { title: 'Arreton', visibility: 'Restricted' })
  const asked = { sessionId: fresh(), sources: [lent, kept], chosen: [lent, kept] }
  const filesIn = async () => {
    const spec = await begins(member, asked)
    await deskOf(member).report(spec, DONE)
    return spec.inputs.map(({ path }) => path).toSorted()
  }
  assert.deepEqual(await filesIn(), ['documents/Arreton.md', 'documents/Brading.md'])
  await change(colleague, lent, { access: [] })
  assert.deepEqual(await filesIn(), ['documents/Arreton.md'])
})

const named = async (documentId: string) => {
  const spec = await begins(member, { documentId })
  const given = await handed(member, spec)
  await deskOf(member).report(spec, DONE)
  return given
}

test('each request judges the documents of its conversation again, and one that was closed to the person who asks is like one that is gone', async () => {
  const lend = (id: string) => source(id, { title: `Notes on ${id}`, visibility: 'Restricted', access: [{ person: member.accountId, role: 'Can view' }] }, colleague)
  const [closed, gone] = [await lend('shut-lent'), await lend('gone-lent')]
  const kept = await source('kept-beside', { title: 'Arreton', visibility: 'Restricted' })
  const goesOn = async (id: string, act: () => Promise<void>, wordOf: string) => {
    const sessionId = fresh()
    const first = await begins(member, { sessionId, sources: [id, kept] })
    for (const word of [`Text of ${id}`, `Notes on ${id}`, 'Text of kept-beside']) assert.ok((await handed(member, first)).includes(word), word)
    await deskOf(member).report(first, DONE)
    await act()
    const next = await begins(member, { sessionId, message: 'Go on' })
    const given = await handed(member, next)
    assert.ok(given.includes('Text of kept-beside'))
    assert.ok(!given.includes(id))
    const run = await runs.get(owner.accountId, next.id)
    assert.ok(run)
    await deskOf(member).report(next, DONE)
    const without = (text: string) => text.replaceAll(sessionId, 'SESSION').replaceAll(next.id, 'RUN').replaceAll(first.id, 'FIRST').replaceAll(id, wordOf).replace(/file_[0-9A-Z]{26}/g, 'FILE')
    return { given: without(given), run: without(JSON.stringify({ sources: run.sources, inputs: run.inputs, documentId: run.documentId })) }
  }
  const shut = await goesOn(closed, () => change(colleague, closed, { access: [] }), 'IT')
  assert.deepEqual(shut, await goesOn(gone, () => change(colleague, gone, null), 'IT'))

  for (const word of ['Text of shut-lent', 'Notes on shut-lent', 'shut-lent']) assert.ok(!(await named(closed)).includes(word), word)
  assert.equal(await named(closed), await named('not-there'))
})

const page = async (id: string, data: Data = {}, who = colleague) => source(id, { title: `Plan ${id}`, visibility: 'Studio', team: 'open', ...data }, who)
const versionsOf = async (id: string) => (await records.list<string>(owner.accountId, 'documentVersions')).filter(({ data }) => data?.['document'] === id).length
const conversation = async (id: string) => JSON.stringify((await runs.session(owner.accountId, id)) ?? null) + JSON.stringify(await records.get(owner.accountId, 'agentSessions', id))
const isGone = async (id: string) => (await records.get(owner.accountId, 'documents', id)) === null

async function edits(who: Person, asked: Data, rewrite: (text: string) => string): Promise<RunSpec> {
  const spec = await begins(who, asked)
  const input = spec.inputs.find(({ path }) => path === 'report.md')
  assert.ok(input, 'the work was given no document')
  const { text } = await place.send('GET', { path: `/runner/runs/${spec.id}/inputs/${input.fileId}`, headers: deskOf(who).headers })
  const file = await deskOf(who).upload(spec, 'report.md', rewrite(text))
  await deskOf(who).report(spec, { type: 'done', text: 'Written.', files: [file] })
  return spec
}

test('a change that not everybody who opens the document may see goes into one copy of the person who asked, and the conversation goes on there', async () => {
  const common = await page('one-copy')
  const before = [await stored(common), await versionsOf(common)]
  const asked = { sessionId: fresh(), documentId: common, sources: [await source('secret-one', { visibility: 'Restricted', title: 'Haseley' })] }
  const first = await edits(member, asked, text => `${text}\n\nFirst Alverstoke.\n`)
  const copy = `doc-${first.id}`
  const made = await stored(copy)
  assert.deepEqual([await placeOf(copy), await versionsOf(copy)], [{ owner: member.name, ...ONLY_THEM }, 1])
  assert.match(made.text, /Text of one-copy.*First Alverstoke/)
  assert.match(made.text, /"title":"Plan one-copy"/)
  const words = await conversation(asked.sessionId)
  assert.ok(words.includes('Legan saved the change in a copy only you can open. The original is unchanged.'), words)

  await edits(member, { sessionId: asked.sessionId, documentId: common }, text => {
    assert.match(text, /First Alverstoke/)
    return `${text}\n\nSecond Alverstoke.\n`
  })
  await edits(member, { sessionId: asked.sessionId }, text => `${text}\n\nThird Alverstoke.\n`)
  assert.equal(await versionsOf(copy), 3)
  assert.match((await stored(copy)).text, /First Alverstoke.*Second Alverstoke.*Third Alverstoke/)
  assert.deepEqual([await stored(common), await versionsOf(common)], before)
  assert.deepEqual(await readersOf('Alverstoke'), [member.name])

  await edits(member, { documentId: common }, text => {
    assert.doesNotMatch(text, /Alverstoke/)
    return `${text}\n\nWhippance.\n`
  })
  assert.match((await stored(common)).text, /Whippance/)
})

test('a member and the Owner continue in their copies with long conversation and document ids', async () => {
  desks.set(owner, await deskFor(owner))
  const documentId = await page('shared-' + 'd'.repeat(65))
  for (const who of [owner, member]) {
    const asked = { sessionId: fresh() + 's'.repeat(65), documentId }
    const secret = await source(fresh(), { visibility: 'Only you' }, who)
    const first = await edits(who, { ...asked, sources: [secret] }, text => `${text}\n\nFirst Sandown.\n`)
    await edits(who, asked, text => `${text}\n\nSecond Sandown.\n`)
    const copy = `doc-${first.id}`
    assert.equal(await versionsOf(copy), 2)
    assert.match((await stored(copy)).text, /First Sandown.*Second Sandown/)
  }
})

test('two people cannot share a conversation and each continues in their own copy of the same document', async () => {
  const access = [member, colleague].map(({ accountId: person }) => ({ person, role: 'Can view' }))
  const documentId = await page('shared-chat', { visibility: 'Restricted', team: null, access }, owner)
  const sessionId = fresh()
  const otherSession = fresh()
  const asked = (who: Person) => ({ sessionId: who === member ? sessionId : otherSession, documentId, pick: { agent: 'claude', machine: deskOf(who).machineId } })
  const first = await edits(member, asked(member), text => `${text}\n\nFirst Ryde.\n`)
  const denied = await colleague.ask('POST', { path: '/runs', body: { requestId: fresh(), message: 'Write the record', ...asked(colleague), sessionId } })
  assert.equal(denied.status, 404, denied.text)
  const other = await edits(colleague, asked(colleague), text => `${text}\n\nNorthwood quay.\n`)
  const last = await edits(member, asked(member), text => `${text}\n\nSecond Ryde.\n`)
  const continued = await edits(colleague, asked(colleague), text => `${text}\n\nNorthwood pier.\n`)
  assert.ok(await isGone(`doc-${continued.id}`))
  assert.ok(await isGone(`doc-${last.id}`))
  assert.match((await stored(`doc-${first.id}`)).text, /First Ryde.*Second Ryde/)
  assert.match((await stored(`doc-${other.id}`)).text, /Northwood quay.*Northwood pier/)
  assert.doesNotMatch(await readsDocuments(colleague), /First Ryde|Second Ryde/)
  assert.doesNotMatch(await readsDocuments(member), /Northwood quay|Northwood pier/)
})

test('the issue says of a copy only that a document was made, and keeps its own document', async () => {
  const common = await page('on-issue')
  await seedIssue('has-shared', { creator: colleague.accountId, document: common })
  const before = await stored(common)
  const spec = await edits(member, { issueId: 'has-shared', sources: [await source('secret-two', { visibility: 'Restricted', title: 'Merstone' })] }, text => `${text}\n\nHoringford.\n`)
  assert.deepEqual(await stored(common), before)
  assert.equal(await documentOf('has-shared'), common)
  const said = await saysOn(spec)
  assert.deepEqual(said.map(({ text }) => text), ['Legan made a document for this work item. Only the person who asked can open it.', 'Legan didn’t change a document.'])
  for (const word of ['Plan on-issue', 'Merstone', 'Horingford']) assert.ok(!JSON.stringify(said).includes(word), word)
})

test('a copy holds what the work was given and the change, not what somebody wrote meanwhile, and nothing is kept in the history of the document', async () => {
  const common = await page('meanwhile')
  const spec = await begins(member, { documentId: common, sources: [await source('secret-three', { visibility: 'Restricted' })] })
  await colleague.ok('POST', `/documents/${common}/save`, { requestId: fresh(), baseRev: (await stored(common)).rev, body: [{ id: 'b1', type: 'p', text: 'Later words' }] })
  const before = [await stored(common), await versionsOf(common)]
  const file = await deskOf(member).upload(spec, 'report.md', 'Text of meanwhile\n\nNettlestone.\n')
  await deskOf(member).report(spec, { type: 'done', text: 'Written.', files: [file] })
  const copy = await stored(`doc-${spec.id}`)
  assert.match(copy.text, /"id":"b1"[^}]*Text of meanwhile|Text of meanwhile[^}]*"id":"b1"/)
  assert.match(copy.text, /Nettlestone/)
  assert.doesNotMatch(copy.text, /Later words/)
  assert.deepEqual([await stored(common), await versionsOf(common)], before)
})

test('a missing supplied revision stops the copy before it can include newer private text', async t => {
  const common = await page('missing-revision')
  const spec = await begins(member, { documentId: common })
  const copy = await submitDocument(member, spec, 'Niton')
  assert.ok(await isGone(copy))
  await change(colleague, common, { visibility: 'Only you', team: null, title: 'Private title' })
  const before = [await stored(common), await versionsOf(common)]
  t.mock.method(records, 'past', async () => [])
  const failures = () => platform.logs.filter(line => line['event'] === 'outbox.handler_failed' && line['outboxKey'] === spec.id)
  await platform.outbox.drain()
  assert.ok(await isGone(copy))
  assert.deepEqual([await stored(common), await versionsOf(common)], before)
  assert.ok(failures().length > 0)
})

test('no copy is made when Legan changed nothing of what it was given, also when somebody edited the document meanwhile', async () => {
  const secret = await source('secret-four', { visibility: 'Restricted' })
  for (const isEdited of [false, true]) {
    const common = await page(`untouched-${isEdited}`)
    const spec = await begins(member, { documentId: common, sources: [secret] })
    if (isEdited) await colleague.ok('POST', `/documents/${common}/save`, { requestId: fresh(), baseRev: (await stored(common)).rev, body: [{ id: 'b1', type: 'p', text: 'Later words' }] })
    const before = await stored(common)
    const file = await deskOf(member).upload(spec, 'report.md', `Text of ${common}\n`)
    await deskOf(member).report(spec, { type: 'done', text: 'Written.', files: [file] })
    assert.ok(await isGone(`doc-${spec.id}`))
    assert.deepEqual(await stored(common), before)
    assert.match(await conversation(spec.sessionId), /Legan didn’t change “Plan untouched-/)
  }
})

test('a person who may only view a document when the work finishes gets a copy with the change', async () => {
  const common = await page('view-only')
  const spec = await begins(member, { documentId: common })
  await change(colleague, common, { visibility: 'Restricted', team: null, access: [{ person: member.accountId, role: 'Can view' }] })
  const before = await stored(common)
  const file = await deskOf(member).upload(spec, 'report.md', 'Text of view-only\n\nBinstead.\n')
  await deskOf(member).report(spec, { type: 'done', text: 'Written.', files: [file] })
  assert.deepEqual(await stored(common), before)
  assert.match((await stored(`doc-${spec.id}`)).text, /Text of view-only.*Binstead/)
  assert.ok((await conversation(spec.sessionId)).includes('Legan saved the change in a copy only you can open. The original is unchanged.'))
})

test('a document that only the person who asks can open is always changed itself, whatever was used', async () => {
  const own = await source('own-page', { visibility: 'Only you' })
  const gone = await source('gone-soon', { visibility: 'Restricted' })
  const spec = await edits(member, { documentId: own, sources: [gone], issueId: 'mine' }, text => `${text}\n\nOne Wootton.\n`)
  await change(member, gone, null)
  await edits(member, { documentId: own, sessionId: spec.sessionId }, text => `${text}\n\nTwo Wootton.\n`)
  assert.match((await stored(own)).text, /One Wootton.*Two Wootton/)
  assert.ok(await isGone(`doc-${spec.id}`))
})

test('a document that was never open to the person who names it is not there for their work', async () => {
  const shut = await source('never-open', { title: 'Newchurch', visibility: 'Restricted' }, colleague)
  const before = [await stored(shut), await versionsOf(shut)]
  const spec = await begins(member, { documentId: shut })
  await ends(member, spec, 'Ashey')
  assert.deepEqual([await stored(shut), await versionsOf(shut)], before)
  const unknown = await begins(member, { documentId: 'not-there' })
  await ends(member, unknown, 'Ashey')
  const words = async ({ id, sessionId }: RunSpec) => (await conversation(sessionId)).replaceAll(id, 'RUN').replaceAll(sessionId, 'SESSION').replaceAll(/file_[0-9A-Z]{26}/g, 'FILE').replaceAll(shut, 'DOC').replaceAll('not-there', 'DOC')
  assert.ok(!(await words(spec)).includes('Newchurch'))
  assert.deepEqual([await isGone(`doc-${spec.id}`), await isGone(`doc-${unknown.id}`)], [true, true])
})

test('each document that came with a request and may not be changed gets a copy of its own', async () => {
  const [one, two] = [await page('pair-one'), await page('pair-two')]
  const own = await source('pair-own', { visibility: 'Only you', title: 'Own notes' })
  const before = [await stored(one), await stored(two)]
  const asked = { sessionId: fresh(), sources: [one, two, own], chosen: [one, two, own] }
  const spec = await begins(member, asked)
  const files: string[] = []
  for (const { path, fileId } of spec.inputs) {
    const { text } = await place.send('GET', { path: `/runner/runs/${spec.id}/inputs/${fileId}`, headers: deskOf(member).headers })
    files.push(await deskOf(member).upload(spec, path, `${text}\n\nWitheridge.\n`))
  }
  assert.equal(files.length, 3)
  await deskOf(member).report(spec, { type: 'done', text: 'Written.', files })
  assert.deepEqual([await stored(one), await stored(two)], before)
  assert.match((await stored(own)).text, /Witheridge/)
  const copies = (await records.list<string>(owner.accountId, 'documents')).filter(({ id }) => id.startsWith(`doc-${spec.id}`))
  assert.deepEqual(copies.map(({ data }) => [data?.['title'], data?.['visibility'], JSON.stringify(data).includes('Witheridge')]).toSorted(), [['Plan pair-one', 'Only you', true], ['Plan pair-two', 'Only you', true]])

  const again = await begins(member, asked)
  const texts = await Promise.all(again.inputs.map(async ({ fileId }) => (await place.send('GET', { path: `/runner/runs/${again.id}/inputs/${fileId}`, headers: deskOf(member).headers })).text))
  assert.deepEqual(texts.map(text => text.includes('Witheridge')), [true, true, true])
})

async function editSlides(who: Person, spec: RunSpec, script: string) {
  assert.ok(spec.tools)
  const headers = { authorization: `Bearer ${spec.tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
  const call = async (name: string, args: Data) => {
    const { status, text } = await place.send('POST', { path: '/decks/tools', headers, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
    assert.equal(status, 200, text)
    const reply = JSON.parse(text.startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '{}'))
    assert.ok(reply.result && !reply.result.isError, text)
    return reply.result.content[0].text as string
  }
  const deck = /"deck":\s*"([^"]+)"/.exec(await call('airdesign_get_app_state', {}))?.[1]
  await call('airdesign_execute', { deck, script })
  await deskOf(who).report(spec, DONE)
}

test('a shared deck changed with a closed source keeps both slides in one private copy across requests', async () => {
  const made = await begins(colleague, { message: 'Make slides', projectId: 'launch' })
  await editSlides(colleague, made, 'update({ target: "s:4", text: "Harbour" }); const d = insert({ kind: "slide" }); insert({ parent: d, kind: "text", textStyle: "title", text: "Pier", box: { x: 120, y: 400, w: 1600, h: 80 } })')
  const documentId = `deck-${made.id}`
  const titles = async (id: string) => (await member.ok<{ slides: { title: string }[] }>('GET', `/documents/${id}/slides`)).slides.map(slide => slide.title)
  assert.deepEqual(await titles(documentId), ['Harbour', 'Pier'])
  const before = [await stored(documentId), await versionsOf(documentId)]
  const asked = { sessionId: fresh(), documentId, message: 'Change the first slide' }
  const first = await begins(member, { ...asked, sources: [await source('deck-secret', { visibility: 'Only you' })] })
  await editSlides(member, first, 'update({ target: "s:4", text: "East Harbour" })')
  const copy = `deck-${first.id}`
  assert.deepEqual(await placeOf(copy), { owner: member.name, ...ONLY_THEM })
  assert.deepEqual(await titles(copy), ['East Harbour', 'Pier'])
  await editSlides(member, await begins(member, asked), 'update({ target: "s:4", text: "West Harbour" })')
  assert.deepEqual(await titles(copy), ['West Harbour', 'Pier'])
  assert.equal(await versionsOf(copy), 2)
  assert.deepEqual([await stored(documentId), await versionsOf(documentId)], before)
})

const finishDeck = async (who: Person, spec: RunSpec, text: string) => {
  const file = await deskOf(who).upload(spec, 'deck.json', text)
  await deskOf(who).report(spec, { ...DONE, files: [file] })
}

test('a shared deck.json with a closed source continues in a full private copy', async () => {
  const made = await begins(colleague, { projectId: 'launch' })
  const slides = [{ layout: 'title', title: 'Hill' }, { layout: 'section', title: 'Valley' }]
  await finishDeck(colleague, made, JSON.stringify({ slides }))
  const documentId = `deck-${made.id}`
  const before = [await stored(documentId), await versionsOf(documentId)]
  const asked = { sessionId: fresh(), documentId }
  const first = await begins(member, { ...asked, sources: [await source('json-secret', { visibility: 'Only you' })] })
  const input = async (spec: RunSpec) => {
    const file = spec.inputs.find(one => one.path === 'deck.json')
    assert.ok(file)
    return (await place.send('GET', { path: `/runner/runs/${spec.id}/inputs/${file.fileId}`, headers: deskOf(member).headers })).text
  }
  await finishDeck(member, first, (await input(first)).replace('Hill', 'East Hill'))
  const copy = `deck-${first.id}`
  assert.deepEqual(await placeOf(copy), { owner: member.name, ...ONLY_THEM })
  const next = await begins(member, asked)
  const text = await input(next)
  assert.match(text, /East Hill[\s\S]*Valley/)
  await finishDeck(member, next, text.replace('East Hill', 'West Hill'))
  assert.match((await stored(copy)).text, /West Hill.*Valley/)
  assert.equal(await versionsOf(copy), 2)
  assert.deepEqual([await stored(documentId), await versionsOf(documentId)], before)
})

test('nothing is stored for a person whose account is erased while Legan works', async t => {
  const edit = await begins(colleague, { documentId: shared })
  const changed = await deskOf(colleague).upload(edit, 'report.md', 'Text of shared\n\nMottistone.\n')
  const before = [await stored(shared), await versionsOf(shared)]
  const spec = await begins(colleague, { issueId: 'nobody', sources: [shared] })
  const file = await deskOf(colleague).upload(spec, 'report.md', '# Record\n\nMottistone.\n')
  const own = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => own.close())
  await eraseAccount({ db: own.db, log: own.log, files: platform.files }, startModules(modules, own), colleague.accountId, { settleMs: 0, stopMs: 0 })
  const { seq } = await records.snapshot(owner.accountId)
  for (const [run, result] of [[edit, changed], [spec, file]] as const) {
    const response = await place.send('POST', {
      path: `/runner/runs/${run.id}/events`,
      headers: deskOf(colleague).headers,
      body: { leaseToken: run.leaseToken, events: [{ seq: 2, type: 'done', text: 'Written.', files: [result] }] },
    })
    assert.equal(response.status, 401)
    assert.equal(JSON.parse(response.text).error.code, 'device_unauthorized')
    assert.equal((await runs.get(owner.accountId, run.id))?.state, 'stopped')
    assert.ok(await isGone(`doc-${run.id}`))
  }
  assert.deepEqual([await stored(shared), await versionsOf(shared)], before)
  const after = await records.changesSince(owner.accountId, seq)
  assert.ok(!after.resync)
  assert.deepEqual(after.changes, [])
})

const saysOn = async (spec: RunSpec) => (await records.list<string>(owner.accountId, 'activity')).flatMap(({ data }) => (data?.['run'] === spec.id && data['text'] !== 'Written.' ? [data] : []))

const lines = async (id: string, act: (spec: RunSpec, id: string) => Promise<unknown>) => {
  const spec = await begins(member, { issueId: 'in-open-team', documentId: id })
  await act(spec, id)
  const said = await saysOn(spec)
  return { texts: said.map(({ text }) => text), attached: said.flatMap(({ attach }) => attach as unknown[]).length, all: JSON.stringify(said), conversation: JSON.stringify(await records.get(owner.accountId, 'agentSessions', spec.sessionId)) }
}

const updates = (spec: RunSpec) => ends(member, spec, 'New words')

const breaks = async (spec: RunSpec) => {
  const file = await deskOf(member).upload(spec, 'report.md', 'x'.repeat(1_000_000))
  await deskOf(member).report(spec, { type: 'done', text: 'Written.', files: [file] })
}

test('a later change names a document on its work item only where everybody who reads the work item may read it', async () => {
  const closed = await source('closed-title', { title: 'Cowes', visibility: 'Restricted' })
  const open = await source('open-title', { title: 'Sandown', visibility: 'Studio', team: 'open' })
  const updated = await lines(closed, updates)
  assert.deepEqual(updated.texts, ['Legan updated a document for this work item. Only people who can open it see the change.'])
  assert.deepEqual((await lines(open, updates)).texts, ['Legan updated “Sandown”. The earlier text is kept in the document’s history.'])

  const edited = async (spec: RunSpec, id: string) => {
    await member.ok('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: (await stored(id)).rev, body: [{ id: 'b1', type: 'p', text: `Edited ${spec.id}` }] })
    await updates(spec)
  }
  const kept = await lines(closed, edited)
  assert.match(String(kept.texts[0]), /^A document was edited while Legan worked, so Legan’s version was not applied/)
  assert.match(String((await lines(open, edited)).texts[0]), /^“Sandown” was edited while Legan worked, so Legan’s version was not applied/)

  const broken = await lines(closed, breaks)
  assert.deepEqual([broken.texts, broken.attached], [['Legan’s changes to a document were not applied, because Legan could not use the file it wrote.'], 0])
  assert.match(broken.conversation, /Legan’s changes to “Cowes” were not applied, because report\.md has a problem/)
  const shown = await lines(open, breaks)
  assert.match(String(shown.texts[0]), /^Legan’s changes to “Sandown” were not applied, because report\.md has a problem/)
  assert.equal(shown.attached, 1)
  for (const { all } of [updated, kept, broken]) assert.ok(!all.includes('Cowes'))
})

test('a document that work changes is linked to an issue without one where everybody who reads the issue may read it, and a closed one stays in the conversation of who asked', async () => {
  const works = async (issueId: string, more: Data) => {
    const spec = await begins(member, { issueId, ...more })
    await ends(member, spec, 'Wroxall')
    return spec
  }
  await seedIssue('has-none', { creator: member.accountId })
  await seedIssue('has-one', { creator: member.accountId, document: shared })
  await seedIssue('has-none-yet', { creator: member.accountId })
  const open = await source('changed-open', { visibility: 'Studio', team: 'open' })
  const closed = await source('changed-closed', { visibility: 'Restricted' })

  await works('has-none', { documentId: open })
  await works('has-one', { documentId: open })
  assert.deepEqual([await documentOf('has-none'), await documentOf('has-one')], [open, shared])

  const first = await works('has-none-yet', { documentId: closed })
  const next = await begins(member, { issueId: 'has-none-yet', sessionId: first.sessionId })
  assert.ok(next.inputs.some(({ path }) => path === 'report.md'))
  await ends(member, next, 'Whitwell')
  assert.match((await stored(closed)).text, /Whitwell/)
})

test('a document that Legan was given and left as it was is named on the work item only where everybody who reads it may read the document', async () => {
  const [closed, other, open] = [await source('left-closed', { title: 'Totland', visibility: 'Restricted' }), await source('left-other', { title: 'Alverstone', visibility: 'Restricted' }), await source('left-open', { title: 'Newport', visibility: 'Studio', team: 'open' })]
  const spec = await begins(member, { issueId: 'in-open-team', sources: [closed, other, open] })
  await ends(member, spec, 'Something new')
  const all = JSON.stringify(await saysOn(spec))
  assert.match(all, /Legan didn’t change “Newport” and a document\./)
  assert.doesNotMatch(all, /Totland|Alverstone/)
})

test('where work would run is told to a person without a word of a document that they may not open', async () => {
  const viewer = await place.person('preview-reader')
  await members.join(viewer.accountId, 'Member')
  Object.assign(viewer.headers, { 'x-legan-account': viewer.accountId, 'x-legan-workspace': owner.accountId })
  const codex = { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'c•••@e•••.com', fingerprint: 'c'.repeat(64), expiresAt: null }
  const claude = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'g•••@e•••.com', fingerprint: 'd'.repeat(64), expiresAt: null }
  const desk = await standInComputer(place, viewer, 'Second desk', { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.99.0', model: 'gpt' }], accounts: [codex, claude] })
  await ownedBy(platform.db, desk.machineId as MachineId, viewer.accountId)
  const held = await source('from-a-client', { title: 'Yafford', visibility: 'Restricted', access: [{ person: viewer.accountId, role: 'Can view' }] })
  await records.mutate(owner.accountId, 'server:documents', [{ mutationId: `documents:${fresh()}`, collection: 'documents', id: held, op: 'patch', data: { outside: true } }])
  await owner.put('settings', 'computer', { agent: 'codex', models: {} })
  const ask = async (work: Data) => JSON.stringify(await viewer.ok('POST', '/runs/resolve', { kind: 'document', ...work }))
  const none = await ask({ documentId: 'not-there' })
  assert.notEqual(await ask({ documentId: held }), none, none)
  await change(member, held, { access: [] })
  assert.equal(await ask({ documentId: held }), none)
  assert.equal(await ask({ sources: [held] }), await ask({ sources: ['not-there'] }))
})
