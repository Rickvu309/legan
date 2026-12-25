import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, FilesRead } from '../../../../../shared/index.ts'
import { filesLine, markedFiles } from './fileMarks.ts'

const body = (text: string): Block[] => [{ id: 'a', type: 'p', text }]
const read: FilesRead = { repository: 'github.com/acme/app', commit: 'abcdef0'.padEnd(40, '1'), files: [{ path: 'src/a.ts', mark: 'there' }, { path: 'src/b.ts', mark: 'new' }, { path: 'src/c.ts', mark: 'not_found' }] }
const marks = (text: string, from: FilesRead | undefined = read) => markedFiles(body(text), from).map(file => file.mark)

test('a mark comes only from the answer about that name, and a name that was added later was not looked up', () => {
  assert.deepEqual(marks('src/a.ts, src/b.ts (new), src/c.ts, src/d.ts'), ['there', 'new', 'not_found', 'not_looked_up'])
  assert.deepEqual(marks('src/a.ts (new)'), ['there'])
  assert.deepEqual(marks('src/b.ts and src/c.ts (new)'), ['not_looked_up', 'not_looked_up'])
  assert.deepEqual(markedFiles(body('src/a.ts, src/b.ts (new)'), undefined).map(file => file.mark), ['not_looked_up', 'not_looked_up'])
})

test('a word such as Node.js is listed only when a file has that name', () => {
  const names = 'Node.js, Next.js, Vue.js, D3.js and/or.if, stock.mjs (new)'
  const from = (mark: 'there' | 'not_found'): FilesRead => ({ ...read, files: names.replace(' (new)', '').split(/,? /).map(path => ({ path, mark })) })
  assert.deepEqual(markedFiles(body(names), undefined).map(file => file.path), ['stock.mjs'])
  assert.deepEqual(markedFiles(body(names), from('not_found')).map(file => file.path), ['stock.mjs'])
  assert.deepEqual(marks(names, from('there')), Array(6).fill('there'))
})

test('the line names the commit only when something was looked up, and says what to do', () => {
  const line = (text: string, from?: FilesRead) => filesLine(markedFiles(body(text), from), from)
  assert.equal(line('src/a.ts', read), 'Looked up in acme/app at abcdef0.')
  assert.match(line('src/c.ts', read), /at abcdef0\. Check the names that were not found, or write \(new\)/)
  assert.doesNotMatch(line('src/d.ts', read), /Looked up in/)
  assert.match(line('src/d.ts'), /^Legan looks names up when a chat/)
})
