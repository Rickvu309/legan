import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutQuotedLines } from './ownWords.ts'
import { LINE_ENDS } from './testing/turns.ts'

test('a quoted line is not the person’s, whatever ends the line before it', () => {
  for (const end of LINE_ENDS) assert.equal(withoutQuotedLines(`mine${end}> theirs`).includes('theirs'), false, JSON.stringify(end))
  assert.equal(withoutQuotedLines('a > b\n> quote\nmine'), 'a > b\n\nmine')
})
