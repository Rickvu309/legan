import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, WorkOrder } from '../../../../../shared/index.ts'
import { filesNamed, sameFiles } from './sameFiles.ts'

const p = (text: string, html?: string): Block => ({ id: text, type: 'p', text, ...(html && { html }) })
const order = (n: number, ...body: Block[]) => ({ key: `WO-${n}`, title: '', body, criteria: [] }) satisfies Pick<WorkOrder, 'key' | 'title' | 'body' | 'criteria'>

test('a path is found in a sentence, in code marks and before punctuation', () => {
  assert.deepEqual(filesNamed('Change src/export.ts, then (app/src/pages/List.tsx). Is it server/a.sql?'), ['src/export.ts', 'app/src/pages/List.tsx', 'server/a.sql'])
  assert.deepEqual(filesNamed('Change `src/export.ts`: it “src/b.ts”; and ./src/c.ts!'), ['src/export.ts', 'src/b.ts', 'src/c.ts'])
  assert.deepEqual(filesNamed('See src/export.ts:42 and src/list.ts#L10-L12.'), ['src/export.ts', 'src/list.ts'])
  assert.deepEqual(filesNamed('Move app/[slug]/(shop)/page.tsx and .github/workflows/ci.yml'), ['app/[slug]/(shop)/page.tsx', '.github/workflows/ci.yml'])
  assert.deepEqual(filesNamed('Read [the export](src/export.ts).'), ['src/export.ts'])
})

test('a bare file name counts only in code marks', () => {
  assert.deepEqual(filesNamed('Edit package.json with Node.js'), [])
  assert.deepEqual(filesNamed('Edit `package.json`, call `user.name` and `Node.js`'), ['package.json'])
})

test('addresses, folders and plain words with a slash are not files', () => {
  assert.deepEqual(filesNamed('Open https://example.com/src/export.ts or www.example.com/a.html or github.com/acme/app/export.ts'), [])
  assert.deepEqual(filesNamed('Mail ops@example.com/a.b and/or the client/server in src/export, e.g./i.e. 1.0/2.0'), [])
})

test('a deep path with a long name is a file, and a full address is not', () => {
  const path = 'docs-site/content/learn/tutorials/documents-and-decks/switch-between-reading-and-layout.mdx'
  assert.deepEqual(filesNamed(`Change ${path}:42, then \`${path}\`.`), [path])
  assert.deepEqual(filesNamed(`Open https://github.com/acme/app/blob/main/${path}?plain=1#L10-L12 or vscode://file/${path}`), [])
})

test('two work orders that name one file are found, whatever the case, with the first spelling', () => {
  assert.deepEqual(sameFiles([order(4, p('Change src/export.ts.')), order(7, p('Fix `SRC/Export.ts`')), order(9, p('Change src/other.ts'))]), ['WO-4 and WO-7 both name src/export.ts. Their pull requests may conflict.'])
  assert.deepEqual(sameFiles([order(4, p('src/a.ts and src/a.ts')), order(7, p('src/b.ts'))]), [])
})

test('code marks kept as formatting, titles, criteria, code and tables count', () => {
  const marked = order(4, p('Edit package.json', 'Edit <code>package.json</code>'))
  assert.deepEqual(sameFiles([marked, order(5, { id: 'c', type: 'code', text: 'cat package.json' })]), ['WO-4 and WO-5 both name package.json. Their pull requests may conflict.'])
  assert.deepEqual(sameFiles([{ ...order(4), title: 'Split src/a.ts' }, { ...order(5), criteria: [{ id: '1', text: 'src/a.ts is short' }] }, order(6, { id: 't', type: 'table', rows: [['src/a.ts']] })]), ['WO-4, WO-5 and WO-6 all name src/a.ts. Their pull requests may conflict.'])
})

test('files shared by the same work orders are one sentence, and a long list stays short', () => {
  const [first, second] = [4, 7].map(n => order(n, p('src/a.ts src/b.ts src/c.ts src/d.ts src/e.ts')))
  assert.deepEqual(sameFiles([first!, second!]), ['WO-4 and WO-7 both name src/a.ts, src/b.ts, src/c.ts and 2 more files. Their pull requests may conflict.'])
})

test('a long work order is read from its start, and only its first part', () => {
  const long = (n: number) => order(n, p('Change src/first.ts.'), p('Then check the list again. '.repeat(10_000)), p('Change src/last.ts.'))
  assert.deepEqual(sameFiles([long(4), long(7)]), ['WO-4 and WO-7 both name src/first.ts. Their pull requests may conflict.'])
})
