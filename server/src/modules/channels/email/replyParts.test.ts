import assert from 'node:assert/strict'
import { test } from 'node:test'
import { headers, reply } from '../testing/replyParts.ts'
import { withoutQuote } from './large.ts'
import { saysSomething, withoutForwardLine } from './words.ts'

test('a memo reply keeps the lines the editor wrote in order', async () => {
  for (const [header, above, inside, below] of [
    [headers.gmail, 'Use 2026.\n\nAnd drop the annex please.', '', ''],
    [headers.french, 'Keep both pages.', '', ''],
    [headers.vietnamese, '', '2026', ''],
    [headers.vietnameseWrapped, 'Dùng năm 2026.', 'Giữ lại phụ lục.', 'Gửi cho cả nhóm.'],
    [headers.vietnamese, '', '', 'For the board, 12 pages.'],
  ] as const) {
    for (const sign of ['> ', '>']) {
      const text = reply(header, sign, above, inside, below)
      const split = await withoutQuote(text, error => assert.fail(String(error)))
      assert.ok(saysSomething({ text, subject: 'Re: Memo', name: 'Editor', files: [] }))
      assert.deepEqual(withoutForwardLine(split).split('\n').filter(Boolean), [above, inside, below].join('\n').split('\n').filter(Boolean))
    }
  }
})
