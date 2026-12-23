import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksOfWords, markedLines, oneLine, pickedQuote, quoteOf, quotedBody, titleFrom } from './words.ts'

const said = (text: string, quote: string | null = null) => ({ key: 'FB-1', title: 'T', body: blocksOfWords(text), quote })

test('a title comes from the first sentence and stays short', () => {
  assert.equal(titleFrom('The export is empty. I tried twice.\nMore'), 'The export is empty')
  assert.equal(titleFrom('Why is it so slow? Please help'), 'Why is it so slow?')
  assert.equal(titleFrom(`${'word '.repeat(40)}`).length <= 80, true)
  assert.equal(titleFrom('x'.repeat(200)), `${'x'.repeat(79)}…`)
  assert.equal(titleFrom('\n \n'), '')
})

test('a quote is only what the person said, or all of it', () => {
  assert.equal(quoteOf(said('One. Two.\nThree.', 'Two. Three.')), 'Two. Three.')
  assert.equal(pickedQuote(said('One.', 'Never said')), null)
  assert.equal(quoteOf(said('One.', 'Never said')), 'One.')
  assert.equal(quoteOf(said('')), 'T')
  assert.deepEqual(markedLines(blocksOfWords('a big  cat\nsat down'), 'cat sat').map(line => [line.before, line.marked, line.after]), [['a big ', 'cat', ''], ['', 'sat', ' down']])
  assert.deepEqual(markedLines(blocksOfWords('a'), null), [{ before: 'a', marked: '', after: '' }])
})

test('strange characters leave no trace and break no line', () => {
  assert.equal(oneLine(' a\u202E\u2028b\t\u0000c '), 'a b c')
  assert.deepEqual(quotedBody([], [said('a\u2029b')], 'THM-1').map(block => block.type), ['h', 'quote', 'quote', 'p'])
})
