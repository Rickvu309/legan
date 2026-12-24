import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mailbox } from '../../acceptance/local.mjs'
import { readCalls } from './call-log.mjs'

const line = n => JSON.stringify({ n, args: ['-p'] })

test('a log is read while a stand-in still writes its last line, and a broken line in the middle still fails', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-call-log-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'agent-calls.jsonl')
  const read = text => {
    writeFileSync(file, text)
    return readCalls(file).map(call => call.n)
  }
  assert.deepEqual(readCalls(file), [])
  assert.deepEqual(read(''), [])
  assert.deepEqual(read(line(1).slice(0, 9)), [])
  assert.deepEqual(read(`${line(1)}\n${line(2).slice(0, 9)}`), [1])
  assert.deepEqual(read(`${line(1)}\n${line(2)}\n`), [1, 2])
  assert.throws(() => read(`${line(1).slice(0, 9)}\n${line(2)}\n`), SyntaxError)
})

test('a mail that is still being written is not there yet, and is there once its line is whole', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-mail-log-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'mail.jsonl')
  const mail = mailbox(file)
  const [first, second] = ['111111', '222222'].map(text => `${JSON.stringify({ body: { to: ['Owner@example.com'], text } })}\n`)
  const codes = () => mail.to('owner@example.com').map(m => m.body.text)
  assert.deepEqual(mail.all(), [])
  writeFileSync(file, '')
  assert.deepEqual(mail.all(), [])
  writeFileSync(file, first + second.slice(0, 40))
  assert.deepEqual(codes(), ['111111'])
  writeFileSync(file, first + second)
  assert.deepEqual(codes(), ['111111', '222222'])
})

test('a stand-in agent starts while another one still writes its line', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-stand-in-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = join(dir, 'agent-calls.jsonl')
  const start = (agent, args, input) => {
    writeFileSync(calls, `${JSON.stringify({ cwd: dir, marker: 'ask' })}\n${line(2).slice(0, 9)}`)
    const { stdout, stderr } = spawnSync(process.execPath, [resolve(import.meta.dirname, '../..', agent), ...args], { cwd: dir, input, encoding: 'utf8', env: { PATH: process.env.PATH, STAND_IN_HOME: dir, ACCEPTANCE_AGENT_CALLS: calls } })
    assert.match(stdout, /LEGAN_QUESTION/, stderr)
  }
  start('acceptance/agent.mjs', ['--resume', 'session-1'], 'May.')
  start('verify/factory/claude.mjs', [], '[stand-in:ask] Write the report.')
})
