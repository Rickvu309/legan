import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { basename, dirname, join, posix } from 'node:path'
import { promisify } from 'node:util'
import { git } from './git.mjs'
import { holdFolder, isHeld, removeTree } from './place.mjs'
import { real } from './reach.mjs'

const run = promisify(execFile)
const ENTRIES = 2
const BUILT_ON_MS = 7 * 24 * 60 * 60 * 1000
const NOTE = 'note.json'
const ASKED = ['bun', 'npm', 'pnpm', 'yarn', 'python3', 'pip', 'uv', 'poetry', 'go', 'cargo', 'bundle', 'composer', 'mix', 'dotnet']
const LOCKS = { bun: ['bun.lock', 'bun.lockb'], npm: ['package-lock.json', 'npm-shrinkwrap.json'], pnpm: ['pnpm-lock.yaml'], yarn: ['yarn.lock'] }
const DECIDING = new Set(['package.json', 'pnpm-workspace.yaml', '.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', '.nvmrc', '.node-version', '.tool-versions', '.bun-version', ...Object.values(LOCKS).flat()])
const DECIDING_FOLDER = /(?:^|\/)(?:patches|\.yarn)\//
const RUNS_CODE = /(?:^|\/)(?:\.pnpmfile\.[cm]?js$|\.yarn\/plugins\/)/
const SCRIPTS = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare', 'prepublish', 'dependencies']
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions', 'pnpm']
const COPIES_SOURCE = /inject/i
const SETTINGS = new Set(['.npmrc', 'pnpm-workspace.yaml'])
const LOCAL_SOURCE = /"(?:file|link|portal|exec):|"(?:~|\.{1,2})\//
const READ_ONLY_THEIR_OWN = new Set(['esbuild', 'sharp', '@swc/core', 'core-js', 'core-js-pure', 'fsevents', 'lightningcss', '@parcel/watcher', '@tailwindcss/oxide', 'unrs-resolver', 'workerd'])
const ENTRY = /-[0-9a-f]{32}$/
const KIND = /-(?:[0-9a-f]{32}|(?:making|gone)-[0-9a-f]{12})$/
const WORD = /^[\w@./=:,+-]+$/
const FOLDER_FLAGS = new Set(['--cwd', '--prefix', '--dir', '-C'])

export const EARLIER = /^(?:shared-)?packages-[0-9a-f]{20}-(?:[0-9a-f]{32}|(?:making|gone)-[0-9a-f]{12})$/

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const spare = (folder, kind) => `${folder}-${kind}-${randomBytes(6).toString('hex')}`

const locks = new Map()
function alone(key, work) {
  const next = (locks.get(key) ?? Promise.resolve()).then(work, work)
  locks.set(key, next.catch(() => {}))
  return next
}

const noteIn = folder => {
  try {
    return JSON.parse(readFileSync(join(folder, NOTE), 'utf8'))
  } catch {
    return null
  }
}

function writeNote(folder, note) {
  rmSync(join(folder, NOTE), { force: true })
  writeFileSync(join(folder, NOTE), JSON.stringify(note), { mode: 0o600 })
}

const linked = (from, to) => run('cp', [process.platform === 'darwin' ? '-Rpc' : '-al', `${from}/.`, to], { maxBuffer: 1024 * 1024 })

export function pinnedInstalls(command) {
  const installs = []
  let folder = '.'
  for (const part of command.split('&&')) {
    const [program, ...words] = part.trim().split(/\s+/)
    if (!words.every(word => WORD.test(word))) return null
    if (program === 'cd' && words.length === 1) {
      folder = posix.join(folder, words[0])
      continue
    }
    if (!Object.hasOwn(LOCKS, program)) return null
    let at = folder
    const verbs = []
    const flags = []
    for (let i = 0; i < words.length; i++) {
      const [flag, value] = words[i].split('=')
      if (FOLDER_FLAGS.has(flag)) at = posix.join(folder, value ?? words[++i] ?? '')
      else (words[i].startsWith('-') ? flags : verbs).push(words[i])
    }
    const [verb] = verbs
    const frozen = flags.includes('--frozen-lockfile') || (program === 'yarn' && flags.includes('--immutable'))
    const pinned = verbs.length === 1 && ((verb === 'ci' && (program === 'npm' || program === 'bun')) || (verb === 'install' && program !== 'npm' && frozen))
    if (!pinned) return null
    installs.push({ program, folder: at })
  }
  return installs.length ? installs : null
}

const reader = (repo, signal) => async args => {
  const { ok, stdout } = await git(args, { cwd: repo.path, signal })
  if (!ok) throw new Error('Git couldn’t read the files that decide the install.')
  return stdout
}

const treeOf = async (ask, commit) => (await ask(['ls-tree', '-r', '-z', '--full-tree', commit])).split('\0').filter(Boolean).map(line => {
  const [facts, path] = line.split(/\t([\s\S]*)/, 2)
  const [mode, , id] = facts.split(' ')
  return { mode, id, path }
})

export function runsOnTop(command, paths) {
  if (/\bbun\b/.test(command) || paths.some(path => LOCKS.bun.includes(posix.basename(path)))) return false
  return !pinnedInstalls(command)?.every(({ program }) => program === 'npm')
}

async function decidingFiles(ask, entries, command) {
  const installs = pinnedInstalls(command)
  if (!installs) return null
  const paths = new Set(entries.map(({ path }) => path))
  const locked = ({ program, folder }) => {
    for (let at = folder; ; at = posix.dirname(at)) {
      if (LOCKS[program].some(lock => paths.has(posix.join(at, lock)))) return true
      if (at === '.' || at === '..') return false
    }
  }
  if (!installs.every(locked) || entries.some(({ path }) => RUNS_CODE.test(path))) return null
  const patches = new Set()
  for (const { id } of entries.filter(({ path }) => posix.basename(path) === 'package.json')) {
    const manifest = JSON.parse(await ask(['cat-file', 'blob', id]))
    if (manifest.dependenciesMeta || SCRIPTS.some(name => manifest.scripts?.[name]) || LOCAL_SOURCE.test(JSON.stringify(FIELDS.map(field => manifest[field] ?? null)))) return null
    for (const patch of Object.values({ ...manifest.patchedDependencies, ...manifest.pnpm?.patchedDependencies })) patches.add(posix.normalize(String(patch)))
  }
  const deciding = entries.filter(({ path }) => DECIDING.has(posix.basename(path)) || DECIDING_FOLDER.test(path) || path.endsWith('.patch') || patches.has(path))
  if (deciding.some(({ mode }) => !mode.startsWith('100'))) return null
  for (const { id } of deciding.filter(({ path }) => SETTINGS.has(posix.basename(path)))) if (COPIES_SOURCE.test(await ask(['cat-file', 'blob', id]))) return null
  return deciding.map(({ mode, id, path }) => [mode, id, path])
}

async function onlyTheirOwnScripts(code) {
  let packages = 0
  const pending = [code]
  while (pending.length) {
    const folder = pending.pop()
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) pending.push(path)
      if (entry.name !== 'package.json' || !entry.isFile()) continue
      const above = dirname(folder)
      if (basename(above) !== 'node_modules' && !(basename(above).startsWith('@') && basename(dirname(above)) === 'node_modules')) continue
      packages++
      const { name, scripts } = JSON.parse(await readFile(path, 'utf8'))
      if (!READ_ONLY_THEIR_OWN.has(name) && ['preinstall', 'install', 'postinstall'].some(script => scripts?.[script])) return false
    }
  }
  return packages > 0
}

const silent = async (program, args) => {
  try {
    const { stdout } = await run(program, args, { maxBuffer: 1024 * 1024 })
    return !stdout
  } catch (error) {
    if (error.code === 1) return true
    return false
  }
}

async function movable(folder, place) {
  if (!existsSync(folder)) return true
  const paths = [...new Set([place, real(place)].filter(Boolean))]
  const named = silent('grep', ['-rlF', '--exclude-dir=_logs', ...paths.flatMap(path => ['-e', path]), folder])
  const pointed = silent('find', [folder, '-type', 'l', '(', ...paths.flatMap((path, i) => [...(i ? ['-o'] : []), '-lname', `${path}*`]), ')', '-print'])
  return (await Promise.all([named, pointed])).every(Boolean)
}

export const versionsScript = command => {
  const words = new Set(command.split(/[^\w.-]+/))
  return `for program in node ${ASKED.filter(program => words.has(program)).join(' ')}; do found=$(command -v "$program") || continue; echo "$program $found"; "$program" --version 2>&1 </dev/null; done; :`
}

export async function earlierPackages({ root, repo, commit, defaultBranch, starter, lender, versions, signal, log }) {
  const owner = join(root, `${starter ? 'shared-' : ''}packages-${digest([repo.key, starter ?? null, lender ?? null]).slice(0, 20)}`)
  const named = what => `${owner}-${digest(what).slice(0, 32)}`
  const settings = [process.platform, process.arch, repo.install, repo.tools ?? [], (repo.env ?? []).map(name => [name, process.env[name] ?? null]), versions]
  const ask = reader(repo, signal)
  const entries = await treeOf(ask, commit)
  const inputs = await decidingFiles(ask, entries, repo.install).catch(error => {
    signal.throwIfAborted()
    log(`couldn't read what decides the install: ${error.message}`)
    return null
  })
  const byInputs = inputs && named([settings, 'inputs', inputs])
  const byCommit = named([settings, 'commit', commit])
  const quietly = async (what, work) => {
    try {
      return await alone(owner, work)
    } catch (error) {
      signal.throwIfAborted()
      log(`couldn't ${what}: ${error.message}`)
      return null
    }
  }
  const stored = () => (existsSync(root) ? readdirSync(root) : []).filter(name => EARLIER.test(name) && join(root, name).startsWith(`${owner}-`)).map(name => join(root, name))
  const newestFirst = () => stored().filter(folder => ENTRY.test(folder) && noteIn(folder)).map(folder => [statSync(folder).mtimeMs, folder]).sort(([a], [b]) => b - a).map(([, folder]) => folder)

  async function held(folder, use) {
    const release = holdFolder(folder)
    try {
      utimesSync(folder, new Date(), new Date())
      return await use(folder, noteIn(folder))
    } finally {
      release()
    }
  }

  return {
    onTop: runsOnTop(repo.install, entries.map(({ path }) => path)),
    same: into => quietly('copy the packages from an earlier install', async () => {
      const found = [byInputs, byCommit].find(folder => folder && noteIn(folder))
      return found ? held(found, async folder => {
        await removeTree(into)
        mkdirSync(into, { mode: 0o700 })
        for (const name of ['code', 'home']) await linked(join(folder, name), join(into, name))
        return true
      }) : false
    }),
    latest: use => quietly('start from an earlier install', async () => {
      const found = newestFirst().find(folder => Date.now() - noteIn(folder).installedAt < BUILT_ON_MS)
      return found ? held(found, use) : false
    }),
    keep: ({ kept, place, installedAt }) => quietly('keep these packages for other work', async () => {
      const onDefault = await git(['merge-base', '--is-ancestor', commit, `refs/remotes/${repo.remote}/${defaultBranch}`], { cwd: repo.path, signal })
      if (!onDefault.ok) return
      const [ownScripts, codeMoves, ...restMoves] = await Promise.all([
        byInputs ? onlyTheirOwnScripts(join(kept, 'code')) : false,
        ...['code', 'home', 'temp'].map(name => movable(join(kept, name), place)),
      ])
      if (!restMoves.every(Boolean)) return
      const known = codeMoves && ownScripts
      const entry = codeMoves ? known ? byInputs : byCommit : named([settings, 'caches', commit])
      if (noteIn(entry)) return
      const making = spare(owner, 'making')
      try {
        for (const folder of [making, join(making, 'code'), join(making, 'home')]) mkdirSync(folder, { mode: 0o700 })
        for (const name of codeMoves ? ['code', 'home'] : ['home']) await linked(join(kept, name), join(making, name))
        if (existsSync(join(kept, 'temp'))) renameSync(join(kept, 'temp'), join(making, 'temp'))
        writeNote(making, { installedAt })
        await removeTree(entry)
        renameSync(making, entry)
        utimesSync(entry, new Date(), new Date())
      } finally {
        await removeTree(making)
      }
      const complete = newestFirst().slice(0, ENTRIES)
      for (const folder of stored()) if (!complete.includes(folder) && !isHeld(folder)) await discard(folder)
    }),
  }
}

export async function discard(folder) {
  const gone = spare(folder.replace(KIND, ''), 'gone')
  renameSync(folder, gone)
  await removeTree(gone)
}
