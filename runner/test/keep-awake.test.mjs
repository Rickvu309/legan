import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { alive, legan } from '../home.mjs'
import { hubStore } from '../hub-store.mjs'
import { createKeepAwake, isKeptAwake } from '../keep-awake.mjs'
import { eventually } from './harness.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }

function standIn(t, then = 'while kill -0 "$3" 2>/dev/null; do sleep 0.05; done') {
  const dir = mkdtempSync(join(tmpdir(), 'legan-awake-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = join(dir, 'caffeinate')
  const list = join(dir, 'started')
  writeFileSync(command, `#!/bin/sh\necho "$$ $*" >> '${list}'\n${then}\n`, { mode: 0o755 })
  const started = () => existsSync(list) ? readFileSync(list, 'utf8').trim().split('\n').map(line => ({ pid: Number(line.split(' ')[0]), args: line.split(' ').slice(1).join(' ') })) : []
  return { dir, command, started }
}

async function hub(t) {
  const { dir, command, started } = standIn(t)
  const folder = join(dir, 'home')
  const store = hubStore(legan(folder))
  store.saveSettings({ on: true, port: 20_000 })
  const child = fork(join(import.meta.dirname, 'awake-hub.mjs'), [JSON.stringify({ folder, command })], { stdio: 'ignore' })
  const gone = once(child, 'exit')
  t.after(() => { child.kill('SIGKILL') })
  await eventually(() => started().length, 'the program that keeps the Mac awake')
  const [holds] = started()
  return { child, gone, store, holds, started }
}

test('a hub on a Mac keeps it awake for exactly as long as it runs, also when it is turned off or stopped', POSIX, async t => {
  for (const end of [({ store }) => store.saveSettings({ ...store.settings(), on: false }), ({ child }) => child.kill('SIGTERM')]) {
    const here = await hub(t)
    assert.equal(here.holds.args, `-s -w ${here.child.pid}`)
    await sleep(300)
    assert.deepEqual([here.started().length, alive(here.holds.pid)], [1, true])
    end(here)
    assert.deepEqual(await here.gone, [0, null])
    await eventually(() => !alive(here.holds.pid), 'the Mac to be free again')
    assert.equal(here.started().length, 1)
  }
})

test('nothing keeps the Mac awake after its hub was killed', POSIX, async t => {
  const here = await hub(t)
  here.child.kill('SIGKILL')
  assert.deepEqual(await here.gone, [null, 'SIGKILL'])
  await eventually(() => !alive(here.holds.pid), 'the Mac to be free again')
  await sleep(300)
  assert.equal(here.started().length, 1)
})

test('a program that ends too soon is started again after a pause, and the log says it once', POSIX, async t => {
  const { command, started } = standIn(t, 'exit 1')
  const lines = []
  const awake = createKeepAwake({ log: line => lines.push(line), platform: 'darwin', command, againMs: 150 })
  const looks = setInterval(() => awake.keep(), 10)
  t.after(() => clearInterval(looks))
  await eventually(() => started().length === 3, 'the third start')
  awake.end()
  await sleep(300)
  assert.deepEqual([started().length, lines.length], [3, 1])
  const missing = createKeepAwake({ log: line => lines.push(line), platform: 'darwin', command: `${command}-missing` })
  missing.keep()
  await eventually(() => lines.length === 2, 'the log')
})

test('only a Mac is kept awake by its hub', () => {
  createKeepAwake({ log: assert.fail, platform: 'linux', command: '/nowhere' }).keep()
})

test('a Mac counts as kept awake only by the program that waits for this hub', async () => {
  const says = async (stdout, failed = false) => isKeptAwake(812, async (command, args) => {
    assert.deepEqual([command, args], ['ps', ['-axww', '-o', 'args=']])
    return { failed, stdout }
  })
  assert.equal(await says('/sbin/launchd\n/usr/bin/caffeinate -s -w 812\n'), true)
  for (const other of ['/usr/bin/caffeinate -s -w 8123', '/usr/bin/caffeinate -s -w 81', 'caffeinate', 'grep caffeinate -s -w 812', '']) assert.equal(await says(`${other}\n`), false, other)
  assert.equal(await says('/usr/bin/caffeinate -s -w 812', true), false)
})
