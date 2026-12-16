// Version comparison and simulated Legan edits. Run from app/: node --test src/pages/workspace/documents/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoDocs } from './documentTemplates.js'
import { applyChanges, diffHunks, leganChanges, lineDiff, sameBlocks } from './documentBlocks.js'

const docs = demoDocs(0)
const byId = id => docs.find(d => d.id === id)

test('lineDiff lists removals before additions and keeps context', () => {
  assert.deepEqual(lineDiff(['a', 'b', 'c'], ['a', 'x', 'c']).map(l => l.type), ['context', 'remove', 'add', 'context'])
})

test('diffHunks finds the risk table Legan added in version 3', () => {
  const doc = byId('lease-memo')
  const [v3, v2] = doc.versions
  const added = diffHunks(v2.blocks, v3.blocks).flatMap(h => h.lines).filter(l => l.type === 'add').map(l => l.text)
  assert.ok(added.includes('Rủi ro | Mức độ | Hành động | Hạn'))
  assert.deepEqual(diffHunks(v3.blocks, doc.blocks), [])
})

test('checking guidelines adds the confidentiality line, and applying it keeps the rest', () => {
  const doc = byId('lease-memo')
  const changes = leganChanges(doc, { scope: 'document', prompt: 'Check against guidelines' })
  assert.equal(changes.length, 1)
  assert.equal(changes[0].block.by, 'legan')
  const next = applyChanges(doc.blocks, changes)
  assert.equal(next[0].text, 'Bảo mật, đặc quyền luật sư và khách hàng.')
  assert.ok(sameBlocks(next.slice(1), doc.blocks))
})

test('a selection edit only rewrites the selected words', () => {
  const doc = byId('cong-van-gia-han')
  const target = doc.blocks[3]
  const start = target.text.indexOf('Do cần thêm thời gian')
  const end = target.text.indexOf(',', start)
  const [change] = leganChanges(doc, { scope: 'selection', prompt: 'Viết ngắn gọn hơn', selection: { blockId: target.id, start, end, text: target.text.slice(start, end) } })
  assert.equal(change.target, target.id)
  assert.ok(change.block.text.endsWith(target.text.slice(end)))
  assert.notEqual(change.block.text, target.text)
})
