import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import './index.ts'
import { issueInputs, type InputState } from './issueInputs.ts'
import table from './issueInputs.json' with { type: 'json' }
import { newAccount, setup } from './testing/setup.ts'

type Scoped = { projects: string[]; outside?: true; sources?: string[]; leftOut?: number }

for (const { name, state, sources, files, scoped = [] } of table) test(`the server chooses as the page does: ${name}`, () => {
  const stored = state as unknown as InputState
  const listed = files.map(fileId => ({ fileId }))
  assert.deepEqual(issueInputs(stored, 'ADV-1'), { sources, files: listed, leftOut: 0 })
  for (const { projects, ...want } of scoped as Scoped[]) assert.deepEqual(issueInputs(stored, 'ADV-1', projects), want.outside ? null : { sources: want.sources, files: listed, leftOut: want.leftOut }, projects.join())
})

test('an issue that is not there gives nothing', () => {
  assert.equal(issueInputs(table[0]!.state as unknown as InputState, 'ADV-9'), null)
})

async function office() {
  const s = await setup()
  const accountId = newAccount()
  const put = (collection: string, id: string, data: object) => s.records.mutate(accountId, 'browser', [{ mutationId: `${collection}-${id}`, collection, id, op: 'put', data: { ...data } }])
  const file = async (name: string) => (await s.files.put(accountId, { name, body: new TextEncoder().encode(name), source: 'upload' })).id
  await put('teams', 'open', { name: 'Open' })
  await put('projects', 'launch', { name: 'Launch', team: 'open', resources: ['guide'] })
  return { ...s, accountId, put, file }
}

test('the stored issue gives its documents and files, ready for a start', async () => {
  const s = await office()
  const [one, two] = [await s.file('notes.txt'), await s.file('notes.txt')]
  await s.put('issues', 'ADV-1', { title: 'Report', project: 'launch', files: [{ fileId: one, name: 'notes.txt' }, { fileId: two, name: 'notes.txt' }] })
  await s.put('issues', 'ADV-7', { title: 'Private', importedPrivate: true })
  await s.put('documents', 'guide', { title: 'Guide', body: [] })
  await s.put('documents', 'outline', { title: 'Outline', issue: 'ADV-1', project: 'launch', body: [] })
  await s.put('documents', 'copied', { title: 'Copied', project: 'launch', copiedFor: ['ADV-7'], body: [] })
  const all = await s.runs.issueInputs(s.accountId, 'ADV-1')
  assert.deepEqual(all, { sources: ['guide', 'outline'], inputs: [{ fileId: one, path: 'inputs/notes.txt' }, { fileId: two, path: 'inputs/notes (2).txt' }], leftOut: 0 })
  assert.deepEqual(await s.runs.issueInputs(s.accountId, 'ADV-1', { projects: ['launch'] }), { ...all, sources: ['outline'], leftOut: 1 })
  for (const [id, projects] of [['ADV-7', undefined], ['ADV-9', undefined], ['ADV-1', ['other']]] as const) assert.equal(await s.runs.issueInputs(s.accountId, id, projects && { projects }), null, id)
  const { sources, inputs } = all!
  const run = await s.start(s.accountId, { issueId: 'ADV-1', message: '', sources, inputs })
  assert.deepEqual(run.sources, ['guide', 'outline'])
})

test('another person of the workspace gives only what they may open', async () => {
  const s = await office()
  const colleague: AccountId = newAccount()
  await s.put('issues', 'ADV-1', { title: 'Report', project: 'launch' })
  await s.put('documents', 'private', { title: 'Mine', issue: 'ADV-1', owner: s.accountId, visibility: 'Only you', body: [] })
  await s.put('documents', 'outline', { title: 'Outline', issue: 'ADV-1', body: [] })
  const sourcesOf = async (person: AccountId) => (await s.runs.issueInputs(s.accountId, 'ADV-1', { person }))?.sources
  assert.deepEqual(await sourcesOf(s.accountId), ['outline', 'private'])
  assert.deepEqual(await sourcesOf(colleague), [])
  await s.put('people', colleague, { name: 'Ann', role: 'Member' })
  assert.deepEqual(await sourcesOf(colleague), ['outline'])
})

test('a stored list that is not a list counts as empty', async () => {
  const s = await office()
  await s.put('projects', 'odd', { name: 'Odd', team: 'open', resources: 'guide' })
  await s.put('issues', 'ADV-1', { title: 'Report', project: 'odd', files: 'none' })
  await s.put('documents', 'outline', { title: 'Outline', issue: 'ADV-1', access: 'all', body: [] })
  assert.deepEqual(await s.runs.issueInputs(s.accountId, 'ADV-1'), { sources: ['outline'], inputs: [], leftOut: 0 })
})
