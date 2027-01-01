import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import type { RunFile } from '../runs/index.ts'
import { filesNamed } from './givenFiles.ts'
import { put, roundWith, sendWith, withFiles, withMade } from './testing/askFiles.ts'
import { asker, refusal } from './testing/asks.ts'
import { makes } from './testing/makes.ts'
import { toolsOf } from './testing/tools.ts'

const file = (fileId: string, path: string): RunFile => ({ fileId: fileId as FileId, path })
const named = (names: string[], all: RunFile[], closed: string[] = []) => filesNamed(names, all, 'message', async some => some.filter(({ fileId }) => !closed.includes(fileId)))
const idsOf = async (...asked: Parameters<typeof named>) => {
  const found = await named(...asked)
  assert.ok('files' in found, JSON.stringify(found))
  return found.files.map(({ fileId }) => fileId)
}
const refused = async (...asked: Parameters<typeof named>) => {
  const found = await named(...asked)
  assert.ok('refused' in found)
  return found.refused
}

test('a name is a path first, then a last name, and an id only when neither fits', async () => {
  const all = [file('one', 'dir/a.md'), file('two', 'one'), file('three', 'x/two'), file('four', 'b.md')]
  assert.deepEqual([await idsOf(['one'], all), await idsOf(['two'], all), await idsOf(['four'], all), await idsOf(['./dir/a.md'], all)], [['two'], ['three'], ['four'], ['one']])
})

test('one file named twice goes along once, and two versions of one path are refused', async () => {
  const all = [file('old', 'in/a.md'), file('new', 'in/a.md')]
  assert.deepEqual(await idsOf(['a.md', 'in/a.md', 'a.md'], all), ['new'])
  assert.match(await refused(['old', 'a.md'], all), /^“a\.md” is another version of a file in this list\. Name each file once\.$/)
})

test('a refusal names only files that are still open to the person', async () => {
  const all = [file('one', 'in/secret.md'), file('two', 'in/plan.md'), file('three', 'x/plan.md'), file('four', 'y/plan.md')]
  assert.doesNotMatch(await refused(['none.md'], all, ['one']), /secret/)
  assert.match(await refused(['none.md'], [all[0]!], ['one']), /It has none\./)
  const two = await refused(['plan.md'], all, ['four'])
  assert.match(two, /fits 2 files/)
  assert.doesNotMatch(two, /y\/plan/)
  assert.deepEqual(await idsOf(['plan.md'], all, ['three', 'four']), ['two'])
})

test('a file whose document became private is not named to the agent', async () => {
  const { s, main } = await withFiles({ 'secret.md': 'Text' }, { document: 'B' })
  const page = { title: 'Offer', blocks: [{ id: 'B-1', type: 'paragraph', text: 'Own' }] }
  await s.write('documents', 'B', page)
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  assert.doesNotMatch(await refusal(sendWith(s, main, ['unknown.md'])), /secret/)
  const { refuses } = await toolsOf(s, main.id)
  assert.match(await refuses('start_subagent', { subagents: [{ key: 'a', title: 'A', task: 'Read', files: ['unknown.md'] }] }), /no file named/)
})

async function inputsOfSub(s: Awaited<ReturnType<typeof withFiles>>['s']) {
  const { rows: [started] } = await s.platform.db.query<{ run: RunId }>('select run_id as run from subagents_starts order by n desc limit 1')
  return (await s.run(started!.run)).inputs.map(({ fileId }) => fileId)
}

test('a file that came again over three turns is the newest, for a question and for a sub-agent', async () => {
  const { s, main, inputs } = await withFiles({ 'a.md': 'FIRST' })
  await s.done(main)
  await s.done(await asker(s, { sessionId: main.sessionId, requestId: 'two', inputs: [await put(s, 'a.md', 'BETWEEN')] }))
  const third = await asker(s, { sessionId: main.sessionId, requestId: 'three', inputs })
  assert.match((await roundWith(s, third, ['a.md'], 'Yes.', 'ask')).copy.prompt, /FIRST/)
  await (await toolsOf(s, third.id)).begin({ files: ['a.md'] })
  assert.deepEqual(await inputsOfSub(s), [inputs[0]!.fileId])
})

test('a file that came again inside one turn is the newest, for a question and for a sub-agent', async () => {
  const { s, main, made } = await withMade('dir/a.md', 'FIRST')
  await makes(s, main, made.path, 'BETWEEN')
  assert.equal(await makes(s, main, made.path, 'FIRST'), made.fileId)
  assert.match((await roundWith(s, main, ['a.md'], 'Yes.', 'ask')).copy.prompt, /FIRST/)
  await (await toolsOf(s, main.id)).begin({ files: ['a.md'] })
  assert.deepEqual(await inputsOfSub(s), [made.fileId])
})
