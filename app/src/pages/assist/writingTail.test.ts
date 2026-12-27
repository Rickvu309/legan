import assert from 'node:assert/strict'
import test from 'node:test'
import { showsWriting, writingTail } from './writingTail.ts'

const rows = (n: number, row: (i: number) => string) => Array.from({ length: n }, (_, i) => row(i)).join('\n')

test('a short file is shown whole, and a long one by its last few KB, starting on a line', () => {
  const brief = rows(60, i => `Line ${i}`)
  assert.equal(writingTail(brief), brief)
  const long = rows(4000, i => `Line ${i} of a long handbook`)
  const tail = writingTail(long)
  assert.ok(tail.length <= 6144, String(tail.length))
  assert.ok(long.endsWith(tail))
  assert.match(tail, /^Line \d+ of a long handbook\n/)
})

test('the start holds still while the end grows, so what is on screen is not drawn again for every word', () => {
  const long = rows(1000, i => `Line ${i} of a long handbook`)
  const starts = new Set(Array.from({ length: 1000 }, (_, i) => writingTail(long + 'x'.repeat(i)).slice(0, 30)))
  assert.ok(starts.size <= 2, String(starts.size))
})

test('a table or a code block longer than the tail keeps its first lines, so it still reads as one', () => {
  const table = writingTail('# Rent\n\n| Building | Price |\n| --- | --- |\n' + rows(2000, i => `| Building ${i} | ${i} |`))
  assert.match(table, /^\| Building \| Price \|\n\| --- \| --- \|\n\| Building \d+ \| \d+ \|\n/)
  const code = writingTail('# Script\n\n```js\n' + rows(2000, i => `const a${i} = ${i}`))
  assert.match(code, /^```js\nconst a\d+ = \d+\n/)
  const after = writingTail('```js\nlet a\n```\n' + rows(2000, i => `Line ${i}`))
  assert.match(after, /^Line \d+\n/)
})

test('one very long line is cut too', () => {
  assert.ok(writingTail('word '.repeat(40_000)).length <= 6144)
})

test('the text of a JSON file is never shown while it is written, and other files still are', () => {
  for (const label of ['Writing checks.json', 'Editing deck.json', 'Writing out/Template.JSON', 'Writing rows.jsonl', 'Writing sums.ipynb']) assert.equal(showsWriting(label), false, label)
  for (const label of ['Writing brief.md', 'Writing notes.txt', 'Editing theme.ts', 'Writing json notes.md']) assert.equal(showsWriting(label), true, label)
})
