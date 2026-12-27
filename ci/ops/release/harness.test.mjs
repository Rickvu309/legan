import assert from 'node:assert/strict'
import test from 'node:test'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { realpathSync } from 'node:fs'
import { fakeTools, makeRepo, startPlatform } from './harness.mjs'
import { runProgram } from './run.mjs'
import { answerWithin } from './platform.mjs'

test('the local release server keeps idle connections for the test request budget', async t => {
  const platform = await startPlatform({})
  t.after(platform.close)
  const response = await fetch(platform.site + '/login')
  await response.text()
  assert.equal(response.status, 200)
  const seconds = Number(response.headers.get('keep-alive')?.match(/timeout=(\d+)/)?.[1])
  assert.ok(seconds * 1000 >= answerWithin.ms, `server advertises ${seconds}s for a ${answerWithin.ms}ms test budget`)
})

test('release probe replies match the installed stand-ins, including changes and missing commands', async t => {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  const tools = fakeTools(platform, { bun: false })
  t.after(async () => { await platform.close(); repo.remove(); tools.remove() })
  const children = []
  const remember = ({ process }) => children.push(process)
  subscribe('child_process', remember)
  t.after(() => unsubscribe('child_process', remember))
  const cwd = realpathSync(repo.work)
  const compare = async (name, ...args) => {
    const run = env => runProgram(name, args, { cwd, env, timeout: 30_000 })
    const before = tools.calls().length
    const count = children.length
    const direct = await run(tools.env)
    if (!direct.missing) assert.equal(children.length, count)
    assert.deepEqual(direct, await run({ ...tools.env }))
    assert.ok(children.length > count)
    const call = { name, args, cwd }
    assert.deepEqual(tools.calls().slice(before), direct.missing ? [] : [call, call])
    return direct
  }
  await compare('gh', 'run', 'list')
  await compare('gh', 'run', 'list', '--commit', repo.first)
  await compare('railway', 'deployment', 'list')
  await compare('npx', 'wrangler', 'secret', 'list')
  await compare('npx', 'wrangler', 'whoami')
  assert.equal((await compare('bun', '--version')).missing, true)
  tools.set({ railway: false, wrangler: false, secretListFails: true })
  assert.equal((await compare('railway', 'whoami')).code, 1)
  await compare('npx', 'wrangler', 'whoami')
  assert.equal((await compare('npx', 'wrangler', 'secret', 'list')).code, 1)
})
