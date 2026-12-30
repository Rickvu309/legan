import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { isReplaced } from './diff.ts'

const block = (id: string, text: string): Block => ({ id, type: 'p', text })
const EMPTY = block('e', ' ')
const OLD = [block('a', 'Send each client one email.'), block('b', 'Stop when they pay.')]
const NEW = [block('c', 'Call the customer.'), block('d', 'Write down the answer.')]

test('a text is replaced only when nothing of the earlier one is left', () => {
  const cases: [string, Block[], Block[], boolean][] = [
    ['all of it', OLD, NEW, true],
    ['each paragraph written again in its place', OLD, [block('a', 'Call the customer.'), block('b', 'Write down the answer.')], true],
    ['the first text', [EMPTY], NEW, true],
    ['one paragraph stays', OLD, [...NEW, OLD[0]!], false],
    ['one paragraph stays under another id', OLD, [...NEW, { ...OLD[0]!, id: 'z' }], false],
    ['one word of the only paragraph', [OLD[0]!], [block('a', 'Send each client two email.')], false],
    ['only a type', [OLD[0]!], [{ id: 'a', type: 'quote', text: 'Send each client one email.' }], false],
    ['only added', OLD, [...OLD, ...NEW], false],
    ['only removed', OLD, [], false],
    ['only an empty line stays', [...OLD, EMPTY], [...NEW, EMPTY], true],
  ]
  for (const [name, before, after, expected] of cases) assert.equal(isReplaced(before, after), expected, name)
})
