import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { account } from '../accounts.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'
import { stands } from './open-wall.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const STARTS = ['--version', 'agent', 'inspect', 'login', 'models', 'work', 'chat']

test('every start of Grok Build leaves the folders of the work untrusted, whatever the person’s environment says', UNIX, async t => {
  const { dir, home, commands, start, run } = await withGrok(t)
  const log = join(dir, 'trust')
  commands.grok = fakeAgent(dir, 'grok-watched', `const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, trust: process.env.GROK_FOLDER_TRUST ?? null }) + '\\n')
if (args[0] === 'login') process.exit(0)
require(${JSON.stringify(commands.grok)})`)
  withEnv(t, { GROK_FOLDER_TRUST: '0' })
  start()
  assert.equal((await run({ prompt: 'write', folder: 'one' })).queued.status, 'done')
  assert.equal((await run({ prompt: 'write', folder: 'two', mode: 'chat' })).queued.status, 'done')
  await account(home, ['login', 'grok'], { commands, print() {}, wallProblem: stands })
  const seen = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const kindOf = ({ args }) => args[0] === '-p' ? args.includes('--system-prompt-override') ? 'chat' : 'work' : args[0]
  assert.deepEqual([...new Set(seen.map(kindOf))].sort(), STARTS.toSorted())
  assert.deepEqual(seen.filter(({ trust }) => trust !== '1').map(kindOf), [])
})
