import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watchAccounts } from '../accounts.mjs'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { createRunner } from '../runner.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { fakeClaude, fakeCodex } from './fake-agents.mjs'

const REMOVE = { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }
const folder = mkdtempSync(join(tmpdir(), 'legan-runner-test-'))
process.on('exit', () => rmSync(folder, REMOVE))

export async function setup(t, { backend: options = {}, ...runnerOptions } = {}) {
  const dir = mkdtempSync(join(folder, 't-'))
  const backend = await fakeBackend({ holdMs: 200, ...options })
  const commands = { claude: fakeClaude(dir), codex: fakeCodex(dir), gh: join(dir, 'no-gh') }
  const home = legan(join(dir, 'home'))
  const runners = []
  withEnv(t, { CLAUDE_CONFIG_DIR: join(dir, 'own-settings') })
  t.after(async () => {
    await Promise.all(runners.map(r => r.close()))
    await backend.close()
    rmSync(dir, REMOVE)
  })
  const config = await pair(backend, home)
  return {
    dir, backend, commands, home, config,
    start(options = {}) {
      const lines = []
      const runner = createRunner({
        home, api: createApi({ ...config, log: line => lines.push(line) }), commands, log: line => lines.push(line),
        killGraceMs: 500, heartbeatMs: 300, retryMs: [50, 100, 200], pollRetryMs: [50, 100, 200], ...runnerOptions, ...options,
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

export function withEnv(t, env) {
  Object.assign(process.env, env)
  t.after(() => { for (const key of Object.keys(env)) delete process.env[key] })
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
export async function eventually(check, label, ms = WIDE) {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(25)) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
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

export function keeperMisses(t, { always = false } = {}) {
  const dir = mkdtempSync(join(folder, 'k-'))
  const [go, begun, late, wrapper, hook] = ['go', 'begun', 'late', 'node', 'hook.mjs'].map(name => join(dir, name))
  writeFileSync(hook, `
    import { existsSync, writeFileSync } from 'node:fs'
    const real = process.kill.bind(process)
    const pause = new Int32Array(new SharedArrayBuffer(4))
    let missed = false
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
  const node = process.execPath
  writeFileSync(wrapper, `#!/bin/sh\ncase "$1" in */keeper.mjs) exec "${node}" --import "${hook}" "$@";; esac\nexec "${node}" "$@"\n`, { mode: 0o755 })
  process.execPath = wrapper
  const pids = () => [begun, late].filter(existsSync).flatMap(file => readFileSync(file, 'utf8').trim().split('\n').map(Number))
  t.after(() => {
    process.execPath = node
    for (const pid of pids()) try { process.kill(pid, 'SIGKILL') } catch {}
  })
  const wait = always ? 'exec sleep 40' : `while [ ! -e "${go}" ]; do sleep 0.05; done; sleep 40 > /dev/null 2>&1 & echo $! >> "${late}"; wait`
  return { command: `echo $$ >> "${begun}"; ${wait}`, begun: () => existsSync(begun), pids }
}
