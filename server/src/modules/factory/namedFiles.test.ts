import assert from 'node:assert/strict'
import { test } from 'node:test'
import { namedFiles } from './namedFiles.ts'

const named = (text: string) => namedFiles([{ id: 'a', type: 'p', text }]).map(({ path, sure }) => [path, sure])

test('a word longer than a path is not a file name, whatever it is made of', () => {
  const started = performance.now()
  for (const part of ['.', '(', ')', '[', './', ':1', '#L1', 'a.', 'a/', 'a-', '…']) for (const end of ['x', '', ')', '.ts']) assert.deepEqual(named(`${part.repeat(200_000 / part.length)}${end}`), [], part)
  assert.ok(performance.now() - started < 2000)
  assert.deepEqual(named(`src/${'a'.repeat(300)}.ts src/a.ts`), [['src/a.ts', true]])
})

test('a text of many words that are as long as a path is read quickly', () => {
  const started = performance.now()
  for (const part of ['.', '(', ')', '[', ':1', '#L1', 'a.', 'a/', '…']) assert.deepEqual(named(`${part.repeat(298 / part.length)}x `.repeat(4000)), [], part)
  assert.ok(performance.now() - started < 1500)
})

test('a word that can be the name of a product is sure only with a folder, or when it is marked new', () => {
  assert.deepEqual(named('Node.js, src/Node.js, and/or.if, stock.mjs (new)'), [['Node.js', false], ['src/Node.js', true], ['and/or.if', false], ['stock.mjs', true]])
})
