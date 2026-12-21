import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const MODES = ['toolchain', 'installed', 'utc-date', 'packwerk-version', 'status']
export const RUNTIME_MODES = MODES.filter(mode => mode !== 'status')

export const STRIPPED_ENV = [
  'NX_CACHE_DIRECTORY',
  'NX_WORKSPACE_DATA_DIRECTORY',
  'NX_PROJECT_GRAPH_CACHE_DIRECTORY',
  'NX_DAEMON',
  'NX_SKIP_NX_CACHE',
  'NX_DISABLE_NX_CACHE',
  'NX_REJECT_UNKNOWN_LOCAL_CACHE',
  'NX_MAX_CACHE_SIZE',
  'NX_CLOUD_ACCESS_TOKEN',
  'NX_INFER_ALL_PACKAGE_JSONS',
  'NX_CACHE_FAILURES',
  'NX_SKIP_REMOTE_CACHE',
  'NX_DISABLE_REMOTE_CACHE',
  'NX_WORKSPACE_REPO_KEY',
  'NX_CLOUD_AUTH_TOKEN',
]
export const REMOTE_CACHE_ENV = ['NX_SELF_HOSTED_REMOTE_CACHE_SERVER', 'NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN']
export const CACHE_HIT_STATUSES = ['local-cache', 'local-cache-kept-existing', 'remote-cache']
export const REFUSED_COMMANDS = {
  reset: 'ci/nx.mjs refuses "nx reset": it wipes the cache every worktree shares. Re-run a step with node ci/run.mjs <mode> --fresh instead.',
  daemon: 'ci/nx.mjs refuses "nx daemon": Legan runs Nx without a daemon, so no worktree holds a file watcher.',
}

export const NX_DIR = 'ci/nx'
export const INSTALLATION = '.nx/installation'
export const LOCK_STAMP = '.legan-lockfile-sha256'
export const NX_BIN = 'node_modules/nx/dist/bin/nx.js'
const LOW_DISK_BYTES = 5 * 1024 ** 3
const repoRoot = resolve(import.meta.dirname, '..')

const sha256 = data => createHash('sha256').update(data).digest('hex')
const readText = path => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}
const versionAt = dir => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version ?? 'none'
  } catch {
    return 'none'
  }
}
const truthy = value => Boolean(value) && value !== 'false' && value !== '0'

export function bunVersion() {
  const r = spawnSync('bun', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  return r.status === 0 ? r.stdout.trim() : 'none'
}

export function toolchain() {
  return `node ${process.version} bun ${bunVersion()} ${process.platform}-${process.arch}`
}

export function installedFingerprint(root, dir) {
  if (!dir) return 'none'
  const modules = join(root, dir, 'node_modules')
  if (!existsSync(modules)) return 'none'
  try {
    const stamp = readText(join(modules, '.legan-lockfile-sha256'))?.trim() || 'unstamped'
    const packages = []
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith('.')) continue
      const names = entry.startsWith('@') ? readdirSync(join(modules, entry)).map(name => `${entry}/${name}`) : [entry]
      for (const name of names) packages.push(`${name}@${versionAt(join(modules, name))}`)
    }
    return `${stamp} ${sha256(packages.sort().join('\n')).slice(0, 16)}`
  } catch (error) {
    return `unreadable ${error.code ?? error.message}`
  }
}

export const utcDate = (now = new Date()) => now.toISOString().slice(0, 10)

export function packwerkVersion(root) {
  const versions = ['app', 'server'].map(dir => [dir, versionAt(join(root, dir, 'node_modules/ts-packwerk'))])
  return versions.every(([, version]) => version === 'none') ? 'none' : versions.map(([dir, version]) => `${dir} ${version}`).join(' ')
}

export const isCacheHit = status => CACHE_HIT_STATUSES.includes(status)

export function nxEnv(env = process.env, { isolatedDir, allowRemoteCache = false } = {}) {
  const out = { ...env }
  for (const name of STRIPPED_ENV) delete out[name]
  const remote = REMOTE_CACHE_ENV.every(name => env[name]) && (truthy(env.CI) || allowRemoteCache)
  if (!remote) for (const name of REMOTE_CACHE_ENV) delete out[name]
  Object.assign(out, { NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_TUI: 'false' })
  if (isolatedDir) {
    out.NX_CACHE_DIRECTORY = join(isolatedDir, 'cache')
    out.NX_WORKSPACE_DATA_DIRECTORY = join(isolatedDir, 'workspace-data')
  }
  return out
}

export const lockfileHash = root => sha256(readFileSync(join(root, NX_DIR, 'bun.lock')))

const installedFrom = (dir, hash) => existsSync(join(dir, NX_BIN)) && readText(join(dir, LOCK_STAMP))?.trim() === hash

export function ensureNx(root = repoRoot) {
  const dir = join(root, INSTALLATION)
  const hash = lockfileHash(root)
  if (installedFrom(dir, hash)) return join(dir, NX_BIN)
  mkdirSync(join(root, '.nx'), { recursive: true })
  const staging = mkdtempSync(join(root, '.nx', 'installation-'))
  try {
    for (const file of ['package.json', 'bun.lock']) copyFileSync(join(root, NX_DIR, file), join(staging, file))
    const r = spawnSync('bun', ['install', '--frozen-lockfile', '--ignore-scripts', '--cwd', staging], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 26 })
    if (r.status !== 0) throw new Error(`bun install --frozen-lockfile --ignore-scripts of ${NX_DIR} failed:\n${`${r.stdout ?? ''}${r.stderr ?? r.error?.message ?? ''}`.trim()}`)
    writeFileSync(join(staging, LOCK_STAMP), hash + '\n')
    if (!installedFrom(dir, hash)) {
      rmSync(dir, { recursive: true, force: true })
      try {
        renameSync(staging, dir)
      } catch (error) {
        if (!installedFrom(dir, hash)) throw error
      }
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return join(dir, NX_BIN)
}

export function refusal(args) {
  const command = args.find(arg => !arg.startsWith('-'))
  return Object.hasOwn(REFUSED_COMMANDS, command ?? '') ? REFUSED_COMMANDS[command] : null
}

export const readResults = file => {
  const text = readText(file)
  return text === null ? null : JSON.parse(text)
}

export async function runNx(root, args, { env = process.env, isolatedDir, allowRemoteCache = false, resultsFile, echo = false } = {}) {
  const refused = refusal(args)
  if (refused) throw new Error(refused)
  const bin = ensureNx(root)
  const scratch = resultsFile ? null : mkdtempSync(join(tmpdir(), 'legan-nx-results-'))
  const file = resultsFile ?? join(scratch, 'results.json')
  rmSync(file, { force: true })
  try {
    return await new Promise((done, fail) => {
      const child = spawn(process.execPath, [bin, ...args], {
        cwd: root,
        env: { ...nxEnv(env, { isolatedDir, allowRemoteCache }), LEGAN_NX_RESULTS_FILE: file },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => {
        stdout += chunk
        if (echo) process.stdout.write(chunk)
      })
      child.stderr.on('data', chunk => {
        stderr += chunk
        if (echo) process.stderr.write(chunk)
      })
      child.on('error', fail)
      child.on('close', (code, signal) => done({ code: code ?? 1, signal, stdout, stderr, results: readResults(file) }))
    })
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
}

export function status(root = repoRoot) {
  const pinned = JSON.parse(readFileSync(join(root, NX_DIR, 'package.json'), 'utf8')).devDependencies?.nx ?? 'none'
  const dir = join(root, INSTALLATION)
  const installed = installedFrom(dir, lockfileHash(root)) ? `installed in ${INSTALLATION} from this lockfile`
    : existsSync(join(dir, NX_BIN)) ? `installed in ${INSTALLATION} from another lockfile, the next Nx run reinstalls it`
      : `not installed yet, the next Nx run installs it into ${INSTALLATION}`
  const lines = [`nx ${pinned}: ${installed}`, 'daemon: off, so Nx holds no file watcher']
  try {
    const { bavail, bsize } = statfsSync(homedir())
    const free = bavail * bsize
    lines.push(`free disk for ~/.nx: ${(free / 1024 ** 3).toFixed(1)} GB${free < LOW_DISK_BYTES ? ', below 5 GB: free some space before the cache fills it' : ''}`)
  } catch (error) {
    lines.push(`free disk for ~/.nx: unknown (${error.code ?? error.message})`)
  }
  return lines.join('\n')
}

export function modeOutput(mode, arg, root = repoRoot) {
  if (mode === 'toolchain') return toolchain()
  if (mode === 'installed') return installedFingerprint(root, arg)
  if (mode === 'utc-date') return utcDate()
  if (mode === 'packwerk-version') return packwerkVersion(root)
  if (mode === 'status') return status(root)
  return null
}

if (import.meta.main) {
  const [mode, arg] = process.argv.slice(2)
  const output = MODES.includes(mode) ? modeOutput(mode, arg) : null
  if (output === null) {
    console.error(`Usage: node ci/nx.mjs ${MODES.join('|')} [<package folder> for installed]`)
    process.exit(2)
  }
  console.log(output)
}
