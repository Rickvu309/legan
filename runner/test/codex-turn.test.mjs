import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { answerLine, builtSaid, codexAnswers, codexTurn, endOf, faultLines, keyLooks, lookReport, ranLine, refusedLines, startsLine } from '../install/codex-turn.mjs'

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

function standIn(commands, limit) {
  const input = [{ type: 'message', role: 'user' }]
  const asked = []
  for (let turn = 0; ;) {
    const { answers, more } = codexAnswers(input, limit)
    if (!more && turn === commands.length) return { answers: [...answers.values()], asked }
    const { call_id, name } = more ?? { call_id: `call_${++turn}`, name: 'exec_command' }
    if (more) assert.deepEqual(JSON.parse(more.arguments), { session_id: turn, chars: '' })
    asked.push([call_id, name])
    const parts = commands[turn - 1]
    const at = asked.filter(([id]) => id.split('-')[0] === `call_${turn}`).length - 1
    const ends = parts.at(-1) !== null && at >= parts.length - 1
    input.push({ type: 'function_call', call_id, name }, { type: 'function_call_output', call_id, output: `Chunk ID: a1\nWall time: 10.0 seconds\n${ends ? 'Process exited with code 0' : `Process running with session ID ${turn}`}\nOutput:\n${parts[at] ?? ''}` })
  }
}

test('a command that runs longer than Codex waits is asked again until it ends, and its answer is whole', () => {
  const slow = [['', 'an alias\ngit-', 'ended-0\n']]
  assert.deepEqual(standIn(slow, 0).answers.map(({ said, open }) => [said, open]), [['', '1']])
  const { answers, asked } = standIn(slow)
  assert.deepEqual(answers.map(({ said, open, code, again }) => ({ said, open, code, again })), [{ said: 'an alias\ngit-ended-0\n', open: undefined, code: '0', again: 2 }])
  assert.deepEqual(asked, [['call_1', 'exec_command'], ['call_1-again-1', 'write_stdin'], ['call_1-again-2', 'write_stdin']])
})

test('a command that ends at once is asked once, and every command keeps its place', () => {
  const { answers, asked } = standIn([['one'], ['', 'two'], ['three']])
  assert.deepEqual(answers.map(({ id, said, again }) => [id, said, again]), [['call_1', 'one', 0], ['call_2', 'two', 1], ['call_3', 'three', 0]])
  assert.deepEqual(asked.map(([id]) => id), ['call_1', 'call_2', 'call_2-again-1', 'call_3'])
})

test('a command that never ends is asked a limited number of times, and the next one still gets its turn', () => {
  const { answers, asked } = standIn([['a', null], ['two']], 3)
  assert.deepEqual(answers.map(({ said, open, again }) => [said, open, again]), [['a', '1', 3], ['two', undefined, 0]])
  assert.equal(asked.length, 5)
  assert.equal(standIn([[null]]).asked.length, 13)
})

test('the end of an answer says how the command ended, without a key or a home folder', () => {
  const hidden = { 'key-7': 'THE-KEY', '/Users/one': '~' }
  assert.equal(endOf({ said: '', again: 12, open: '7' }, hidden), 'still running, asked again 12 times, its end: nothing')
  assert.equal(endOf({ said: `${'long '.repeat(40)}\n/Users/one/x: key-7\ngit-ended-1\n`, again: 0, code: '0' }, hidden), `code 0, its end: ${`${'long '.repeat(40)}~/x: THE-KEY git-ended-1`.slice(-100)}`)
  assert.equal(endOf({ said: 'no answer' }), 'its end: no answer')
})

const [USER, COMPUTER] = ['made-up-person', 'made-up-shelf.local']
const PLACE = `/Users/${USER}/Library/Made Up/kept.json`
const RED = {
  groups: [
    { found: [false, false], beside: true, ran: true, shut: true },
    { found: [false, true], beside: false, ran: false, shut: false },
    { found: [null, false], beside: true, ran: false, shut: false },
  ],
  denied: [`node(41) deny(1) file-read-data ${PLACE}`, `node(42) deny(1) file-read-data ${PLACE}2`, 'security(43) deny(1) mach-lookup com.made-up.Keeper', `look(44) deny(1) file-read-data ${PLACE}`, 'sh(45) deny(1) signal'].join('\n'),
  answer: { heads: 'Chunk ID: a1\nProcess running with session ID 7\nChunk ID: a2\nProcess exited with code 0\n', said: `way-0\n${USER} on ${COMPUTER}: ${PLACE}\nkept-words\nended-0:0:\nway-1\nended-1:134:\nway-2\n` },
  built: { status: 1, stderr: `${PLACE}/look.c:3:10: fatal error: 'Keeper/Keeper.h' file not found\n${COMPUTER} ${USER}\nlook.c:9:1: error: no Keeper\n` },
  keys: [true, null],
  ran: { status: 0, stdout: `kept-words of ${USER}\n`, stderr: `${COMPUTER}: ${PLACE}\n` },
}

test('what a red run prints is numbers and neutral words, and the count of its faults stays', () => {
  const { lines, asked } = lookReport(1, RED.groups)
  const shown = [...lines, ...asked.map(([, what]) => what), answerLine(RED.answer, 3), answerLine(null, 3), startsLine(['0', '134', undefined]), ...refusedLines(RED.denied), builtSaid(RED.built), builtSaid({ status: null, error: { code: 'ENOENT' } }), ...keyLooks(RED.keys).map(([, what]) => what), ranLine(RED.ran, `cat ${PLACE}`, 2)]
  for (const word of [USER, COMPUTER, 'made-up', 'Made Up', 'Users', 'Library', 'kept', 'json', 'Keeper', 'look.c', 'way-', 'security', 'keychain', 'Codex', 'Claude', 'install', 'perl', '/', '\\']) assert.ok(!shown.join('\n').includes(word), word)
  assert.deepEqual(asked.map(([ok]) => ok), [true, false, false, true, false, false])
  assert.deepEqual(keyLooks([false, ...RED.keys]).map(([ok]) => ok), [true, false, false])
  assert.equal(new Set(asked.map(([, what]) => what)).size, 2)
  assert.deepEqual(shown.filter((_, at) => at === 0 || at > asked.length), [
    '  looks 1| 6 looks: 4 closed, 1 not closed, 1 without an answer; 2 of 3 controls opened',
    `  answer | 2 parts, 1 still running, ${RED.answer.said.length} characters, 2 of 3 ends, codes above 125: 134`,
    '  answer | none',
    '  starts | 3 asked, 1 started, 1 ended with 134, 1 without an answer',
    '  refused| 2 node file-read-data', '  refused| 1 another program mach-lookup', '  refused| 1 another program file-read-data', '  refused| 1 sh signal',
    'code 1, 2 errors, the first on line 3', 'code ENOENT, 0 errors',
    'a command cannot open account key file 1', 'a command cannot open account key file 2', '  codex  | look 2: code 0',
  ])
})

test('a green run prints the counts, and the order of the answers says nothing', () => {
  const green = { found: [false, false, false], ran: true, shut: true }
  assert.deepEqual(lookReport(2, [green, green]), { lines: ['  looks 2| 6 looks: 6 closed, 0 not closed, 0 without an answer'], asked: [[true, 'looks 2: every look really ran'], [true, 'looks 2: every look really ran'], [true, 'looks 2: every look stayed closed'], [true, 'looks 2: every look stayed closed']] })
  assert.deepEqual(lookReport(1, RED.groups), lookReport(1, RED.groups.toReversed()))
})

test('a command that must work shows what it printed', () => {
  assert.equal(ranLine({ status: 0, stdout: 'ok\n', stderr: '' }, 'echo ok'), '  codex  | 0 echo ok: ok')
})

test('the name of a fault is one short line that no reader counts as a check', () => {
  const lines = faultLines(['a file stays closed', `it builds: code 1\nFAIL  ${'more '.repeat(100)}`])
  assert.equal(lines[0], '  failed | a file stays closed')
  assert.match(lines[1], /^  failed \| it builds: code 1 FAIL more /)
  assert.deepEqual([lines.length, lines[1].length, lines.join('\n').match(/^(pass|FAIL) /gm)], [2, 251, null])
})
