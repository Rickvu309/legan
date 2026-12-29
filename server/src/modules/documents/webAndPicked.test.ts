import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { RunView } from '../runs/index.ts'
import { outsideSetup, p } from './testing/documents.ts'

const RULES = 'doc-rules'
const PICKED = { sources: [RULES], addedByHand: [RULES] }
const CHANGED = { 'documents/Shop rules.md': 'Be kind.\n\nOpen at nine.\n' }
const [BEFORE, AFTER] = ['Be kind.|Open at eight.', 'Be kind.|Open at nine.']

async function setup({ marked = false } = {}) {
  const s = await outsideSetup()
  await s.issue('ISS-1', { ...(marked && { outside: true }) })
  await s.newDocument(s.browser, RULES, { title: 'Shop rules', issue: 'ISS-1', body: [p('b1', 'Be kind.'), p('b2', 'Open at eight.')] })
  const allow = (address: string, more: object = {}) => s.ok(s.browser, 'POST', `/api/${address}/web`, { requestId: randomUUID(), allowed: true, ...more })
  const start = async (more: Record<string, unknown>) =>
    (await s.ok<{ run: RunView }>(s.browser, 'POST', '/api/runs', { requestId: randomUUID(), sessionId: randomUUID(), agent: 'claude', message: 'Open at nine', ...more })).run
  const textOf = async () => ((await s.doc(s.accountId, RULES)).data['body'] as { text: string }[]).map(({ text }) => text).join('|')
  const change = async (more: Record<string, unknown>) => {
    const run = await start({ ...PICKED, ...more })
    const spec = await s.runner.claim()
    assert.equal(spec.id, run.id)
    await s.runner.finish(spec, CHANGED)
    return { chosen: run.chosen, mode: spec.mode, web: spec.web, text: await textOf(), newest: (await s.versions(s.browser, RULES))[0]?.reason }
  }
  const webOf = async (collection: 'issues' | 'documents', id: string) => (await s.records.get<string>(s.accountId, collection, id))?.data?.['web'] ?? null
  return { ...s, allow, start, change, webOf }
}

const KEPT = { chosen: [RULES], mode: 'outside', text: BEFORE, newest: 'agent_not_applied' }

test('work on an issue that may use the web does not change a document that the person added by hand', async () => {
  const s = await setup({ marked: true })
  await s.allow('issues/ISS-1')
  assert.deepEqual(await s.change({ issueId: 'ISS-1' }), { ...KEPT, web: true })
})

test('work on a document that may use the web does not change another document that the person added by hand', async () => {
  const s = await setup()
  await s.newDocument(s.browser, 'doc-brief', { title: 'Brief', body: [p('b1', 'Their words.')], outside: true })
  await s.allow('documents/doc-brief', { seen: 0 })
  assert.deepEqual(await s.change({ documentId: 'doc-brief' }), { ...KEPT, web: true })
})

test('a document that the person added by hand is changed in the person’s own work, and no permission for the web is written', async () => {
  const s = await setup()
  const { mode, chosen, text, newest } = await s.change({ issueId: 'ISS-1' })
  assert.deepEqual({ mode, chosen, text, newest }, { mode: 'work', chosen: [RULES], text: AFTER, newest: 'agent' })
  assert.deepEqual([await s.webOf('issues', 'ISS-1'), await s.webOf('documents', RULES)], [null, null])
})

test('a document that the person added by hand gives no web to an issue with text from someone else', async () => {
  const s = await setup({ marked: true })
  assert.deepEqual(await s.change({ issueId: 'ISS-1' }), { ...KEPT, web: false })
  assert.equal(await s.webOf('issues', 'ISS-1'), null)
})

test('a document added by hand that may use the web itself does not bring the web to the work on an issue', async () => {
  const s = await setup()
  await s.newDocument(s.browser, 'doc-brief', { title: 'Brief', body: [p('b1', 'Their words.')], outside: true })
  await s.allow('documents/doc-brief', { seen: 0 })
  const run = await s.start({ issueId: 'ISS-1', sources: ['doc-brief'], addedByHand: ['doc-brief'] })
  assert.deepEqual([run.chosen, run.mode, run.web], [['doc-brief'], 'outside', false])
})
