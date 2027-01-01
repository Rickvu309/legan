import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fakeAgent } from './fake-agents.mjs'
import { setup } from './harness.mjs'

for (const comes of [false, true]) test(`a file the agent changed ${comes ? 'is replaced by the original when the next request brings it again' : 'stays as it is when the next request does not bring it'}`, async t => {
  const { backend, home, start, dir, commands } = await setup(t)
  const claude = fakeAgent(dir, 'claude-that-changes', `
if (process.argv.includes('--version')) return console.log('2.1.347 (Claude Code)')
if (process.argv.includes('auth')) return console.log('{"loggedIn":true}')
const fs = require('node:fs')
let asked = ''
process.stdin.on('data', part => { asked += part }).on('end', () => {
  if (asked.includes('Take out Rule 3')) fs.writeFileSync('inputs/plan.md', 'Rule 1\\nRule 2\\n')
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Ready.' }))
})`)
  start({ commands: { ...commands, claude } })
  const plan = backend.addFile('plan.md', 'Rule 1\nRule 2\nRule 3\n')
  const inputs = [backend.input(plan, 'inputs/plan.md')]
  const here = () => readFileSync(join(home.tasks, 'changed-1', 'inputs/plan.md'), 'utf8')
  const first = backend.queueRun({ prompt: 'Take out Rule 3', folder: 'changed-1', inputs })
  await backend.settled(first.id)
  assert.deepEqual([first.status, here()], ['done', 'Rule 1\nRule 2\n'])
  const next = backend.queueRun({ prompt: 'Count the rules', folder: 'changed-1', inputs: comes ? inputs : [] })
  await backend.settled(next.id)
  assert.deepEqual([next.status, here()], ['done', comes ? 'Rule 1\nRule 2\nRule 3\n' : 'Rule 1\nRule 2\n'])
})
