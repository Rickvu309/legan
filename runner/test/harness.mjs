import './made-up-homes.mjs'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watchAccounts } from '../accounts.mjs'
import { createApi } from '../api.mjs'
import { closeCodex, openCodex } from '../codex-app.mjs'
import { alive as listed, legan } from '../home.mjs'
import { createRunner } from '../runner.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { TAKEN, fakeClaude, fakeCodex } from './fake-agents.mjs'
import { bootedAt, macStart } from './mac-starts.mjs'
import { REMOVE } from './remove.mjs'

const folder = mkdtempSync(join(tmpdir(), 'legan-runner-test-'))
process.on('exit', () => rmSync(folder, REMOVE))

export const NO_TAILSCALE = join(folder, 'no-tailscale')

const markTaken = task => { if (existsSync(task)) writeFileSync(join(task, TAKEN), '') }

export async function setup(t, { backend: options = {}, ...runnerOptions } = {}) {
  const dir = mkdtempSync(join(folder, 't-'))
  const backend = await fakeBackend({ holdMs: 200, onArtifact: run => markTaken(join(dir, 'home/tasks', run.spec.folder)), ...options })
  const programs = join(dir, 'programs')
  mkdirSync(programs)
  const commands = { claude: fakeClaude(dir), codex: fakeCodex(dir, programs), gh: join(dir, 'no-gh') }
  const home = legan(join(dir, 'home'))
  const runners = []
  withEnv(t, { CLAUDE_CONFIG_DIR: join(dir, 'own-settings') })
  t.after(async () => {
    await Promise.all(runners.map(r => r.close()))
    try { await backend.close() } finally {
      await codexEnded(commands.codex)
      giveBack(t)
      await rm(dir, REMOVE)
    }
  })
  const config = await pair(backend, home)
  return {
    dir, programs, backend, commands, home, config,
    start(options = {}) {
      const lines = []
      const runner = createRunner({
        home, api: createApi({ ...config, log: line => lines.push(line) }), commands, log: line => lines.push(line),
        killGraceMs: 500, codexEndsMs: 500, quickAnswerMs: 50, heartbeatMs: 300, retryMs: [50, 100, 200], pollRetryMs: [50, 100, 200], network: tailnetOf('https://legan.example', NO_TAILSCALE), lookAtStaysOn: async () => null, ...runnerOptions, ...options,
      })
      runners.push(runner)
      const ended = runner.run()
      return { runner, lines, ended }
    },
  }
}

export async function pair(backend, home) {
  const api = createApi({ server: backend.url })
  const { token, machineId } = await api.pair({ code: backend.pairingCode(), name: 'test-computer', os: 'Linux' })
  const config = { server: api.origin, machineId, name: 'test-computer', token }
  home.writeConfig(config)
  return config
}

export async function codexEnded(command) {
  await closeCodex(command, 5000)
  openCodex(command)
}

const lent = new WeakMap()
function giveBack(t) {
  for (const [key, value] of lent.get(t)?.entries() ?? []) if (value === undefined) delete process.env[key]; else process.env[key] = value
  lent.delete(t)
}

export function linkedHome(t, link) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'legan-link-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const person = join(root, 'person')
  const target = join(root, 'storage')
  mkdirSync(person)
  mkdirSync(target)
  const alias = join(link === 'outside' || link === 'home' ? root : person, link === '.legan' ? '.legan' : 'link')
  symlinkSync(link === 'home' ? person : target, alias)
  withEnv(t, { HOME: link === 'home' ? alias : person, LEGAN_HOME: ['home', '.legan'].includes(link) ? '' : join(alias, 'new', 'legan') })
  return { root, home: legan() }
}

export function withEnv(t, env) {
  const before = lent.get(t) ?? new Map()
  for (const key of Object.keys(env)) if (!before.has(key)) before.set(key, process.env[key])
  Object.assign(process.env, env)
  lent.set(t, before)
  t.after(() => giveBack(t))
}

export function gated(t, dir) {
  const gate = join(dir, 'gate')
  mkdirSync(gate)
  withEnv(t, { LEGAN_FAKE_PROBE_GATE: gate })
  return { open: () => writeFileSync(join(gate, 'open'), ''), started: () => readdirSync(gate).filter(name => name !== 'open').sort() }
}

export const CACHED = [{ id: 'claude', name: 'Claude Code', version: '2.1.319', model: 'sonnet' }]
export const WIDE = 30000
export const sleep = ms => new Promise(ok => setTimeout(ok, ms))
export async function eventually(check, label, ms = WIDE, { during, pause = () => sleep(25) } = {}) {
  let over = null
  const end = (error = new Error(`The work ended while waiting for ${label}`)) => { over = { error } }
  during?.then(() => end(), end)
  for (const last = performance.now() + ms; performance.now() < last; await pause()) {
    if (await check()) return
    if (over) throw over.error
  }
  throw new Error(`Timed out waiting for ${label}`)
}
const firstLetter = text => text.trim().slice(0, 1)

function statesOf(pid) {
  if (process.platform !== 'linux') return [firstLetter(spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout)]
  const threads = `/proc/${pid}/task`
  try {
    return readdirSync(threads).map(thread => firstLetter(readFileSync(join(threads, thread, 'stat'), 'utf8').split(') ').at(-1)))
  } catch {
    return listed(pid) ? statesOf(pid) : []
  }
}

export const alive = pid => listed(pid) && (process.platform === 'win32' || statesOf(pid).some(state => state && !'ZX'.includes(state)))

export const SAY_PID = `const sayPid = pid => process.stdout.write(pid + '\\n');`
export const pidsIn = text => text.split('\n').filter(Boolean).map(said => {
  if (!/^[1-9]\d*$/.test(said)) throw new Error(`${JSON.stringify(said)} is not the number of a process`)
  return Number(said)
})
export const wholeLines = file => existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).filter(Boolean) : []
export const hasPid = file => existsSync(file) && readFileSync(file, 'utf8') !== ''
export function pidIn(file) {
  const pids = pidsIn(readFileSync(file, 'utf8'))
  if (pids.length !== 1) throw new Error(`${file} names ${pids.length} processes, not one`)
  return pids[0]
}
export function grantees(file) {
  const { stdout } = spawnSync('icacls', [file], { encoding: 'utf8' })
  return [...stdout.replace(file, '').matchAll(/^\s*(?:[^\s\\]+\\)?([^:\r\n]+):\(/gm)].map(m => m[1].trim().toLowerCase())
}
export const types = events => events.map(e => e.type)

export const rememberAccounts = ({ commands, home }) => watchAccounts({ commands, home }).check()

export function killsMiss(t, { always = false } = {}) {
  const real = process.kill.bind(process)
  const groups = new Map()
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid >= 0 || signal !== 'SIGKILL') return real(pid, signal)
    const group = groups.get(pid) ?? { sent: 0, gone: false, afterGone: 0 }
    groups.set(pid, group)
    group.sent++
    if (group.gone) group.afterGone++
    if (always) return true
    try {
      return real(group.sent === 1 ? -pid : pid, signal)
    } catch (error) {
      group.gone ||= error.code === 'ESRCH'
      throw error
    }
  })
  const left = () => [...groups.keys()].filter(pid => {
    try { return real(pid, 0) } catch (error) { return error.code !== 'ESRCH' }
  })
  t.after(() => { for (const pid of left()) real(pid, 'SIGKILL') })
  return { left, late: () => [...groups.values()].some(group => group.afterGone > 0) }
}

export function keepersLoad(t, hook) {
  const node = process.execPath
  const wrapper = join(mkdtempSync(join(folder, 'n-')), 'node')
  writeFileSync(wrapper, `#!/bin/sh\ncase "$1" in */keeper.mjs) exec "${node}" --import "${hook}" "$@";; esac\nexec "${node}" "$@"\n`, { mode: 0o755 })
  process.execPath = wrapper
  t.after(() => { process.execPath = node })
}

export function keeperMisses(t, { always = false } = {}) {
  const dir = mkdtempSync(join(folder, 'k-'))
  const [go, begun, late, loaded, hook] = ['go', 'begun', 'late', 'loaded', 'hook.mjs'].map(name => join(dir, name))
  writeFileSync(hook, `
    import { existsSync, writeFileSync } from 'node:fs'
    const real = process.kill.bind(process)
    const pause = new Int32Array(new SharedArrayBuffer(4))
    let missed = false
    writeFileSync(${JSON.stringify(loaded)}, '')
    process.kill = (pid, signal) => {
      if (${always} && existsSync(${JSON.stringify(begun)})) return true
      if (signal === 'SIGSTOP' && !missed && existsSync(${JSON.stringify(begun)})) {
        missed = true
        writeFileSync(${JSON.stringify(go)}, '')
        for (let turn = 0; turn < 300 && !existsSync(${JSON.stringify(late)}); turn++) Atomics.wait(pause, 0, 0, 10)
      }
      return real(pid, signal)
    }
  `)
  keepersLoad(t, hook)
  const pids = () => [begun, late].filter(existsSync).flatMap(file => pidsIn(readFileSync(file, 'utf8')))
  t.after(() => {
    for (const pid of pids()) try { process.kill(pid, 'SIGKILL') } catch {}
  })
  const hasBegun = () => {
    if (!hasPid(begun)) return false
    if (!existsSync(loaded)) throw new Error('The keeper runs without the hook of this test')
    return true
  }
  const wait = always ? 'exec sleep 40' : `while [ ! -e "${go}" ]; do sleep 0.05; done; sleep 40 > /dev/null 2>&1 & echo $! >> "${late}"; wait`
  return { command: `echo $$ >> "${begun}"; ${wait}`, begun: hasBegun, pids }
}

export function likeMac(t, { fails = false, slowMs = 0, session = 'A-1' } = {}) {
  const dir = mkdtempSync(join(folder, 'm-'))
  const [hook, ps, sysctl, asked, broken, boot] = ['hook.mjs', 'ps', 'sysctl', 'asked', 'broken', 'boot'].map(name => join(dir, name))
  const booted = bootedAt()
  const breaks = on => on ? writeFileSync(broken, '') : rmSync(broken, { force: true })
  writeFileSync(boot, session)
  breaks(fails)
  writeFileSync(ps, `#!/bin/sh
echo "$*" >> "${asked}"
[ -e "${broken}" ] && exit 1
sleep ${slowMs / 1000}
case "$*" in *-Eww*) shift 2; exec /bin/ps e -A -ww "$@";; esac
exec /bin/ps "$@"
`, { mode: 0o755 })
  writeFileSync(sysctl, `#!/bin/sh\n[ -e "${broken}" ] && exit 1\ncat "${boot}"\n`, { mode: 0o755 })
  writeFileSync(hook, `
    import child from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    import { macStart, withMacStarts } from ${JSON.stringify(new URL('./mac-starts.mjs', import.meta.url).href)}
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const instead = { '/bin/ps': ${JSON.stringify(ps)}, '/usr/sbin/sysctl': ${JSON.stringify(sysctl)} }
    const { execFile, spawnSync } = child
    child.execFile = (file, args, options, done) => execFile(instead[file] ?? file, args, options, (error, stdout, stderr) => done(error, withMacStarts(${booted}, stdout), stderr))
    child.spawnSync = (file, args, options) => {
      const result = spawnSync(instead[file] ?? file, args, options)
      return file === '/bin/ps' && result.stdout ? { ...result, stdout: macStart(${booted}, args.at(-1)) } : result
    }
    syncBuiltinESMExports()
  `)
  return {
    hook, breaks,
    start: pid => macStart(booted, pid),
    restarted: () => writeFileSync(boot, 'B-2'),
    looks: () => existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(line => line.startsWith('-A -o')).length : 0,
    ends: () => existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(line => line.startsWith('-A -Eww')).length : 0,
  }
}
