import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setup } from './harness.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'

const REPORTED = '0.177.3'

async function computer(t, version = REPORTED) {
  const ctx = await setup(t)
  const said = join(ctx.dir, 'codex.version')
  const says = text => writeFileSync(said, `${text}\n`)
  says(`codex-cli ${version}`)
  const own = join(ctx.programs, 'codex.js')
  const original = existsSync(own) ? own : ctx.commands.codex
  ctx.commands.codex = fakeAgent(ctx.dir, 'changing-codex', `if (process.argv.includes('--version')) process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(said)}, 'utf8'))\nelse require(${JSON.stringify(original)})`)
  ctx.start()
  const reported = () => [...ctx.backend.machines.values()][0]?.agents?.find(({ id }) => id === 'codex')?.version
  await ctx.backend.until(reported, 60000, 'the version of Codex')
  const run = async (folder, spec) => {
    const { id } = ctx.backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder, web: false, ...spec })
    await ctx.backend.settled(id, 60000)
    return ctx.backend.events(id).at(-1)
  }
  return { ...ctx, says, reported, run }
}

test('work with text from someone else starts with the version of Codex that Legan was told', async t => {
  const { dir, run } = await computer(t)
  assert.equal((await run('issue-same', { mode: 'outside' })).type, 'done')
  assert.equal(calls(dir, 'codex').length, 1)
})

test('work with text from someone else does not start with another version of Codex, and Legan is told the new one', async t => {
  const { backend, dir, says, reported, run } = await computer(t)
  says('codex-cli 0.178.0')
  const { type, error } = await run('issue-other', { mode: 'outside' })
  assert.deepEqual([type, error], ['failed', 'Codex on this computer is now version 0.178.0, and this work was given to version 0.177.3. So it didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
  await backend.until(() => reported() === '0.178.0', 60000, 'the new version')
  assert.equal((await run('issue-other', { mode: 'outside' })).type, 'done')
})

test('work with text from someone else does not start when Codex does not say its version', async t => {
  const { dir, says, run } = await computer(t)
  says('no version here')
  const { type, error } = await run('issue-silent', { mode: 'outside' })
  assert.deepEqual([type, error], ['failed', 'Legan couldn’t see which version of Codex is on this computer, so this work didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('other work goes on after an update of Codex', async t => {
  const { says, run } = await computer(t)
  says('codex-cli 0.178.0')
  assert.equal((await run('issue-work', { mode: 'work' })).type, 'done')
})

for (const version of ['0.178.0-alpha.2', '0.178.0+local.1']) test(`Legan is told the whole version ${version}`, async t => {
  const { reported } = await computer(t, version)
  assert.equal(reported(), version)
})
