import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Doc } from '../../../../../shared/index.ts'
import { wasTold } from '../../../lib/told/told.ts'
import { belongsTo, canNest, documentRows, documentTree, editorOf, nestingSaved } from './model.ts'

const doc = (id: string, changes: Partial<Doc> = {}): Doc => ({ id, title: id, owner: 'mv', project: 'p', ...changes })
const shape = (docs: Doc[], order: 'newest' | 'name' = 'newest') => documentRows(documentTree('p', docs, order)).map(one => [one.label, one.depth, one.last])

test('a document belongs by its project, by a link, or through the document it sits in', () => {
  const documents = [doc('own'), doc('linked', { project: 'other' }), doc('page', { project: null, parent: 'linked' }), doc('away', { project: 'other', parent: 'own' }), doc('loose', { project: null })]
  const here = belongsTo({ id: 'p', resources: ['linked'] }, documents)
  assert.deepEqual(documents.filter(one => here(one.id)).map(one => one.id), ['own', 'linked', 'page'])
  assert.equal(here('missing'), false)
})

test('a new page brings its parent to the top, and A to Z sorts every level', () => {
  const documents = [doc('page 10', { parent: 'Báo cáo' }), doc('Ăn'), doc('page 2', { parent: 'Báo cáo' }), doc('Báo cáo')]
  assert.deepEqual(shape(documents), [['Báo cáo', 0, false], ['page 10', 1, false], ['page 2', 1, true], ['Ăn', 0, true]])
  assert.deepEqual(shape(documents, 'name').map(one => one[0]), ['Ăn', 'Báo cáo', 'page 2', 'page 10'])
})

test('no document is lost when its parent is hidden or two hold each other', () => {
  assert.deepEqual(shape([doc('orphan', { parent: 'hidden' }), doc('a', { parent: 'b' }), doc('b', { parent: 'a' }), doc('c', { parent: 'a' })]),
    [['orphan', 0, false], ['a', 0, false], ['c', 1, true], ['b', 0, true]])
})

test('the row names who edited last', () => {
  assert.equal(editorOf(doc('x', { touched: 1, editor: 'ln' })), 'ln')
  assert.equal(editorOf(doc('x', { owner: null, createdBy: 'legan' })), 'legan')
  assert.equal(editorOf(doc('x', { updatedBy: 'hp' })), 'hp')
})

test('a document moves into another one, and out again only while it still belongs to the project', () => {
  const documents = [doc('a'), doc('b'), doc('page', { project: null, parent: 'a' })]
  const project = { id: 'p', resources: [] }
  assert.equal(canNest(project, { id: 'b', parent: 'a' }, documents), true)
  assert.equal(canNest(project, { id: 'page', parent: 'a' }, documents), false)
  assert.equal(canNest(project, { id: 'page', parent: null }, documents), false)
  assert.equal(canNest(project, { id: 'b', parent: null }, [...documents.slice(0, 1), doc('b', { parent: 'a' })]), true)
})

test('a move Legan refused is told apart from one it saved', async () => {
  const client = (refuses: string | null, parent: string | null) => {
    let tell: (change: { collection: string; id: string; data?: Record<string, unknown> }) => void = () => {}
    let off = false
    const change = { collection: 'documents', id: refuses ?? '', data: { parent } }
    return {
      onRefused: (fn: typeof tell) => { tell = fn; return () => { off = true } },
      idle: async () => { if (refuses) tell(change) },
      copy: () => ({ data: { parent } }),
      off: () => off,
      told: () => wasTold(change),
    }
  }
  const refused = client('a', null)
  assert.equal(await nestingSaved(refused, 'a', 'b'), false)
  assert.deepEqual([refused.off(), refused.told()], [true, true])
  const other = client('other', null)
  assert.deepEqual([await nestingSaved(other, 'a', 'b'), other.told()], [true, false])
  assert.equal(await nestingSaved(client('a', 'b'), 'a', 'b'), true)
  assert.equal(await nestingSaved(client(null, 'b'), 'a', 'b'), true)
})
