import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { keepFiles, linesOf } from './code-keep.mjs'
import { git, gitSaid } from './git.mjs'
import { ended, fileHolding, gitEnv, isTree, run, git as start } from './proxy-tree.mjs'
import { LIMITS, ProxyFailure } from './proxy-wire.mjs'
import { redact } from './redact.mjs'

const GIT_MS = 5 * 60_000
const FULL = /no space left on device|dis[ck] quota exceeded|not enough space on the disk|out of disk ?space/i
const MOST_NAMES = 64 * 1024 * 1024
const FOLDER = '040000'
const REPOSITORY = '160000'
const OF_THE_FOLDER = /^(?:include|includeif|extensions|core\.(?:bare|worktree|repositoryformatversion)$)/i

const megabytes = bytes => `${Math.round(bytes / 1024 / 1024)} MB`
const tooLarge = (what, limits) => new ProxyFailure('tree_too_large', `The code of this build is too large to send to another computer: ${what}. The limits are ${megabytes(limits.tree)} of changed files, ${limits.files} changed files and ${megabytes(limits.pack)} compressed.`)
const holdsKey = what => new ProxyFailure('change_holds_key', `${what} holds a key that is saved on the computer with the code, so the code stayed there.`)
const damaged = cause => new ProxyFailure('proxy_cut', 'The code of the earlier build arrived damaged, or isn’t the code Legan asked for, so nothing was kept.', { cause })
const notHere = said => new ProxyFailure('base_missing', said ? `The commit that the earlier build starts from isn’t on this computer, and Git couldn’t get it: ${said}` : 'The earlier build starts from a commit that isn’t on the default branch here, so its code can’t be used.')
const notWhole = () => new ProxyFailure('base_missing', 'The commit that the earlier build starts from is only partly on this computer, so its code can’t be used.')
const notBuilt = () => new ProxyFailure('commit_missing', 'The commit of this build doesn’t start from one commit of the default branch, so it can’t be sent.')

const holding = ({ signal, gitMs = GIT_MS }) => ({ env: { ...gitEnv(), GIT_NO_REPLACE_OBJECTS: '1' }, signal, timeout: gitMs, killSignal: 'SIGKILL' })

const NETWORK = /^E(?:CONN|PIPE|HOST|NET|TIMEDOUT)/

export function failureFrom(error) {
  if (error instanceof ProxyFailure) return error
  if (error.code === 'ENOSPC' || error.code === 'EDQUOT' || FULL.test(error.message) || FULL.test(error.cause?.message)) return new ProxyFailure('disk_full', 'The disk of this computer is full, so the code of the earlier build couldn’t be kept.', { cause: error })
  if (error.syscall && !NETWORK.test(error.code)) return new ProxyFailure('code_not_kept', 'The code of the earlier build couldn’t be kept on this computer.', { cause: error })
  return damaged(error)
}

export function baseIn(raw, commit) {
  const hash = createHash(commit.length === 64 ? 'sha256' : 'sha1').update(`commit ${raw.length}\0`).update(raw).digest('hex')
  if (hash !== commit) throw damaged()
  const [, ...lines] = raw.toString('latin1', 0, raw.indexOf('\n\n')).split('\n')
  const end = lines.findIndex(line => !line.startsWith('parent '))
  const parents = lines.slice(0, end < 0 ? lines.length : end).map(line => line.slice('parent '.length))
  if (parents.length !== 1 || !isTree(parents[0])) throw notBuilt()
  return parents[0]
}

async function entriesOf(at, from, to, held) {
  const parts = (await run([...at, 'diff-tree', '-r', '-t', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', '-z', from, to], { ...held, maxBuffer: MOST_NAMES })).split('\0')
  return parts.flatMap((entry, index) => {
    if (index % 2 || !entry) return []
    const [, mode, , id, kind] = entry.split(' ')
    return kind === 'D' ? [] : [{ path: parts[index + 1], mode, id }]
  })
}

async function changesOf(at, base, commit, limits, held) {
  const changed = await entriesOf(at, base, commit, held)
  const files = changed.filter(({ mode }) => mode !== FOLDER)
  if (files.length > limits.files) throw tooLarge(`it changes ${files.length} files`, limits)
  if (files.some(({ mode }) => mode === REPOSITORY)) throw new ProxyFailure('patch_refused', 'The code of this build holds another Git repository, so it can’t be sent.')
  const sizes = await run([...at, 'cat-file', '--batch-check=%(objectsize)'], { ...held, input: files.map(({ id }) => `${id}\n`).join('') })
  const bytes = sizes.split('\n').reduce((sum, size) => sum + Number(size), 0)
  if (!Number.isFinite(bytes)) throw new Error('A file of this build is missing.')
  if (bytes > limits.tree) throw tooLarge(`its changed files take ${megabytes(bytes)}`, limits)
  return changed
}

async function listOf(at, commit, entries, held) {
  const tree = (await run([...at, 'rev-parse', '--verify', '--end-of-options', `${commit}^{tree}`], held)).trim()
  return [commit, tree, ...entries.filter(({ mode }) => mode !== REPOSITORY).map(({ id }) => id)].map(id => `${id}\n`).join('')
}

async function noKeys(commit, changed, secrets, { timeout: _timeout, ...held }) {
  const known = secrets.filter(Boolean)
  if (!known.length) return
  if (changed.some(({ path }) => known.some(secret => path.includes(secret)))) throw holdsKey('The name of a file or folder')
  const files = changed.filter(({ mode }) => mode !== FOLDER)
  const child = start(['cat-file', '--batch'], { ...held, stdio: ['pipe', 'pipe', 'pipe'] })
  const done = ended(child, 'Couldn’t check the code of this build', known)
  done.catch(() => {})
  child.stdin.on('error', () => {})
  child.stdin.end([commit, ...files.map(({ id }) => id)].map(id => `${id}\n`).join(''))
  try {
    const found = await fileHolding(child.stdout, [{ path: null }, ...files], known.map(secret => Buffer.from(secret)), Infinity)
    if (found) throw holdsKey(found.path === null ? 'The message of the commit' : found.path.length > 200 || redact(found.path, known) !== found.path ? 'A file' : `The file ${found.path}`)
    await done
  } finally {
    child.kill('SIGKILL')
  }
}

const inOwn = (own, options) => ({ cwd: own, ...holding(options), env: { ...holding(options).env, GIT_DIR: own } })

export async function filesIn(own, commit, base, { limits, secrets, ...options }) {
  const held = inOwn(own, options)
  const changed = await changesOf([], base, commit, limits, held)
  await noKeys(commit, changed, secrets, held)
  const all = await run(['diff-tree', '-r', '--name-only', '--no-renames', '-z', base, commit], { ...held, maxBuffer: MOST_NAMES })
  return { files: all.split('\0').length - 1 }
}

export async function listFor(own, commit, base, { limits, ...options }) {
  const held = inOwn(own, options)
  return listOf([], commit, await changesOf([], base, commit, limits, held), held)
}

export async function packCommit(cwd, commit, { limits = LIMITS, secrets = [], ...options } = {}) {
  const { ok, stdout, stderr } = await git(['rev-parse', '--absolute-git-dir'], { cwd, signal: options.signal })
  options.signal?.throwIfAborted()
  if (!ok) throw new Error(gitSaid(stderr))
  const held = { cwd, ...holding(options) }
  held.env.GIT_DIR = stdout.trim()
  const raw = Buffer.from(await run(['cat-file', 'commit', commit], { ...held, encoding: 'latin1' }), 'latin1')
  if (raw.length > limits.frame) throw tooLarge('the message of its commit is too long', limits)
  const base = baseIn(raw, commit)
  const changed = await changesOf([], base, commit, limits, held)
  await noKeys(commit, changed, secrets, held)
  const list = await listOf([], commit, changed, held)

  async function* chunks() {
    const { timeout: _timeout, ...open } = held
    const child = start(['pack-objects', '--stdout', '-q'], { ...open, stdio: ['pipe', 'pipe', 'pipe'] })
    const done = ended(child, 'Couldn’t pack the code of this build', secrets)
    done.catch(() => {})
    child.stdin.on('error', () => {})
    child.stdin.end(list)
    let sent = 0
    try {
      for await (const chunk of child.stdout) {
        sent += chunk.length
        if (sent > limits.pack) throw tooLarge(`it takes more than ${megabytes(limits.pack)} compressed`, limits)
        yield chunk
      }
      await done
    } finally {
      child.kill('SIGKILL')
    }
  }
  return { base, raw, chunks: chunks() }
}

const isWhole = (at, commit, tip, held) => run([...at, 'rev-list', '--objects', '--quiet', commit, `^${tip}`], held).then(() => true, error => {
  if (typeof error.cause?.code !== 'number') throw error
  return false
})

async function settingsOf(repo, ask) {
  const { ok, stdout, stderr } = await ask(['config', '--list', '-z'])
  if (!ok) throw new Error(gitSaid(stderr))
  const settings = stdout.split('\0').filter(Boolean).map(entry => {
    const end = entry.indexOf('\n')
    return end < 0 ? [entry, 'true'] : [entry.slice(0, end), entry.slice(end + 1)]
  }).filter(([key]) => !OF_THE_FOLDER.test(key))
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(settings.length)], ...settings.flatMap(([key, value], n) => [[`GIT_CONFIG_KEY_${n}`, key], [`GIT_CONFIG_VALUE_${n}`, value]])])
}

export async function receiveCommit(repo, commit, base, { temp, tip, limits = LIMITS, ...options }) {
  const dir = await mkdtemp(join(temp, 'legan-code-'))
  const store = join(dir, 'git')
  const at = [`--git-dir=${store}`]
  const held = { cwd: dir, ...holding(options) }
  const ask = (args, more) => git(args, { cwd: repo.path, signal: held.signal, timeout: held.timeout, ...more })
  let index = null
  let done = null
  let got = 0
  let place = null

  async function drop() {
    index?.kill('SIGKILL')
    await done?.catch(() => {})
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  async function findBase() {
    const isHere = async env => (await ask(['cat-file', '-e', `${base}^{commit}`], { env })).ok
    const lines = await linesOf(place.shallow)
    if (!lines.length) {
      if (await isHere() && (await ask(['merge-base', '--is-ancestor', base, tip])).ok) return
      held.signal?.throwIfAborted()
      throw notHere()
    }
    if (await isWhole(at, base, tip, held)) return
    const env = { ...await settingsOf(repo, ask), GIT_DIR: store }
    const { ok, stderr } = await ask(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--depth=1', repo.remote, base], { env })
    held.signal?.throwIfAborted()
    if (FULL.test(stderr)) throw new Error(stderr)
    if (!ok || !await isHere({ GIT_DIR: store })) throw notHere(gitSaid(stderr))
    place.start = base
  }

  try {
    const { ok, stdout, stderr } = await ask(['rev-parse', '--path-format=absolute', '--git-path', 'objects', '--git-path', 'shallow', '--show-object-format'])
    held.signal?.throwIfAborted()
    if (!ok) throw new Error(stderr.trim())
    const [objects, shallow, format] = stdout.trim().split('\n')
    place = { objects, shallow }
    if (commit.length !== (format === 'sha256' ? 64 : 40)) throw damaged()
    await run(['init', '-q', '--bare', '--template=', `--object-format=${format}`, store], held)
    await writeFile(join(store, 'objects/info/alternates'), `${JSON.stringify(objects)}\n`)
    await writeFile(join(store, 'shallow'), (await linesOf(shallow)).map(line => `${line}\n`).join(''))
    await findBase()
    const { timeout: _timeout, ...open } = held
    index = start([...at, 'index-pack', '--stdin', '--strict', '--threads=1', `--max-input-size=${limits.pack}`], { ...open, stdio: ['pipe', 'ignore', 'pipe'] })
    done = ended(index, 'The code of the earlier build arrived damaged')
    done.catch(() => {})
    index.stdin.on('error', () => {})
  } catch (error) {
    await drop()
    throw error
  }

  return {
    async write(chunk) {
      got += chunk.length
      if (got > limits.pack) throw tooLarge(`it takes more than ${megabytes(limits.pack)} compressed`, limits)
      if (!index.stdin.write(chunk)) await Promise.race([once(index.stdin, 'drain').catch(() => done), done])
    },
    async finish() {
      index.stdin.end()
      await done
      let list = await listOf(at, commit, await changesOf(at, base, commit, limits, held), held)
      if (place.start) list += await listOf(at, base, await entriesOf(at, tip, base, held), held)
      if (!await isWhole(at, commit, tip, held)) throw notWhole()
      const keep = join(dir, 'keep')
      await mkdir(keep)
      await run([...at, 'pack-objects', '-q', join(keep, 'pack')], { ...held, input: list })
      await keepFiles(keep, { ...place, signal: held.signal })
    },
    drop,
  }
}
