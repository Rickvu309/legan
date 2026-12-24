import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
