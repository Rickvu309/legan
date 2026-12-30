import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git } from './git.mjs'
import { ended, fileHolding, gitEnv, isTree, run, git as start } from './proxy-tree.mjs'
import { LIMITS, ProxyFailure } from './proxy-wire.mjs'
import { redact } from './redact.mjs'

const GIT_MS = 5 * 60_000
const FULL = /no space left on device|disk quota exceeded|not enough space on the disk/i

const megabytes = bytes => `${Math.round(bytes / 1024 / 1024)} MB`
const tooLarge = (what, limits) => new ProxyFailure('tree_too_large', `The code of this build is too large to send to another computer: ${what}. The limits are ${megabytes(limits.tree)} of changed files, ${limits.files} changed files and ${megabytes(limits.pack)} compressed.`)
const holdsKey = what => new ProxyFailure('change_holds_key', `${what} holds a key that is saved on the computer with the code, so the code stayed there.`)
const damaged = cause => new ProxyFailure('proxy_cut', 'The code of the earlier build arrived damaged, or isn’t the code Legan asked for, so nothing was kept.', { cause })
const notBuilt = () => new ProxyFailure('commit_missing', 'The commit of this build doesn’t start from one commit of the default branch, so it can’t be sent.')

const holding = ({ signal, gitMs = GIT_MS }) => ({ env: { ...gitEnv(), GIT_NO_REPLACE_OBJECTS: '1' }, signal, timeout: gitMs, killSignal: 'SIGKILL' })

export function failureFrom(error) {
  if (error instanceof ProxyFailure) return error
  if (error.code === 'ENOSPC' || error.code === 'EDQUOT' || FULL.test(error.message) || FULL.test(error.cause?.message)) return new ProxyFailure('disk_full', 'The disk of this computer is full, so the code of the earlier build couldn’t be kept.', { cause: error })
  return damaged(error)
}

export function baseIn(raw, commit) {
  const hash = createHash(commit.length === 64 ? 'sha256' : 'sha1').update(`commit ${raw.length}\0`).update(raw).digest('hex')
  if (hash !== commit) throw damaged()
  const parents = raw.toString('latin1', 0, raw.indexOf('\n\n')).split('\n').flatMap(line => line.startsWith('parent ') ? [line.slice('parent '.length)] : [])
  if (parents.length !== 1 || !isTree(parents[0])) throw notBuilt()
  return parents[0]
}

async function changesOf(at, base, commit, limits, held) {
  const parts = (await run([...at, 'diff-tree', '-r', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '-z', base, commit], held)).split('\0')
  const changed = parts.flatMap((entry, index) => {
    if (index % 2 || !entry) return []
    const [, mode, , id, kind] = entry.split(' ')
    return kind === 'D' ? [] : [{ path: parts[index + 1], mode, id }]
  })
  if (changed.length > limits.files) throw tooLarge(`it changes ${changed.length} files`, limits)
  if (changed.some(({ mode }) => mode === '160000')) throw new ProxyFailure('patch_refused', 'The code of this build holds another Git repository, so it can’t be sent.')
  const sizes = await run([...at, 'cat-file', '--batch-check=%(objectsize)'], { ...held, input: changed.map(({ id }) => `${id}\n`).join('') })
  const bytes = sizes.split('\n').reduce((sum, size) => sum + Number(size), 0)
  if (!Number.isFinite(bytes)) throw new Error('A file of this build is missing.')
  if (bytes > limits.tree) throw tooLarge(`its changed files take ${megabytes(bytes)}`, limits)
  return changed
}

async function noKeys(commit, changed, secrets, { timeout: _timeout, ...held }) {
  const known = secrets.filter(Boolean)
  if (!known.length) return
  if (changed.some(({ path }) => known.some(secret => path.includes(secret)))) throw holdsKey('The name of a file')
  const child = start(['cat-file', '--batch'], { ...held, stdio: ['pipe', 'pipe', 'pipe'] })
  const done = ended(child, 'Couldn’t check the code of this build', known)
  done.catch(() => {})
  child.stdin.on('error', () => {})
  child.stdin.end([commit, ...changed.map(({ id }) => id)].map(id => `${id}\n`).join(''))
  try {
    const found = await fileHolding(child.stdout, [{ path: null }, ...changed], known.map(secret => Buffer.from(secret)), Infinity)
    if (found) throw holdsKey(found.path === null ? 'The message of the commit' : found.path.length > 200 || redact(found.path, known) !== found.path ? 'A file' : `The file ${found.path}`)
    await done
  } finally {
    child.kill('SIGKILL')
  }
}

export async function packCommit(cwd, commit, { limits = LIMITS, secrets = [], ...options } = {}) {
  const held = { cwd, ...holding(options) }
  const raw = Buffer.from(await run(['cat-file', 'commit', commit], { ...held, encoding: 'latin1' }), 'latin1')
  if (raw.length > limits.frame) throw tooLarge('the message of its commit is too long', limits)
  const base = baseIn(raw, commit)
  await noKeys(commit, await changesOf([], base, commit, limits, held), secrets, held)

  async function* chunks() {
    const { timeout: _timeout, ...open } = held
    const child = start(['pack-objects', '--revs', '--stdout', '-q', '--no-use-bitmap-index', '--no-sparse'], { ...open, stdio: ['pipe', 'pipe', 'pipe'] })
    const done = ended(child, 'Couldn’t pack the code of this build', secrets)
    done.catch(() => {})
    child.stdin.on('error', () => {})
    child.stdin.end(`--shallow ${base}\n${commit}\n^${base}\n`)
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

export async function findBase(repo, base, tip, { signal, gitMs = GIT_MS } = {}) {
  const ask = args => git(args, { cwd: repo.path, signal, timeout: gitMs })
  const isHere = async () => (await ask(['cat-file', '-e', `${base}^{commit}`])).ok
  const shallow = (await ask(['rev-parse', '--is-shallow-repository'])).stdout.trim() === 'true'
  if (shallow && !await isHere()) await ask(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--depth=1', repo.remote, base])
  const known = await isHere() && (shallow || (await ask(['merge-base', '--is-ancestor', base, tip])).ok)
  signal?.throwIfAborted()
  if (!known) throw new ProxyFailure('base_missing', 'The earlier build starts from a commit that isn’t on the default branch here, so its code can’t be used.')
}

export async function receiveCommit(repo, commit, base, { temp, limits = LIMITS, ...options }) {
  const dir = await mkdtemp(join(temp, 'legan-code-'))
  const store = join(dir, 'git')
  const at = [`--git-dir=${store}`]
  const held = { cwd: dir, ...holding(options) }
  let index = null
  let done = null
  let got = 0

  async function drop() {
    index?.kill('SIGKILL')
    await done?.catch(() => {})
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  try {
    const [objects, format] = (await run(['rev-parse', '--path-format=absolute', '--git-path', 'objects', '--show-object-format'], { ...held, cwd: repo.path })).trim().split('\n')
    if (commit.length !== (format === 'sha256' ? 64 : 40)) throw damaged()
    await run(['init', '-q', '--bare', '--template=', `--object-format=${format}`, store], held)
    await writeFile(join(store, 'objects/info/alternates'), `${JSON.stringify(objects)}\n`)
    await writeFile(join(store, 'shallow'), `${base}\n`)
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
      await changesOf(at, base, commit, limits, held)
      await run([...at, 'update-ref', 'refs/heads/out', commit], held)
      const { ok, stderr } = await git(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', store, 'refs/heads/out'], { cwd: repo.path, timeout: held.timeout })
      if (!ok) throw new Error(stderr.trim() || 'Couldn’t keep the code of the earlier build.')
    },
    drop,
  }
}
