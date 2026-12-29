import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoDocs, docTemplates } from './documentTemplates.ts'
import { applyChanges, blockLines, diffHunks, leganChanges, lineDiff, sameBlocks, titleFromPrompt } from './documentBlocks.ts'
import { documentContent } from './documentPages.ts'
import { houseLook, pageSetup } from './pageLook.ts'
import { toHtml } from './richText.ts'
import type { DraftBlock } from './documentBlocks.ts'
import type { Block, DocumentTemplate } from '../../../../../shared/index.ts'

const docs = demoDocs(0)
const byId = (id: string) => docs.find(d => d.id === id)!

test('lineDiff lists removals before additions and keeps context', () => {
  assert.deepEqual(lineDiff(['a', 'b', 'c'], ['a', 'x', 'c']).map(l => l.type), ['context', 'remove', 'add', 'context'])
})

test('diffHunks finds the risk table Legan added in version 3', () => {
  const doc = byId('lease-memo')
  const [v3, v2] = doc.versions
  const added = diffHunks(v2!.blocks, v3!.blocks).flatMap(h => h.lines).filter(l => l.type === 'add').map(l => l.text)
  assert.ok(added.includes('Rủi ro | Mức độ | Hành động | Hạn'))
  assert.deepEqual(diffHunks(v3!.blocks, doc.blocks), [])
})

test('checking guidelines adds the confidentiality line, and applying it keeps the rest', () => {
  const doc = byId('lease-memo')
  const changes = leganChanges(doc, { scope: 'document', prompt: 'Check against guidelines' })
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.block.by, 'legan')
  const next = applyChanges(doc.blocks, changes)
  assert.equal(next[0]!.text, 'Bảo mật, đặc quyền luật sư và khách hàng.')
  assert.ok(sameBlocks(next.slice(1), doc.blocks))
})

test('a selection edit only rewrites the selected words', () => {
  const doc = byId('cong-van-gia-han')
  const target = doc.blocks[3] as DraftBlock & { text: string }
  const start = target.text.indexOf('Do cần thêm thời gian')
  const end = target.text.indexOf(',', start)
  const [change] = leganChanges(doc, { scope: 'selection', prompt: 'Viết ngắn gọn hơn', selection: { blockId: target.id, start, end, text: target.text.slice(start, end) } })
  assert.equal(change!.target, target.id)
  assert.ok(change!.block.text!.endsWith(target.text.slice(end)))
  assert.notEqual(change!.block.text, target.text)
})

test('a selection edit keeps the bold and links outside the selection', () => {
  const target = { id: 'b1', type: 'p' as const, text: 'Read the brief. Về cơ bản, we ship today.', html: 'Read <a href="https://x.dev">the brief</a>. Về cơ bản, we ship <b>today</b>.' }
  const start = target.text.indexOf('Về'), end = target.text.indexOf(' today')
  const [change] = leganChanges({ blocks: [target] }, { scope: 'selection', prompt: 'Viết ngắn gọn hơn', selection: { blockId: 'b1', start, end, text: target.text.slice(start, end) } })
  assert.equal(change!.block.text, 'Read the brief. We ship today.')
  assert.equal(change!.block.html, 'Read <a href="https://x.dev">the brief</a>. We ship <b>today</b>.')
})

test('Layout and Word get heading levels, quotes, callouts, code and marks as their own types', () => {
  const doc = { title: 'T', body: [
    { id: 'a', type: 'h', level: 1, text: 'One' }, { id: 'b', type: 'h', text: 'Two' }, { id: 'c', type: 'h', level: 3, text: 'Three' },
    { id: 'd', type: 'p', text: 'Ship today', html: 'Ship <b>today</b>' }, { id: 'e', type: 'quote', text: 'Q' },
    { id: 'f', type: 'callout', text: 'C' }, { id: 'g', type: 'code', text: 'a\n  b' }, { id: 'h', type: 'mystery', text: 'M' },
  ] as Block[] }
  const { blocks } = documentContent(doc, { workspace: { name: 'W' }, issues: [], documents: [] })
  assert.deepEqual(blocks.map(b => b.type), ['title', 'h1', 'h', 'h3', 'p', 'quote', 'callout', 'code', 'p'])
  assert.ok(blocks.every(b => b.type !== 'picture' && pageSetup(houseLook).types[b.type]))
  assert.equal(toHtml(blocks[4]!.runs!), 'Ship <b>today</b>')
  assert.deepEqual(blockLines(doc.body.slice(4, 7)), ['> Q', 'C', 'a', '  b'])
})

test('page links keep the first matching title, block order and missing title fallbacks', () => {
  const body: Block[] = [
    { id: 'a', type: 'doc', ref: 'A' }, { id: 'b', type: 'issue', ref: 'A' },
    { id: 'c', type: 'issue', ref: 'missing' }, { id: 'd', type: 'doc', ref: 'missing' },
    { id: 'e', type: 'doc', ref: 'empty' }, { id: 'f', type: 'issue', ref: 'empty' },
    { id: 'g', type: 'doc', ref: 'A' }, { id: 'h', type: 'issue', ref: 'A' },
  ]
  const records = (title: string) => [{ id: 'A', title }, { id: 'A', title: 'Later' }, { id: 'empty', title: '' }, { id: 'empty', title: 'Ignored' }]
  const state = { workspace: { name: 'W' }, documents: records('Brief'), issues: records('Review') }
  const { blocks } = documentContent({ title: 'T', body }, state)
  assert.deepEqual(blocks.map(b => b.text), ['T', 'Brief', 'A Review', 'missing', 'Linked document', 'Linked document', 'empty', 'Brief', 'A Review'])
  assert.ok(blocks.slice(1).every(b => b.type === 'p'))
})

test('page links skip unused lists and stop scanning once all requested titles are found', () => {
  let reads = 0
  const other = { get id() { reads++; return 'other' }, title: 'Other' }
  const issue = { id: 'A', title: 'Review' }
  const state = { workspace: { name: 'W' }, documents: [other], issues: [other, issue, { id: 'B', title: 'Ship' }, other] }
  const body: Block[] = [{ id: 'a', type: 'issue', ref: 'B' }, { id: 'b', type: 'issue', ref: 'A' }, { id: 'c', type: 'issue', ref: 'B' }]
  const render = (links: Block[]) => documentContent({ title: 'T', body: links }, state).blocks.map(b => b.text)
  assert.deepEqual(render(body), ['T', 'B Ship', 'A Review', 'B Ship'])
  assert.equal(reads, 1)
  issue.title = 'Sign'
  assert.deepEqual(render([body[1]!]), ['T', 'A Sign'])
  assert.equal(reads, 2)
})

test('built-in template outlines are plain data, so the synced copy keeps them', () => {
  const synced: DocumentTemplate[] = JSON.parse(JSON.stringify(docTemplates))
  const memo = synced.find(t => t.id === 'legal-memo')
  assert.deepEqual(memo!.blocks!.filter(b => b.type === 'h').map(b => b.text), ['I. Tóm tắt', 'II. Vấn đề pháp lý', 'III. Cơ sở pháp lý', 'IV. Khuyến nghị'])
  for (const t of synced) assert.ok(t.blocks!.length > 0, t.id)
})

test('a long first line without spaces gives a title that ends with a whole character', () => {
  for (const [sign, room] of [['👋', 1], ['👨‍👩‍👧', 4], ['Ễ'.normalize('NFD'), 2]] as const) {
    const before = 'X'.repeat(80 - room)
    assert.equal(titleFromPrompt(`${before}${sign}more`), `${before}…`)
  }
})

test('another chart kind is a change, and an equal chart is not', () => {
  const chart = (chartKind?: DraftBlock['chartKind']): DraftBlock[] => [{ id: 'c', type: 'table', ...(chartKind && { chartKind }), rows: [['', 'Net'], ['Q1', '1']] }]
  assert.equal(sameBlocks(chart('bar'), chart('bar')), true)
  assert.equal(sameBlocks(chart('bar'), chart('line')), false)
  assert.equal(sameBlocks(chart('bar'), chart()), false)
})
