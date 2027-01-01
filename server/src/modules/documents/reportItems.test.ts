import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIMITS } from './limits.ts'
import { markdownToBlocks } from './markdown.ts'

test('a report with more items than Legan can keep is refused with that reason', () => {
  const section = 'Plan\n\n- Work\n  - Review\n- Finish\n\n'
  const report = section.repeat(LIMITS.blocks / 4)
  const accepted = markdownToBlocks(report)
  assert.ok(accepted.ok)
  assert.equal(accepted.value.length, LIMITS.blocks)
  const refused = markdownToBlocks(report + 'Summary', { newBlockId: () => assert.fail('A refused report needs no new block ids') })
  assert.deepEqual(refused, {
    ok: false,
    problems: [{ path: [], where: 'document', message: `document is too long: at most ${LIMITS.blocks.toLocaleString('en-US')} items` }],
  })
})

test('the item limit counts a code block, a table, a quote and a paragraph once each', () => {
  const lines = LIMITS.blocks + 1
  const code = '- A\n'.repeat(lines)
  const row = '| A | B | C | D | E |\n'
  const table = row + '|---|---|---|---|---|\n' + row.repeat(Math.floor(LIMITS.blocks / 5))
  for (const [type, report] of Object.entries({ table, quote: '> A\n'.repeat(lines), p: 'A\n'.repeat(lines), code: '~~~\n' + code + '~~~' })) {
    const read = markdownToBlocks(report)
    assert.ok(read.ok, type)
    assert.deepEqual(read.value.map(block => block.type), [type])
  }
})
