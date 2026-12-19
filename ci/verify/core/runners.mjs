import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { baseEnv } from '../../../runner/install/check.mjs'
import { processesUnder, SERVICE_FILES, isThrowawayHome } from './homes.mjs'
import { ownsPid, readAccount, readState, repo, scratchDir, scratchRoot } from './runs.mjs'
import { client, readSessionFile } from './session.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const RECORD = 'verify-runner.json'
export const STAND_INS = ['slow', 'wait-once', 'real']
export const runnerRoot = run => (run ? join(scratchDir(run), 'runners') : join(scratchRoot, 'live', 'runners'))

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CLAUDE_AGENT_SDK_|CLAUDE_EFFORT|LEGAN_|ACCEPTANCE_)/.test(key)))
const quote = value => `'${String(value).replaceAll("'", `'\\''`)}'`

export function refuseOnlineComputers(computers) {
  const online = computers.filter(computer => computer.status === 'online')
  if (!online.length) return null
  return `This account already has ${online.length} computer${online.length === 1 ? '' : 's'} online. A second runner on the same account takes runs meant for the first. Stop the other runner (node ci/verify.mjs runner down <id>, or remove ${online.map(c => `"${c.name}"`).join(', ')} in Settings, Computers), or pass --alongside to pair one next to it.`
}

export const claudeOnPath = (env = process.env) => spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8', env }).stdout.trim()

export function standInShim(home, standIn, { claude = '', model = '' } = {}) {
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  const path = join(bin, 'claude')
  const env = [
    `ACCEPTANCE_AGENT_CALLS=${quote(join(home, 'agent-calls.jsonl'))}`,
    ...(standIn && standIn !== 'real' ? [`ACCEPTANCE_STAND_IN=${quote(standIn)}`] : []),
    ...(claude ? [`ACCEPTANCE_REAL_CLAUDE=${quote(claude)}`, `ACCEPTANCE_REAL_MODEL=${quote(model)}`] : []),
  ]
  writeFileSync(path, `#!/bin/sh\n${env.join(' ')} exec ${quote(process.execPath)} ${quote(join(repo, 'ci/acceptance/agent.mjs'))} "$@"\n`)
  chmodSync(path, 0o755)
  return path
}

export const agentStarts = (home, sessionId) => {
  const file = join(home, 'agent-calls.jsonl')
  if (!existsSync(file)) return null
  return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(c => !c.ended && (!sessionId || c.cwd.includes(sessionId))).length
}

const readRecord = home => JSON.parse(readFileSync(join(home, RECORD), 'utf8'))
const writeRecord = record => writeFileSync(join(record.home, RECORD), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
const machineIdOf = home => {
  try {
    return JSON.parse(readFileSync(join(home, '.legan/runner.json'), 'utf8')).machineId ?? null
  } catch {
    return null
  }
}

export function knownRunners() {
  if (!existsSync(scratchRoot)) return []
  const roots = readdirSync(scratchRoot).map(entry => join(scratchRoot, entry, 'runners')).filter(existsSync)
  return roots.flatMap(root => readdirSync(root).map(id => join(root, id)).filter(home => existsSync(join(home, RECORD)))).map(home => {
    const record = readRecord(home)
    return { ...record, pids: processesUnder(home), alive: processesUnder(home).length > 0 }
  })
}

export function findRunner(id) {
  const found = knownRunners().find(r => r.id === id)
  if (!found) throw new Error(`no runner ${id} on this machine; node ci/verify.mjs runner list shows them`)
  return found
}

function tokenFor(record, cookieFile) {
  if (cookieFile) return readSessionFile(cookieFile)
  if (record.run) return readAccount(record.run).session ?? null
  if (record.cookieFile) return readSessionFile(record.cookieFile)
  return null
}

async function killAll(home) {
  for (let round = 0; round < 40; round++) {
    const pids = processesUnder(home)
    if (!pids.length) return true
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    }
    await sleep(250)
  }
  return processesUnder(home).length === 0
}

async function computers(api) {
  const { status, data } = await api.json('GET', '/machines')
  if (status !== 200) throw new Error(`/machines answered ${status}`)
  return data.computers
}

async function pairingCommand(api) {
  const { status, data } = await api.json('POST', '/machines/pairing', {})
  if (status !== 200 || !data?.code) throw new Error(`/machines/pairing answered ${status}`)
  return data
}

const masked = (text, code) => text.replaceAll(code, '<code>').split('\n').slice(-6).join(' / ')

function run(command, args, env, log) {
  const out = openSync(log, 'a')
  const result = spawnSync(command, args, { env, stdio: ['ignore', out, out], timeout: 5 * 60_000 })
  return { status: result.status, output: readFileSync(log, 'utf8') }
}

async function waitOnline(api, machineId, ms = 45_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const found = (await computers(api)).find(c => c.id === machineId)
    if (found?.status === 'online') return found
  }
  throw new Error(`computer ${machineId} did not show online within ${ms / 1000} s`)
}

function startRunner(home, env) {
  const log = openSync(join(home, 'runner.log'), 'a')
  const child = spawn(process.execPath, [join(repo, 'runner/cli.mjs'), 'start'], { env, cwd: home, detached: true, stdio: ['ignore', log, log] })
  child.unref()
}

export function pickAccountRunner(runners, site, computerIds) {
  const ids = new Set(computerIds)
  const mine = runners.filter(r => r.live && !r.install && r.site === site && ids.has(r.machineId))
  if (mine.length !== 1) throw new Error(`${mine.length} throwaway runners on this machine are paired to this account on ${site}; run connect-computer first`)
  return mine[0]
}

export async function accountRunner({ site, token }) {
  const ids = (await computers(client(site, token))).map(c => c.id)
  return pickAccountRunner(knownRunners(), site, ids)
}

export async function runnerLose(id) {
  const record = findRunner(id)
  if (record.install) throw new Error(`runner ${id} came from the installer; stop it with node ci/verify.mjs runner down ${id}`)
  const killed = processesUnder(record.home).length
  if (!(await killAll(record.home))) throw new Error(`processes under ${record.home} survived SIGKILL`)
  return { stopped: killed }
}

export function runnerBack(id) {
  const record = findRunner(id)
  if (record.alive) throw new Error(`runner ${id} is still running`)
  if (record.install) throw new Error(`runner ${id} came from the installer; it starts with its own launcher`)
  startRunner(record.home, runnerEnv(record.home, join(record.home, '.local/bin/claude'), { real: record.standIn === 'real' }))
  return { started: record.name }
}

export function runnerEnv(home, shim, { real }) {
  return { ...cleanEnv(), ...(real ? {} : { HOME: home }), LEGAN_HOME: join(home, '.legan'), LEGAN_CODEX: join(home, 'no-codex'), LEGAN_CLAUDE: shim }
}

export async function runnerUp({ target, standIn = null, model = null, install = false, name, computerName: chosenName = null, code = null, alongside = false, cookieFile = null, say = () => {} }) {
  if (standIn && !STAND_INS.includes(standIn)) throw new Error(`--stand-in is one of ${STAND_INS.join(', ')}`)
  const real = standIn === 'real'
  if (model && !real) throw new Error('--model caps the real Claude Code; it goes with --stand-in real')
  if (real && install) throw new Error('--stand-in real keeps your own HOME so Claude Code is signed in, and --install puts the runner in a private HOME; use one or the other')
  const claude = real ? claudeOnPath() : ''
  if (real && !claude) throw new Error('--stand-in real needs a claude on PATH, signed in as you')
  if (code && install) throw new Error('a code from the dialog pairs the repo runner; --install asks for its own code')
  if (install && process.platform !== 'linux') throw new Error('--install runs on Linux only: on macOS the installer registers a launchd agent in your real login session, which this tool never touches')
  const api = client(target.site, target.token)
  const refusal = refuseOnlineComputers(await computers(api))
  if (refusal && !alongside) return { refused: refusal }
  const id = randomBytes(3).toString('hex')
  const computerName = chosenName ?? `verify-${name ?? id}`
  if (knownRunners().some(r => r.name === computerName)) throw new Error(`a runner named ${computerName} exists already; pick another --name`)
  const root = runnerRoot(target.run)
  const home = join(root, id)
  mkdirSync(join(home, '.legan'), { recursive: true, mode: 0o700 })
  const record = { id, name: computerName, home, site: target.site, run: target.run, live: target.live, cookieFile, install, standIn, ...(real ? { model: model ?? 'haiku' } : {}), machineId: null, startedAt: new Date().toISOString() }
  writeRecord(record)
  const shim = standInShim(home, standIn, real ? { claude, model: record.model } : {})
  try {
    if (install) {
      const env = baseEnv(home)
      const first = await pairingCommand(api)
      say(`running the one-line installer from the Add computer dialog in ${home}`)
      const installed = run('bash', ['-c', first.commands.unix], env, join(home, 'install.log'))
      if (installed.status !== 0) throw new Error(`the installer exited ${installed.status}: ${masked(installed.output, first.code)}`)
      const service = SERVICE_FILES.find(file => existsSync(join(home, file)))
      if (service) throw new Error(`the installer wrote ${service}, a login service; tearing down`)
      if (!existsSync(join(home, '.legan/background.pid'))) throw new Error('the installer did not start the background runner')
      say(`installed; renaming the computer to ${computerName}`)
      await killAll(home)
      const second = await pairingCommand(api)
      const renamed = run(join(home, '.legan/bin/legan'), ['pair', second.code, '--server', target.site, '--name', computerName], env, join(home, 'install.log'))
      if (renamed.status !== 0) throw new Error(`pairing as ${computerName} exited ${renamed.status}: ${masked(renamed.output, second.code)}`)
      const restarted = run(join(home, '.legan/bin/legan'), ['restart'], env, join(home, 'install.log'))
      if (restarted.status !== 0) throw new Error(`legan restart exited ${restarted.status}`)
    } else {
      const env = runnerEnv(home, shim, { real })
      const pairing = code ? { code } : await pairingCommand(api)
      const paired = run(process.execPath, [join(repo, 'runner/cli.mjs'), 'pair', pairing.code, '--server', target.site, '--name', computerName], env, join(home, 'runner.log'))
      if (paired.status !== 0) throw new Error(`runner pair exited ${paired.status}: ${masked(paired.output, pairing.code)}`)
      startRunner(home, env)
    }
    record.machineId = machineIdOf(home)
    writeRecord(record)
    const computer = await waitOnline(api, record.machineId)
    return { ...record, online: true, agents: computer.agents.map(a => `${a.id}${a.problem ? ` (${a.problem})` : ''}`) }
  } catch (error) {
    record.machineId ??= machineIdOf(home)
    writeRecord(record)
    error.runner = record.id
    throw error
  }
}

export async function runnerDown(id, { cookieFile = null, say = () => {} } = {}) {
  const record = findRunner(id)
  const home = record.home
  const inside = realpathSync(home).startsWith(realpathSync(scratchRoot) + sep)
  if (!inside || !isThrowawayHome(home)) throw new Error(`${home} is not a throwaway runner home under ${scratchRoot}; not touching it`)
  const checks = []
  const check = (name, ok, detail = '') => checks.push({ name, ok, ...(detail ? { detail } : {}) })
  const localDown = record.run && !ownsPid(readState(record.run).pid, record.run)
  const token = tokenFor(record, cookieFile)
  const api = token && !localDown ? client(record.site, token) : null
  const launcher = join(home, '.legan/bin/legan')
  if (existsSync(launcher)) {
    const removed = run(launcher, ['uninstall'], baseEnv(home), join(home, 'uninstall.log'))
    say(`uninstall exited ${removed.status}${removed.output.includes('Legan no longer lists this computer') ? '; Legan forgot the computer' : ''}`)
  }
  const stopped = await killAll(home)
  say(stopped ? 'no process left that points at the home' : 'processes survived SIGKILL')
  if (api) {
    for (const computer of (await computers(api)).filter(c => c.id === record.machineId || c.name === record.name)) {
      const { status } = await api.json('DELETE', `/machines/${computer.id}`, {})
      say(`deleted computer ${computer.name} (${computer.id}): ${status}`)
    }
  }
  if (stopped) rmSync(home, { recursive: true, force: true })
  const left = processesUnder(home)
  check('no process whose command or environment points at the home', left.length === 0, left.length ? `pid ${left.join(' ')}` : '')
  check('the home is gone', !existsSync(home), home)
  if (api) {
    const named = (await computers(api)).filter(c => c.name === record.name)
    check(`no computer named ${record.name} on the account`, named.length === 0, named.map(c => `${c.id} ${c.status}`).join(', '))
  } else if (localDown) check(`no computer named ${record.name} on the account`, true, 'skipped: the run is down and its database went with it')
  else check(`no computer named ${record.name} on the account`, false, 'no session to ask with; pass --cookie-file')
  return { id, name: record.name, run: record.run, home, checks, ok: checks.every(c => c.ok) }
}
