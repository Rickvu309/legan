import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { syncRead } from './read.ts'
import { writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type File = Data & { id: string }

const file = (id: string, more: Data = {}): File => ({ id, fileId: id, name: `${id}.docx`, kind: 'docx', size: 100, addedAt: '2026-12-01', addedBy: 'me', usedByLegan: true, text: 'ok', lineCount: 12, truncated: false, excerpt: [`First line of ${id}`, 'Second line'], ...more })
const FILES = [file('brief'), file('budget'), file('notes', { text: 'none', lineCount: 0 })]
const switchedOff = (files: File[]) => files.map(one => (one.id === 'brief' ? { ...one, usedByLegan: false } : one))
const withoutText = ({ text: _text, excerpt: _excerpt, ...rest }: File) => rest

async function setup(t: TestContext) {
  const s = await writers(t)
  await s.put('projects', 'p', { id: 'p', name: 'Launch', files: FILES })
  const read = async () => {
    const snapshot = await syncRead(s.db, s.people, s.readerOf(s.owner)).snapshot()
    return snapshot?.value.records.find(one => one.collection === 'projects' && one.id === 'p')?.data ?? assert.fail()
  }
  const save = async (...change: Parameters<typeof s.one> extends [unknown, ...infer Rest] ? Rest : never) => (await s.records.mutateInParts(s.readerOf(s.owner), s.mutations([change])))?.[0] ?? assert.fail()
  const files = async () => (await s.stored('p', 'projects'))?.data?.['files']
  const project = await read()
  assert.deepEqual(project['files'], FILES.map(withoutText))
  const saveFrom = (from: readonly File[], to: readonly File[]) => save('patch', 'projects', 'p', { files: to }, { from: { files: from } })
  return { ...s, project, listed: project['files'] as File[], save, saveFrom, files }
}

test('an ordinary save of a project’s file list by an owner beside other people goes through, and every file keeps its text', async t => {
  const s = await setup(t)
  const answer = await s.saveFrom(s.listed, switchedOff(s.listed))
  assert.equal(answer.status, 'applied')
  assert.deepEqual(await s.files(), switchedOff(FILES))
})

test('a whole project put back by an owner beside other people keeps the text of its files', async t => {
  const s = await setup(t)
  const answer = await s.save('put', 'projects', 'p', { ...s.project, name: 'Second launch' })
  assert.equal(answer.status, 'applied')
  assert.equal((await s.stored('p', 'projects'))?.data?.['name'], 'Second launch')
  assert.deepEqual(await s.files(), FILES)
})

test('a file taken off the list goes, and a file added to it comes with its own text', async t => {
  const s = await setup(t)
  const added = file('added', { text: 'waiting', excerpt: undefined })
  const next = [added, ...s.listed.filter(one => one.id !== 'budget')]
  assert.equal((await s.saveFrom(s.listed, next)).status, 'applied')
  const { excerpt: _none, ...waiting } = added
  assert.deepEqual(await s.files(), [waiting, ...FILES.filter(one => one.id !== 'budget')])
  assert.equal((await s.save('put', 'projects', 'p', { ...s.project, files: [] })).status, 'applied')
  assert.deepEqual(await s.files(), [])
})

test('a text that comes with the list is written, and another file under an old entry gets no text of the one before', async t => {
  const s = await setup(t)
  const [brief, budget, notes] = s.listed
  const next = [{ ...brief, text: 'waiting', excerpt: ['New first line'] }, { ...budget, fileId: 'other' }, notes] as File[]
  assert.equal((await s.saveFrom(s.listed, next)).status, 'applied')
  assert.deepEqual(await s.files(), [{ ...FILES[0], text: 'waiting', excerpt: ['New first line'] }, { ...budget, fileId: 'other' }, FILES[2]])
})

test('a save from an older list, or from another text than the stored one, is a conflict', async t => {
  const s = await setup(t)
  const theirs = s.listed.toReversed()
  assert.equal((await s.saveFrom(s.listed, theirs)).status, 'applied')
  const now = await s.files()
  assert.deepEqual(now, FILES.toReversed())
  assert.equal((await s.saveFrom(s.listed, switchedOff(s.listed))).status, 'conflict')
  assert.equal((await s.saveFrom(theirs.map(one => ({ ...one, text: 'waiting' })), switchedOff(theirs))).status, 'conflict')
  assert.deepEqual(await s.files(), now)
})

test('a deleted project made again from what its reader got keeps the text of its files', async t => {
  const s = await setup(t)
  assert.equal((await s.save('delete', 'projects', 'p')).status, 'applied')
  assert.equal((await s.save('put', 'projects', 'p', s.project)).status, 'applied')
  assert.deepEqual(await s.files(), FILES)
})

test('no answer to a save of the files tells a text its reader did not get', async t => {
  const s = await setup(t)
  const same = { mutationId: 'twice' }
  const next = switchedOff(s.listed)
  const answers = [
    await s.save('patch', 'projects', 'p', { files: next }, { ...same, from: { files: s.listed } }),
    await s.save('patch', 'projects', 'p', { files: next }, { ...same, from: { files: s.listed } }),
    await s.saveFrom(s.listed, s.listed.toReversed()),
    await s.save('put', 'projects', 'p', { ...s.project }, { baseRev: 1 }),
    await s.save('put', 'projects', 'p', { ...s.project }),
  ]
  assert.deepEqual(answers.map(({ status }) => status), ['applied', 'duplicate', 'conflict', 'conflict', 'applied'])
  for (const answer of answers) {
    const { record } = answer.status === 'duplicate' ? answer.first : answer
    const files = record?.data?.['files']
    assert.ok(Array.isArray(files) && files.length === FILES.length)
    assert.doesNotMatch(JSON.stringify(answer), /"text"|"excerpt"|First line/)
  }
  assert.deepEqual(await s.files(), FILES)
})

test('one person alone takes the text of a file away with a whole project, as before', async t => {
  const s = await writers(t, { together: false })
  const alone = s.readerOf(s.owner)
  await s.records.mutateInParts(alone, s.mutations([['put', 'projects', 'p', { id: 'p', name: 'Launch', files: FILES }]]))
  const bare = FILES.map(withoutText)
  const [late, whole] = await s.records.mutateInParts(alone, s.mutations([['patch', 'projects', 'p', { files: switchedOff(bare) }, { from: { files: bare } }], ['put', 'projects', 'p', { id: 'p', name: 'Launch', files: bare }]])) ?? []
  assert.deepEqual([late?.status, whole?.status], ['conflict', 'applied'])
  assert.deepEqual((await s.stored('p', 'projects'))?.data?.['files'], bare)
})
