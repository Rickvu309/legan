import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { codexTurn, plainWords } from '../install/codex-turn.mjs'

function codex(parts) {
  const input = []
  const asked = []
  for (let turn = codexTurn(input, 'look'); ; turn = codexTurn(input, 'look')) {
    if (!turn.next) return { said: turn.said, asked }
    const { name, arguments: words, call_id } = turn.next
    asked.push([name, JSON.parse(words)])
    const more = asked.length < parts.length
    const output = `Chunk ID: a${asked.length}\nWall time: 10.0000 seconds\n${more ? 'Process running with session ID 7' : 'Process exited with code 0'}\nOutput:\n${parts[asked.length - 1]}`
    input.push({ type: 'function_call', call_id }, { type: 'function_call_output', call_id, output })
  }
}

test('an answer of Codex in one part is read once', () => {
  assert.deepEqual(codex(['one\ntwo\n']), { said: 'one\ntwo\n', asked: [['exec_command', { cmd: 'look' }]] })
})

test('an answer of Codex in several parts is read to its end, and put together as it was', () => {
  const poll = ['write_stdin', { session_id: 7, chars: '' }]
  assert.deepEqual(codex(['way-0\nended-0:44:\nwa', '', 'y-1\nended-1:1:\n']), { said: 'way-0\nended-0:44:\nway-1\nended-1:1:\n', asked: [['exec_command', { cmd: 'look' }], poll, poll] })
})

test('what a command prints is never taken for a word of Codex', () => {
  const said = 'Process running with session ID 9\nOutput:\nProcess running with session ID 9\n'
  assert.deepEqual(codex([said]), { said, asked: [['exec_command', { cmd: 'look' }]] })
  assert.equal(codexTurn([{ type: 'function_call_output', output: 'It was refused.' }], 'look').said, 'It was refused.')
  assert.equal(codexTurn([{ type: 'function_call_output', output: [{ type: 'input_text', text: 'Output:\nin a list' }] }], 'look').said, 'in a list')
})

test('the head of every part is kept beside the answer', () => {
  const part = (head, said) => ({ type: 'function_call_output', output: `${head}\nOutput:\n${said}` })
  assert.equal(codexTurn([part('Process running with session ID 7', 'one'), part('Process exited with code 0', 'two')], 'look').heads, 'Process running with session ID 7\nProcess exited with code 0\n')
})

test('an answer is shown without folders and without the names of this computer', () => {
  assert.equal(plainWords('sh: /Users/made-up/x/look: refused\nHOME=/Users/made-up "~/keys" for made-up on shelf\nway-0\nended-0:126:\n', ['made-up', '', 'shelf']), 'sh: <path>: refused\nHOME=<path> "<path>" for <name> on <name>\nway-0\nended-0:126:')
})
