import assert from 'node:assert/strict'
import test from 'node:test'
import { contextKind, panelWork, suggestionsFor } from './panelContext.js'

test('work started from the panel on an issue belongs to that issue', () => {
  const input = panelWork({ prompt: 'Summarize this issue.', issue: 'ACC-10', project: 'q1', sources: ['ACC-10', 'doc-1'] })
  assert.equal(input.issue, 'ACC-10')
  assert.deepEqual(input.sources, ['doc-1'])
})

test('with the issue chip removed, the work is a general chat with no issue', () => {
  const input = panelWork({ prompt: 'What is due this week?', issue: null, sources: [] })
  assert.equal(input.issue, null)
  assert.deepEqual(input.sources, [])
})

test('the document on screen is the work’s document, never also a source', () => {
  const input = panelWork({ prompt: 'Make it shorter.', document: 'doc-1', sources: ['doc-1', 'doc-2', 'doc-2'] })
  assert.equal(input.document, 'doc-1')
  assert.deepEqual(input.sources, ['doc-2'])
})

test('only uploaded files travel with the work', () => {
  assert.deepEqual(panelWork({ prompt: 'x', files: [{ fileId: 'f1' }, { name: 'local.txt' }, null] }).files, [{ fileId: 'f1' }])
})

test('the item on screen picks at most three suggestions, and none elsewhere', () => {
  assert.equal(contextKind({ issue: 'ACC-10', document: 'doc-1' }), 'document')
  for (const context of [{ issue: 'ACC-10' }, { document: 'doc-1' }, { document: 'd', documentKind: 'deck' }, { document: 'd', documentKind: 'template' }, { project: 'q1' }]) {
    const list = suggestionsFor(context)
    assert.ok(list.length > 0 && list.length <= 3)
    for (const s of list) assert.ok(s.label.length <= 32 && /[.?]$/.test(s.prompt))
  }
  assert.deepEqual(suggestionsFor({}), [])
  assert.notDeepEqual(suggestionsFor({ document: 'd', documentKind: 'deck' }), suggestionsFor({ document: 'd' }))
})
