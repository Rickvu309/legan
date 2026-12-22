import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const server = resolve(import.meta.dirname, '../../..')
const idle = 'src/platform/testing/idle.ts'

function processes() {
  return execFileSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').flatMap(line => {
    const [, pid, ppid, args] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? []
    return args === undefined ? [] : [{ pid: Number(pid), ppid: Number(ppid), args }]
  })
}

function treeOf(root: number) {
  const all = processes()
  const tree = [root]
  for (const parent of tree) tree.push(...all.filter(({ ppid }) => ppid === parent).map(({ pid }) => pid))
  return tree
}

function kill(pids: number[]) {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

const databases = (temp: string) => processes().filter(({ args }) => args.includes(`-D ${temp}/`) || args.includes(`--pgdata=${temp}/`)).map(({ pid }) => pid)
const folders = (temp: string) => readdirSync(temp).filter(name => name.startsWith('legan-pg-'))

async function until(what: string, check: () => boolean, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (check()) return
  throw new Error(`timed out waiting until ${what}`)
}

function ready(temp: string) {
  return folders(temp).some(name => {
    try {
      return /^ready/m.test(readFileSync(join(temp, name, 'postmaster.pid'), 'utf8'))
    } catch {
      return false
    }
  })
}

function startRun(t: TestContext, args: string[]) {
  const temp = mkdtempSync(join(tmpdir(), 'legan-kill-'))
  const { LEGAN_TEST_PG_URL: _url, LEGAN_TEST_PG_HOST: _host, NODE_TEST_CONTEXT: _context, ...env } = process.env
  const child = spawn(process.execPath, args, { cwd: server, env: { ...env, TMPDIR: temp }, stdio: 'ignore' })
  const pid = child.pid as number
  let tree = [pid]
  t.after(async () => {
    kill(child.exitCode === null && child.signalCode === null ? treeOf(pid) : tree)
    kill(databases(temp))
    await until('the run is gone', () => databases(temp).length === 0)
    rmSync(temp, { recursive: true, force: true, maxRetries: 10 })
  })
  return {
    temp,
    snapshot: () => (tree = treeOf(pid)),
    kill: () => child.kill('SIGKILL'),
  }
}

async function assertCleaned(temp: string) {
  await until('its Postgres has stopped and its folder is gone', () => databases(temp).length === 0 && folders(temp).length === 0, 30_000).catch(() => {
    assert.fail(`${databases(temp).length} Postgres still running, folders left: ${folders(temp).join(', ') || 'none'}`)
  })
}

const direct = [idle]
const script = ['scripts/test.mjs', idle]

for (const [name, args] of [['a test file', direct], ['scripts/test.mjs', script]] as const) {
  test(`killing ${name} stops its Postgres and removes its folder`, async t => {
    const run = startRun(t, [...args])
    await until('Postgres is ready', () => ready(run.temp))
    run.snapshot()
    run.kill()
    await assertCleaned(run.temp)
  })
}

test('killing a run while it creates its database leaves nothing behind', async t => {
  const run = startRun(t, direct)
  await until('initdb runs', () => databases(run.temp).length > 0)
  run.kill()
  await assertCleaned(run.temp)
})

test('killing a run with every process under it still removes its folder', async t => {
  const run = startRun(t, direct)
  await until('Postgres is ready', () => ready(run.temp))
  kill(run.snapshot())
  await assertCleaned(run.temp)
})

test('a live run keeps its Postgres while other runs start, die and get cleaned up', async t => {
  const live = startRun(t, direct)
  await until('the live Postgres is ready', () => ready(live.temp))
  const before = databases(live.temp)
  for (const args of [direct, script]) {
    const other = startRun(t, args)
    await until('the other Postgres is ready', () => ready(other.temp))
    other.snapshot()
    other.kill()
    await assertCleaned(other.temp)
  }
  assert.equal(before.length, 1)
  assert.deepEqual(databases(live.temp), before)
  assert.ok(ready(live.temp))
})
