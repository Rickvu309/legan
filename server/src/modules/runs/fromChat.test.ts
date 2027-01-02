import assert from 'node:assert/strict'
import { test } from 'node:test'
import { givesLess } from './judged.ts'

const CASES = [
  ['work', true, false, false, false], ['work', true, false, true, false], ['work', true, true, false, true], ['work', true, true, true, true],
  ['work', false, false, false, false], ['work', false, true, false, true],
  ['outside', true, false, false, false], ['outside', true, false, true, true], ['outside', true, true, false, true], ['outside', true, true, true, true],
  ['outside', false, false, false, false], ['outside', false, false, true, false], ['outside', false, true, false, false], ['outside', false, true, true, false],
] as const

for (const [mode, web, outside, sawChats, less] of CASES) for (const isOutside of [false, true]) {
  const isLess = less || (isOutside && mode === 'work')
  test(`a start gives ${isLess ? 'less than' : 'all of'} what a turn has in mode ${mode} ${web ? 'with' : 'without'} the web and ${isOutside ? 'with' : 'without'} text from outside by now, when the writer ${outside ? 'holds' : 'holds no'} text from outside and one of them ${sawChats ? 'saw' : 'saw no'} other chats`, () => {
    assert.equal(givesLess({ mode, web, isOutside }, { outside }, sawChats), isLess)
  })
}
