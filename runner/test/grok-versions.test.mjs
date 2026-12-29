import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grokRunsOnce } from '../grok-cases.mjs'
import { fakeAgent } from './fake-agents.mjs'

test('the check of a newer version does not start itself again from within', { skip: process.platform === 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-newer-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = join(dir, 'calls')
  const command = fakeAgent(dir, 'grok', `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(calls)}, process.argv[2] + '\\n')
if (fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').length > 8) process.exit(1)
if (process.argv[2] === 'inspect') console.log(JSON.stringify({ grokVersion: '9.0.0', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }] }))
else fs.mkdirSync(process.env.GROK_HOME + '/sessions')`)
  assert.equal((await grokRunsOnce(command, 'together')).code, 0)
  assert.equal(readFileSync(calls, 'utf8').split('\n')[0], 'inspect')
  assert.equal(readFileSync(calls, 'utf8').split('\n').length, 3)
})
