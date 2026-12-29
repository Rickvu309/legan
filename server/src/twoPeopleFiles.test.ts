import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownedBy } from './modules/machines/testing/install.ts'
import type { MachineId } from './platform/index.ts'
import type { Ask, Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, recordsOf, waitsFor, whoFinds, whoIsTold } from './testing/twoPeople.ts'

type Data = Record<string, unknown>

const place = await oneWorkspace()
const { platform, channels, fresh, owner, admin, member, colleague, guest, stranger } = place
const everyone = [owner, admin, member, colleague, guest]
const read = (who: Person) => recordsOf(place, who)
const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const entry = (who: Person, role = 'Can view') => ({ person: who.accountId, role })
const bytes = (id: string): Ask => ({ path: `/files/${id}` })
const text = (id: string): Ask => ({ path: `/files/${id}/text` })
const change = (collection: string, id: string, op: string, data?: Data): Ask => ({ path: '/sync/mutations', body: { mutations: [{ mutationId: fresh(), collection, id, op, ...(data && { data }) }] } })
const issue = (data: Data) => ({ title: 'An issue', status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })

async function document(id: string, access: readonly Data[] = []): Promise<string[]> {
  const words = [`Title ${id}.`, `Text ${id}.`]
  await member.put('documents', id, { owner: member.accountId, title: words[0], body: [paragraph(words[1] ?? '')], visibility: 'Restricted', access })
  return words
}

const shares = (id: string, access: readonly Data[]) => member.patch('documents', id, { access })
const revOf = async (id: string) => (await member.all('documents')).find(one => one.id === id)?.rev
const saves = (id: string, baseRev: number | undefined, words: string): Ask => ({ path: `/documents/${id}/save`, body: { requestId: fresh(), baseRev, title: words, body: [paragraph(words)], newVersion: true } })

async function upload(who: Person, name: string, words: string): Promise<string> {
  const form = new FormData()
  form.set('file', new Blob([words], { type: 'text/plain' }), name)
  return (await who.ok<{ id: string }>('POST', '/files', form)).id
}

const desk = await standInComputer(place, member, 'member desk')
await member.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
await ownedBy(platform.db, desk.machineId as MachineId, member.accountId)

async function works(more: Data) {
  const { run } = await member.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Hello', agent: 'claude', model: 'haiku', machineId: desk.machineId, ...more })
  const given = await desk.claim()
  for (const other of given) if (other.id !== run.id) await desk.report(other, { type: 'started' }, { type: 'done', text: 'Done.', files: [] })
  const spec = given.find(({ id }) => id === run.id)
  assert.ok(spec, `${run.id} was not given`)
  await desk.report(spec, { type: 'started' })
  return spec
}

test('E4 a file that a person may not open is attached nowhere by them', async t => {
  const fileId = await upload(member, 'Ventnor.txt', 'Ventnor')
  const file = { fileId, name: 'Ventnor.txt', size: 7 }
  const places = (who: Person): ReadonlyArray<readonly [string, Ask]> => [
    ['an issue', change('issues', `held-${who.name}`, 'put', issue({ team: `held-${who.name}`, files: [{ ...file, text: '', lineCount: null, truncated: false }] }))],
    ['a comment', change('activity', `held-${who.name}`, 'put', { kind: 'comment', who: who.accountId, issue: `held-${who.name}`, text: 'Here', attach: [file] })],
    ['a document', change('documents', `held-${who.name}`, 'put', { owner: who.accountId, title: 'Holds', visibility: 'Restricted', body: [{ id: 'b1', type: 'picture', file: fileId, alt: '', width: 20, height: 20 }] })],
    ['a project', change('projects', `held-${who.name}`, 'put', { id: `held-${who.name}`, name: 'Holds', team: `held-${who.name}`, files: [{ id: 'f1', fileId, name: 'Ventnor.txt', kind: 'txt', size: 7, addedAt: '2026-12-16', addedBy: who.accountId, usedByLegan: true }] })],
    ['a start of work', { path: '/runs', body: { requestId: fresh(), sessionId: fresh(), message: 'Read it', agent: 'claude', model: 'haiku', files: [{ fileId }] } }],
    ['a message', { path: '/channels/app/messages', body: { id: `message-${who.name}`, text: 'Read it', seen: null, files: [fileId] } }],
  ]
  const attached = async (who: Person) => {
    const taken: string[] = []
    for (const [name, ask] of places(who)) {
      const answer = await who.ask('POST', ask)
      const { results = [] } = JSON.parse(answer.text) as { results?: Array<{ status: string }> }
      if (answer.status < 300 && results.every(({ status }) => status === 'applied')) taken.push(`${who.name}: ${name}`)
    }
    return taken
  }
  for (const who of [member, colleague]) await who.put('teams', `held-${who.name}`, { id: `held-${who.name}`, name: 'Holds', access: 'invite', members: [who.accountId] })
  const [own, others] = [await attached(member), await attached(colleague)]
  const needsRule = ['an issue', 'a comment']
  const all = places(member).map(([name]) => name)
  assert.deepEqual(own.filter(one => !needsRule.some(name => one.endsWith(name))), all.filter(name => !needsRule.includes(name)).map(name => `${member.name}: ${name}`))
  assert.deepEqual(others.filter(one => one !== `${colleague.name}: a message`), [])
  await waitsFor(t, 'W3, the door', async () => assert.deepEqual([own, others], [all.map(name => `${member.name}: ${name}`), []]))
})

test('E6 a finished result is read by who reads what holds it, also when its source is deleted', async t => {
  await document('result-source')
  const spec = await works({ sources: ['result-source'] })
  const id = await desk.upload(spec, 'result.txt', 'Brading')
  await desk.report(spec, { type: 'done', text: 'Ready.', files: [id] })
  const told = async () => whoIsTold([owner, admin, colleague, guest], id, [bytes, text])
  const before = await told()
  await member.ok('POST', '/sync/mutations', change('documents', 'result-source', 'delete').body)
  assert.equal((await member.ask('GET', bytes(id))).text, 'Brading')
  assert.deepEqual(await whoIsTold([stranger], id, [bytes, text]), [])
  await waitsFor(t, '5b', async () => assert.deepEqual([before, await told()], [[], []]))
})

test('E8 a file in the conversation of one person is opened by nobody else', async t => {
  const id = await upload(owner, 'Yarmouth.txt', 'Yarmouth')
  await owner.ok('POST', '/channels/app/messages', { id: 'message-with-file', text: 'Look at this', seen: null, files: [id] })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
  const { entries } = await owner.ok<{ entries: Array<{ id: string; text: string | null }> }>('GET', '/bot/history')
  const said = entries.find(one => one.text === 'Look at this')
  assert.ok(said)
  const asks = ['', '/text'].map(part => (one: string): Ask => ({ path: `/bot/entries/${one}/files/${id}${part}` }))
  for (const ask of asks) assert.match((await owner.ask('GET', ask(said.id))).text, /Yarmouth/)
  assert.deepEqual(await whoIsTold([stranger], said.id, asks), [])
  await waitsFor(t, '5a, door', async () => assert.deepEqual(await whoIsTold([admin, member, colleague, guest], said.id, asks), []))
})

test('D7 a write by a person who may not read the document any more is answered without its text', async () => {
  const words = await document('read-before', [entry(colleague, 'Can edit')])
  const base = await revOf('read-before')
  assert.deepEqual(await whoFinds([colleague], words, read), eachFinds([colleague], words))
  await member.ok('POST', saves('read-before', base, 'Freshwater').path, saves('read-before', base, 'Freshwater').body)
  const answers = async (who: Person) => [
    (await who.ask('POST', saves('read-before', base, 'Mine'))).text,
    (await who.ask('POST', { path: '/sync/mutations', body: { mutations: [{ mutationId: fresh(), collection: 'documents', id: 'read-before', op: 'patch', data: { title: 'Mine' }, baseRev: base, from: { title: 'Older' } }] } })).text,
  ].join('\n')
  assert.deepEqual(await whoFinds([member], ['Freshwater'], answers), eachFinds([member], ['Freshwater']))
  await shares('read-before', [])
  assert.deepEqual(await whoFinds([colleague], ['Freshwater', ...words], answers), [])
})

test('D11 a document made from another one opens for no more people than that one', async t => {
  await owner.put('issues', 'to-record', issue({ title: 'To record' }))
  await document('made-from', [entry(colleague)])
  const spec = await works({ issueId: 'to-record', sources: ['made-from'], tool: { id: 'meeting-record' } })
  const files = [await desk.upload(spec, 'report.md', '# Record\n\nShanklin.\n'), await desk.upload(spec, 'checks.json', JSON.stringify({ checks: [], issues: [] }))]
  await desk.report(spec, { type: 'done', text: 'Written.', files })
  const from = async (who: Person) => JSON.stringify((await who.all('documents')).filter(({ id }) => id === `doc-${spec.id}`))
  assert.deepEqual(await whoFinds([member, stranger], ['Shanklin'], from), eachFinds([member], ['Shanklin']))
  await waitsFor(t, '4c, W3', async () => assert.deepEqual(await whoFinds([owner, admin, guest], ['Shanklin'], from), []))
})

test('H5 a version bears the name of the person who wrote it', async t => {
  await document('two-writers', [entry(colleague, 'Can edit')])
  for (const who of [member, colleague]) {
    const { path, body } = saves('two-writers', await revOf('two-writers'), `Written by ${who.name}`)
    await who.ok('POST', path, body)
  }
  const { versions } = await member.ok<{ versions: Array<{ by: string | null }> }>('GET', '/documents/two-writers/versions')
  assert.ok(versions.length >= 2)
  const by = versions.map(one => one.by)
  await waitsFor(t, '8a', async () => assert.deepEqual([by.includes(member.accountId), by.includes(colleague.accountId), by.includes(owner.accountId)], [true, true, false]))
})

const needs = async (who: Person) => (await who.ask('GET', { path: '/needs' })).text

test('G4 a question of a run is told as waiting only to who started it', async t => {
  const [title = ''] = await document('asked-about')
  const spec = await works({ sources: ['asked-about'], title })
  await desk.report(spec, { type: 'question', text: 'Which one?' })
  assert.deepEqual(await whoFinds([member, stranger], [title], needs), eachFinds([member], [title]))
  await waitsFor(t, '7c', async () => assert.deepEqual(await whoFinds(everyone, [title], needs), eachFinds([member], [title])))
})
