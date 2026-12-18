import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { main } from './dev.mjs'

const capture = () => {
  const lines = { out: [], err: [] }
  return { lines, io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: {}, cwd: process.cwd() } }
}

test('with no command it lists every command file with its summary', async () => {
  const { lines, io } = capture()
  assert.equal(await main([], io), 0)
  const files = readdirSync(join(import.meta.dirname, 'dev')).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
  assert.ok(files.length >= 3)
  for (const file of files) assert.match(lines.out.join('\n'), new RegExp(`^  ${file.slice(0, -4)} +\\S`, 'm'))
})

test('an unknown command is a setup problem', async () => {
  const { lines, io } = capture()
  assert.equal(await main(['nope'], io), 2)
  assert.match(lines.err[0], /unknown command nope/)
})

test('every command answers --help with its usage and exit 0', async () => {
  for (const command of ['up', 'down', 'status', 'new']) {
    const { lines, io } = capture()
    assert.equal(await main([command, '--help'], io), 0, command)
    assert.match(lines.out[0], new RegExp(`node ci/dev.mjs ${command}`))
  }
})

test('up refuses an unknown flag and an account that is not an address', async () => {
  assert.equal(await main(['up', '--port', '1'], capture().io), 2)
  const bad = capture()
  assert.equal(await main(['up', '--account', 'nobody'], bad.io), 2)
  assert.match(bad.lines.err[0], /--account takes an email address/)
})
