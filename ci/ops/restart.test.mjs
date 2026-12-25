import assert from 'node:assert/strict'
import test from 'node:test'
import { collect, fakeTools, startPlatform } from './release/harness.mjs'
import { run } from './restart.mjs'

const COMMIT = 'a'.repeat(40)

async function setup(t, platformOptions = {}, tools = {}) {
  const platform = await startPlatform({ backend: COMMIT, ...platformOptions })
  const fakes = fakeTools(platform, tools)
  t.after(async () => { await platform.close(); fakes.remove() })
  const restart = async (...args) => {
    const out = collect(process.cwd(), fakes.env)
    const code = await run(['--site-url', platform.site, '--poll', '0.02', ...args], out.io)
    return { code, text: out.text() }
  }
  return { platform, fakes, restart }
}

test('a restart whose CLI never returns is judged by health and reports the downtime', async t => {
  const { fakes, restart } = await setup(t, { restartDownMs: 400 })
  const started = Date.now()
  const { code, text } = await restart('--limit', '60')
  assert.equal(code, 0, text)
  assert.ok(Date.now() - started < 30_000, 'it stops waiting for the CLI once health is back, long before the limit')
  assert.match(text, /the backend went away after \d+s/)
  assert.match(text, /^Restarted: the backend was down for (0\.[3-9]|1\.\d)s and is back at a{12}\.$/m)
  assert.deepEqual(fakes.calls().map(c => c.args.slice(0, 1)), [['whoami'], ['restart']])
  assert.deepEqual(fakes.calls()[1].args, ['restart', '--project', '47929477-d4e1-42a9-98ef-73442ccab8e7', '--environment', 'production', '--service', 'api', '--yes'])
})

test('a backend that comes back with another commit fails', async t => {
  const { restart } = await setup(t, { restartDownMs: 300, restartVersion: 'b'.repeat(40) })
  const { code, text } = await restart('--limit', '10')
  assert.equal(code, 1)
  assert.match(text, /came back with b{12} instead of a{12}/)
})

test('it gives up with exit 1 after the limit when health never goes away', async t => {
  const { restart } = await setup(t, { restartDownMs: 0 })
  const { code, text } = await restart('--limit', '1')
  assert.equal(code, 1)
  assert.match(text, /^Gave up after 1s: the backend never went away\. The railway output is in .*restart\.log\.$/m)
})

test('a CLI that fails before anything happens fails fast', async t => {
  const { restart } = await setup(t, { restartDownMs: 0 }, { restartExits: 1 })
  const started = Date.now()
  const { code, text } = await restart('--limit', '30')
  assert.equal(code, 1)
  assert.ok(Date.now() - started < 15_000, 'it does not wait for the limit')
  assert.match(text, /failed {2}railway restart exited 1 before the backend went away/)
})

test('without a signed-in railway it refuses with exit 2 and restarts nothing', async t => {
  const { platform, fakes, restart } = await setup(t, {}, { railway: false })
  const { code } = await restart()
  assert.equal(code, 2)
  assert.deepEqual(fakes.calls().map(c => c.args[0]), ['whoami'])
  assert.deepEqual(platform.state.controls, [])
})
