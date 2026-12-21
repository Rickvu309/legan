import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchedLine, plainLine } from './snippet.ts'

test('a quoted chat reply gives the plain line that matched', () => {
  const asked = '> **Summary**\n> The request came with 0 files.\n\nIs this part clear for the client?'
  assert.equal(matchedLine([asked], ['clear']), 'Is this part clear for the client?')
  assert.equal(matchedLine([asked], ['summary']), 'Summary')
  assert.equal(matchedLine([asked], ['request']), 'The request came with 0 files.')
})

test('markdown marks leave the words and drop the marks', () => {
  const cases: [string, string][] = [
    ['## Billing contact', 'Billing contact'],
    ['> > Nested quote here', 'Nested quote here'],
    ['**Bold** and __strong__ words', 'Bold and strong words'],
    ['*Italic* and _soft_ words', 'Italic and soft words'],
    ['- A list item', 'A list item'],
    ['* Another item', 'Another item'],
    ['12. Numbered step', 'Numbered step'],
    ['- [x] Done task', 'Done task'],
    ['See [the contract](https://example.test/c) now', 'See the contract now'],
    ['![Signed page](https://example.test/p.png)', 'Signed page'],
    ['Run `npm test` first', 'Run npm test first'],
    ['~~Old~~ new price', 'Old new price'],
    ['| Client | Due |', 'Client, Due'],
    ['Escaped \\*star\\* stays', 'Escaped *star* stays'],
    ['file_name_here stays whole', 'file_name_here stays whole'],
    ['2 * 3 = 6', '2 * 3 = 6'],
  ]
  for (const [raw, plain] of cases) assert.equal(plainLine(raw), plain, raw)
})

test('lines that are only marks give nothing', () => {
  for (const raw of ['---', '***', '```js', '```', '|---|:---:|', '>', '#']) assert.equal(plainLine(raw), '', raw)
})

test('a matched line in a document reads as plain words and keeps the term', () => {
  const lines = ['# Onboarding', '| Step | Owner |', '|---|---|', '| **Billing contact** | Finance |']
  assert.equal(matchedLine(lines, ['billing', 'contact']), 'Billing contact, Finance')
})

test('a long line is cut before the term and says so', () => {
  const line = '**' + 'word '.repeat(20) + 'needle** at the end'
  const got = matchedLine([line], ['needle'])!
  assert.ok(got.startsWith('…'))
  assert.ok(!got.includes('*'))
  assert.ok(got.includes('needle at the end'))
})

test('no line matches gives nothing', () => {
  assert.equal(matchedLine(['## Nothing here'], ['zzq']), undefined)
  assert.equal(matchedLine(undefined, ['zzq']), undefined)
})
