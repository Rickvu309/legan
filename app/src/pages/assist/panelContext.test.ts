import assert from 'node:assert/strict'
import test from 'node:test'
import { blankDocument, contextKind, documentSession, panelWork, suggestionsFor } from './panelContext.ts'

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

test('words quoted into a new chat name the document they stand in', () => {
  assert.deepEqual(panelWork({ prompt: 'x', document: 'doc-1', quote: { documentId: 'doc-1' } }).quote, { document: 'doc-1' })
  assert.equal('quote' in panelWork({ prompt: 'x' }), false)
})

test('only uploaded files travel with the work', () => {
  assert.deepEqual(panelWork({ prompt: 'x', files: [{ fileId: 'f1' }, { name: 'local.txt' }, null] }).files, [{ fileId: 'f1' }])
})

test('the item on screen picks at most three suggestions, and none elsewhere', () => {
  assert.equal(contextKind({ issue: 'ACC-10', document: 'doc-1' }), 'document')
  for (const context of [{ issue: 'ACC-10' }, { document: 'doc-1' }, { document: 'd', documentKind: 'deck' }, { document: 'd', documentKind: 'template' }, { project: 'q1' }] satisfies Parameters<typeof suggestionsFor>[0][]) {
    const list = suggestionsFor(context)
    assert.ok(list.length > 0 && list.length <= 3)
    for (const s of list) assert.ok(s.label.length <= 32 && /[.?]$/.test(s.prompt))
  }
  assert.deepEqual(suggestionsFor({}), [])
  assert.notDeepEqual(suggestionsFor({ document: 'd', documentKind: 'deck' }), suggestionsFor({ document: 'd' }))
})

test('a document opens on the latest conversation that made or changed it', () => {
  const sessions = [
    { id: 'old', document: 'doc-1', documents: ['doc-1'], createdAt: '2026-12-10T09:00:00.000Z', activities: [{ at: '2026-12-10T09:05:00.000Z' }] },
    { id: 'other', document: 'doc-2', documents: ['doc-2'], createdAt: '2026-12-18T09:00:00.000Z', activities: [{ at: '2026-12-18T09:05:00.000Z' }] },
    { id: 'changed', document: 'doc-3', documents: ['doc-3', 'doc-1'], createdAt: '2026-12-12T09:00:00.000Z', activities: [{ at: '2026-12-12T09:05:00.000Z' }] },
    { id: 'gone', document: 'doc-1', documents: ['doc-1'], archivedAt: '2026-12-17T00:00:00.000Z', createdAt: '2026-12-16T09:00:00.000Z', activities: [{ at: '2026-12-16T09:05:00.000Z' }] },
  ]
  assert.equal(documentSession(sessions, 'doc-1')?.id, 'changed')
  assert.equal(documentSession(sessions, 'doc-9'), null)
  assert.equal(documentSession(sessions, null), null)
})

test('a document with no text yet gets writing suggestions, not edits', () => {
  assert.equal(blankDocument({ body: [{ type: 'p', text: '' }, { type: 'h1', text: '  ' }] }), true)
  assert.equal(blankDocument({ body: [] }), true)
  assert.equal(blankDocument({ body: [{ type: 'p', text: 'Count the cold room on Mondays.' }] }), false)
  assert.equal(blankDocument({ body: [{ type: 'image', src: 'x' }] }), false)
  assert.equal(blankDocument({}), false)
  assert.deepEqual(suggestionsFor({ document: 'd1', documentKind: 'blank' }).map(s => s.label), ['Draft it from the title', 'Outline the sections'])
})

test('work from the panel keeps the person’s picks except for the issue and the open document', () => {
  const picks = { sources: ['ACC-10', 'outline', 'voice', 'plan'], addedByHand: ['ACC-10', 'outline', 'plan'] }
  assert.deepEqual(panelWork({ prompt: 'Check it', issue: 'ACC-10', document: 'outline', ...picks }), {
    prompt: 'Check it', issue: 'ACC-10', document: 'outline', project: null, sources: ['voice', 'plan'], addedByHand: ['plan'], files: [],
  })
})

test('work from the panel with only page sources keeps them as they came', () => {
  assert.deepEqual(panelWork({ prompt: 'Check it', document: 'outline', sources: ['outline', 'voice'] }), {
    prompt: 'Check it', issue: null, document: 'outline', project: null, sources: ['voice'], files: [],
  })
})
