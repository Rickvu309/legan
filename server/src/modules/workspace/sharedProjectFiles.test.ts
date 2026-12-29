import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { syncRead } from './read.ts'
import { writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type File = Data & { id: string }

const REPAIR = 'a save keeps what its reader did not get'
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
  return { ...s, project, listed: project['files'] as File[], save, files }
}

test('an ordinary save of a project’s file list by an owner beside other people goes through, and every file keeps its text', async t => {
  t.todo(REPAIR)
  const s = await setup(t)
  const answer = await s.save('patch', 'projects', 'p', { files: switchedOff(s.listed) }, { from: { files: s.listed } })
  assert.equal(answer.status, 'applied')
  assert.deepEqual(await s.files(), switchedOff(FILES))
})

test('a whole project put back by an owner beside other people keeps the text of its files', async t => {
  t.todo(REPAIR)
  const s = await setup(t)
  const answer = await s.save('put', 'projects', 'p', { ...s.project, name: 'Second launch' })
  assert.equal(answer.status, 'applied')
  assert.equal((await s.stored('p', 'projects'))?.data?.['name'], 'Second launch')
  assert.deepEqual(await s.files(), FILES)
})
