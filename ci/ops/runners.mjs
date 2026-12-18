import { execFile, spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { join, relative, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs, promisify } from 'node:util'
import { bytes, sizeOf } from './data/files.mjs'
import { MINUTE } from './data/railway.mjs'
import { UsageError, guarded } from './data/report.mjs'

export const summary = 'list | sweep --root <folder>: find throwaway runner homes, then uninstall and delete the dead ones'

const FORGOTTEN = 'Legan no longer lists this computer.'
const NOT_FORGOTTEN = "Couldn't tell Legan to forget this computer"
const SERVICE_FILES = ['.config/systemd/user/legan-runner.service', 'Library/LaunchAgents/app.legan.runner.plist']
const OPTIONS = {
  root: { type: 'string' },
  keep: { type: 'string', multiple: true, default: [] },
  yes: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  json: { type: 'boolean' },
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  } catch (error) {
    io.err(error.message)
    return usage(io)
  }
  const { values, positionals: [what, ...rest] } = parsed
  if (!['list', 'sweep'].includes(what) || rest.length || !values.root) return usage(io)
  return guarded(io, values.json, async report => {
    const root = safeRoot(resolve(io.cwd, values.root), io.env)
    const homes = await throwawayHomes(root)
    if (what === 'list') return list(report, root, homes)
    return sweep(report, io, root, homes, values)
  })
}

function usage(io) {
  io.err('Usage: node ci/ops.mjs runners list --root <folder> [--json]')
  io.err('       node ci/ops.mjs runners sweep --root <folder> [--keep <home>]... [--yes] [--dry-run] [--json]')
  return 2
}

function safeRoot(root, env) {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new UsageError(`No folder at ${root}.`)
  const real = realpathSync(root)
  const own = env.HOME || homedir()
  const home = existsSync(own) ? realpathSync(own) : own
  if (real === sep || home === real || home.startsWith(real + sep)) throw new UsageError(`Refusing ${real}: the root must be a folder of throwaway homes, not your home folder or one above it.`)
  return real
}

async function throwawayHomes(root) {
  const homes = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const home = join(root, entry.name)
    const legan = join(home, '.legan')
    if (existsSync(legan) && lstatSync(legan).isDirectory()) homes.push(home)
  }
  return homes.sort()
}

export async function processes() {
  const { stdout } = await promisify(execFile)('ps', ['-axww', '-o', 'pid=,args='], { maxBuffer: 2 ** 26 })
  return stdout.split('\n').map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, args]) => ({ pid: Number(pid), args }))
}

async function runnerPids(home) {
  const marker = `${home}/.legan/`
  return (await processes()).filter(p => p.pid !== process.pid && p.args.includes(marker)).map(p => p.pid)
}

function computerName(home) {
  try {
    const name = JSON.parse(readFileSync(join(home, '.legan/runner.json'), 'utf8')).name
    return typeof name === 'string' && name ? name : null
  } catch {
    return null
  }
}

async function describe(home) {
  return { home, pids: await runnerPids(home), size: await sizeOf(home), computer: computerName(home) }
}

const label = (root, home) => relative(root, home)
const computer = found => (found.computer ? `, computer "${found.computer}"` : '')

async function list(report, root, homes) {
  const found = await Promise.all(homes.map(describe))
  for (const f of found) report.step(f.pids.length ? 'live' : 'dead', label(root, f.home), `${bytes(f.size)}${f.pids.length ? `, pid ${f.pids.join(' ')}` : ''}${computer(f)}`)
  const live = found.filter(f => f.pids.length).length
  const total = found.reduce((sum, f) => sum + f.size, 0)
  return report.finish(0, `${found.length} throwaway homes under ${root}: ${live} live, ${found.length - live} dead, ${bytes(total)}`, { homes: found.map(f => ({ ...f, live: f.pids.length > 0 })) })
}

async function ask(io, question) {
  if (io.ask) return io.ask(question)
  if (!process.stdin.isTTY) return false
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim())
  } finally {
    rl.close()
  }
}

function uninstall(home, env) {
  const childEnv = { ...env, HOME: home }
  delete childEnv.XDG_CONFIG_HOME
  delete childEnv.LEGAN_HOME
  return new Promise(resolve => {
    const child = spawn(join(home, '.legan/bin/legan'), ['uninstall'], { env: childEnv, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', chunk => { output += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), 2 * MINUTE)
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, output }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code, output }) })
  })
}

async function stopped(home) {
  for (let i = 0; i < 20; i++) {
    if (!(await runnerPids(home)).length) return true
    await sleep(250)
  }
  return false
}

async function sweep(report, io, root, homes, options) {
  const keep = new Set(options.keep.map(k => (k.includes(sep) ? resolve(io.cwd, k) : join(root, k))).map(k => (existsSync(k) ? realpathSync(k) : k)))
  const counts = { removed: 0, kept: 0, skipped: 0, failed: 0, freed: 0 }
  const computers = []
  for (const home of homes) {
    const name = label(root, home)
    if (keep.has(home)) {
      counts.kept++
      report.step('kept', name, 'named with --keep')
      continue
    }
    const found = await describe(home)
    const service = SERVICE_FILES.find(file => existsSync(join(home, file)))
    if (service) {
      counts.skipped++
      report.step('skipped', name, 'it has a login service file, so uninstall it by hand with its own HOME')
      continue
    }
    if (found.pids.length && !options.yes && !options['dry-run'] && !(await ask(io, `${name} has a running runner (pid ${found.pids.join(' ')}). Stop and delete it?`))) {
      counts.skipped++
      report.step('skipped', name, `running, pid ${found.pids.join(' ')}; not touched`)
      continue
    }
    if (options['dry-run']) {
      report.step('would', name, `uninstall and delete ${bytes(found.size)}${found.pids.length ? `, stopping pid ${found.pids.join(' ')}` : ''}${computer(found)}`)
      continue
    }
    const launcher = join(home, '.legan/bin/legan')
    if (found.pids.length && !existsSync(launcher)) {
      counts.failed++
      report.step('failed', name, `pid ${found.pids.join(' ')} is running and the home has no launcher to uninstall with; not deleted`)
      continue
    }
    let forgotten = null
    if (existsSync(launcher)) {
      const result = await uninstall(home, io.env)
      if (result.output.includes(FORGOTTEN)) forgotten = true
      else if (result.output.includes(NOT_FORGOTTEN)) forgotten = false
    }
    if (!(await stopped(home))) {
      counts.failed++
      report.step('failed', name, `pid ${(await runnerPids(home)).join(' ')} is still running after uninstall; not deleted`)
      continue
    }
    if (realpathSync(home) !== home || !home.startsWith(root + sep)) {
      counts.failed++
      report.step('failed', name, 'moved outside the root during the sweep; not deleted')
      continue
    }
    await rm(home, { recursive: true, force: true })
    counts.removed++
    counts.freed += found.size
    if (found.computer && forgotten !== true) computers.push(found.computer)
    const told = forgotten === true ? ', Legan forgot its computer' : found.computer ? `, its computer "${found.computer}" may still be listed` : ''
    report.step('removed', name, `${bytes(found.size)}${told}`)
  }
  if (computers.length) report.step('action', 'computers', `remove in Legan, Settings, Computers: ${computers.map(c => `"${c}"`).join(', ')}`)
  const what = options['dry-run'] ? `dry run, ${homes.length - counts.kept - counts.skipped} would be removed` : `${counts.removed} removed (${bytes(counts.freed)} freed)`
  const line = `swept ${root}: ${what}, ${counts.kept} kept, ${counts.skipped} skipped, ${counts.failed} failed`
  return report.finish(counts.failed || computers.length ? 1 : 0, line, { ...counts, computers })
}
