import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { git } from './git.mjs'
import { removeTree } from './place.mjs'
import { defaultHeadOf } from './repos.mjs'
import { secretInRepository } from './reach.mjs'

export const COPY_FOLDER = 'repository'
const COPY_PART = '.legan-repository'
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const FETCH_EVERY_MS = 5 * 60_000
export const COPY_LIMITS = { bytes: 200 * 1024 * 1024, files: 20_000, fetchMs: 15_000, readMs: 60_000 }
const AT_ONCE = 32 * 1024 * 1024
const WRITERS = 16
const LOOK_MS = 10_000
const MAX_INDEX_CHARS = 4 * 1024 * 1024
export const EVENT_BYTES = 256 * 1024

export class CopyError extends Error {
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}

const UNSAFE = /[\p{Cc}\\]/u
const mayWrite = path => !UNSAFE.test(path) && !path.startsWith('/') && path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')

async function trackedCommit(repo, tracking, signal) {
  const { ok, stdout } = await git(['rev-parse', '--verify', `${tracking}^{commit}`], { cwd: repo.path, signal })
  signal?.throwIfAborted()
  const commit = ok ? stdout.trim() : ''
  return HASH.test(commit) ? commit : null
}

export async function newestCommit(repo, { signal, log, fetched = new Map(), limits = COPY_LIMITS }) {
  signal?.throwIfAborted()
  const tracking = branch => `refs/remotes/${repo.remote}/${branch}`
  const last = fetched.get(repo.key)
  if (last && performance.now() - last.at < FETCH_EVERY_MS) {
    const recent = await trackedCommit(repo, tracking(last.branch), signal)
    if (recent) return recent
  }
  const until = performance.now() + limits.fetchMs
  const head = await defaultHeadOf(repo.path, repo.remote, signal, limits.fetchMs).catch(() => null)
  signal?.throwIfAborted()
  const preferred = head?.branch ?? last?.branch ?? repo.defaultBranch
  let warned = false
  for (const branch of new Set([preferred, last?.branch, repo.defaultBranch])) {
    if (!branch) continue
    const ref = tracking(branch)
    if (branch !== preferred) {
      const here = await trackedCommit(repo, ref, signal)
      if (here) {
        if (fetched.get(repo.key) === last) fetched.set(repo.key, { at: performance.now(), branch })
        return here
      }
    }
    const timeout = Math.ceil(until - performance.now())
    const got = timeout > 0 && await git(['fetch', '-q', '--no-tags', '--no-prune', '--refmap=', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, `+refs/heads/${branch}:${ref}`], { cwd: repo.path, timeout, signal })
    signal?.throwIfAborted()
    const commit = await trackedCommit(repo, ref, signal)
    if (!warned && (!head || !got.ok || !commit)) {
      log(`couldn't get the newest default branch of ${repo.key} for a chat, so it reads the one that is here`)
      warned = true
    }
    if (commit) {
      if (fetched.get(repo.key) === last || (branch === head?.branch && got.ok)) fetched.set(repo.key, { at: performance.now(), branch })
      return commit
    }
  }
  throw new CopyError('not_ready', `${repo.key} has no ${repo.defaultBranch} branch on this computer.`)
}

export function filesOf(listed, most = Infinity, blobs) {
  const named = []
  for (const line of listed.split('\0')) {
    const [, type, hash, size, path] = /^(\d{6}) blob ([0-9a-f]+) +(\d+|BAD)\t([\s\S]+)$/.exec(line) ?? []
    if (path && blobs?.size <= most) blobs.add(path)
    if ((type !== '100644' && type !== '100755') || !mayWrite(path)) continue
    if (named.length === most) return { tooMany: true }
    named.push({ path, hash, size })
  }
  const files = []
  let leftOut = 0
  let absent = 0
  for (const { path, hash, size } of named) {
    if (secretInRepository(path)) leftOut++
    else if (size === 'BAD') absent++
    else files.push({ path, hash, size: Number(size) })
  }
  return { files, leftOut, absent }
}

function* batches(files) {
  let batch = []
  let bytes = 0
  for (const file of files) {
    if (batch.length && bytes + file.size > AT_ONCE) {
      yield batch
      batch = []
      bytes = 0
    }
    batch.push(file)
    bytes += file.size
  }
  if (batch.length) yield batch
}

const NOT_WRITTEN = { EEXIST: 'clashed', ENOTDIR: 'clashed', ENAMETOOLONG: 'tooLong' }
const whyNot = error => {
  const why = Object.hasOwn(NOT_WRITTEN, error.code) && NOT_WRITTEN[error.code]
  if (!why) throw error
  return why
}

async function writeBatch(repo, batch, into, read, signal, missed) {
  const stdout = await read(['cat-file', '--batch'], { encoding: 'buffer', input: batch.map(file => `${file.hash}\n`).join('') })
  let at = 0
  const todo = batch.map(({ path, hash, size }) => {
    const start = stdout.indexOf(10, at) + 1
    if (stdout.toString('latin1', at, start - 1) !== `${hash} blob ${size}`) throw new CopyError('failed', `Git couldn't read the files of ${repo.key}.`)
    at = start + size + 1
    return { target: join(into, path), data: stdout.subarray(start, start + size) }
  })
  for (const folder of new Set(todo.map(({ target }) => dirname(target)))) await mkdir(folder, { recursive: true }).catch(whyNot)
  const writer = async () => {
    for (let one = todo.shift(); one; one = todo.shift()) {
      signal?.throwIfAborted()
      await writeFile(one.target, one.data, { flag: 'wx', mode: 0o444 }).catch(error => { missed[whyNot(error)]++ })
    }
  }
  const ended = await Promise.allSettled(Array.from({ length: WRITERS }, () => writer().catch(error => { todo.length = 0; throw error })))
  signal?.throwIfAborted()
  for (const { reason } of ended) if (reason) throw reason
}

export async function dropCopy(cwd) {
  await Promise.all([COPY_FOLDER, COPY_PART].map(name => removeTree(join(cwd, name))))
}

export async function copyRepository(repo, cwd, { signal, log, fetched, limits = COPY_LIMITS, onIndex }) {
  const commit = await newestCommit(repo, { signal, log, fetched, limits })
  await dropCopy(cwd)
  const until = performance.now() + limits.readMs
  const read = async (args, options) => {
    const { ok, stdout } = await git(args, { cwd: repo.path, env: { GIT_NO_LAZY_FETCH: '1' }, timeout: Math.max(1, Math.ceil(until - performance.now())), signal, ...options })
    signal?.throwIfAborted()
    if (!ok) throw new CopyError('failed', `Git couldn't read the files of ${repo.key}.`)
    return stdout
  }
  const listed = await read(['ls-tree', '-r', '-l', '-z', '--full-tree', commit])
  const blobs = onIndex && listed.length <= MAX_INDEX_CHARS ? new Set() : null
  const { files, leftOut, absent, tooMany } = filesOf(listed, limits.files, blobs)
  const tooLarge = () => new CopyError('too_large', `${repo.key} is too large to copy for a chat.`)
  if (tooMany) throw tooLarge()
  if (absent) throw new CopyError('failed', `${absent} files of ${repo.key} are not on this computer, because it has only a part of the repository.`)
  if (files.reduce((sum, file) => sum + file.size, 0) > limits.bytes) throw tooLarge()
  const part = join(cwd, COPY_PART)
  const missed = { clashed: 0, tooLong: 0 }
  try {
    await mkdir(part, { recursive: true })
    for (const batch of batches(files)) await writeBatch(repo, batch, part, read, signal, missed)
    await rename(part, join(cwd, COPY_FOLDER))
  } catch (error) {
    await dropCopy(cwd)
    throw error
  }
  if (blobs && blobs.size <= limits.files) onIndex({ commit, path: repo.path, blobs })
  const { clashed, tooLong } = missed
  return { commit, leftOut, ...(clashed && { clashed }), ...(tooLong && { tooLong }) }
}

async function listBlobs(repo, commit, signal) {
  const { ok, stdout } = await git(['ls-tree', '-r', '-z', '--full-tree', commit], { cwd: repo.path, env: { GIT_NO_LAZY_FETCH: '1' }, timeout: LOOK_MS, signal })
  if (!ok) throw new Error(`Git couldn't look up the files that were named in ${repo.key}.`)
  return new Set(stdout.split('\0').flatMap(line => /^\d+ blob [0-9a-f]+\t([\s\S]+)$/.exec(line)?.[1] ?? []))
}

export async function lookUp(repo, commit, files, { signal, index } = {}) {
  signal?.throwIfAborted()
  const there = index && index.commit === commit && index.path === repo.path ? index.blobs : await listBlobs(repo, commit, signal)
  return files.filter(({ path }) => typeof path === 'string').map(({ path, isNew }) => ({ path, mark: there.has(path) ? 'there' : isNew === true && mayWrite(path) ? 'new' : 'not_found' }))
}

export function withMarksThatFit(event, limit = EVENT_BYTES) {
  if (!event.read?.files) return event
  const { read, ...rest } = event
  const bytes = value => Buffer.byteLength(JSON.stringify(value)) + 1
  let room = limit - bytes({ ...rest, read: { ...read, files: [] } })
  const over = read.files.findIndex(file => (room -= bytes(file)) < 0)
  const files = over < 0 ? read.files : read.files.slice(0, over)
  return files.length ? { ...rest, read: { ...read, files } } : rest
}

const NOT_HERE = {
  too_large: 'it is too large to copy',
  not_ready: 'this computer doesn’t have it ready',
}

export function copyNote(seen) {
  if (!seen) return ''
  const { repository, commit, leftOut, clashed, tooLong, reason } = seen
  if (reason) return `\n\n[There is no folder ${COPY_FOLDER}: ${NOT_HERE[reason] ?? 'the copy failed'}. Work from the records, and don’t say what the code of ${repository} does or which files it has.]`
  const missing = leftOut ? ` ${leftOut === 1 ? 'One file is' : `${leftOut} files are`} left out, because such files usually hold keys or passwords. A file that you look for and don’t find can be one of them, so don’t say that it doesn’t exist.` : ''
  const same = clashed ? ` ${clashed === 1 ? 'One file is' : `${clashed} files are`} missing, because this computer takes the name for the same as another file’s, for example Readme.md and README.md.` : ''
  const long = tooLong ? ` ${tooLong === 1 ? 'One file is missing, because its name or path is' : `${tooLong} files are missing, because their names or paths are`} too long for this computer. A file that you look for and don’t find can be one of them, so don’t say that it doesn’t exist.` : ''
  return `\n\n[The folder ${COPY_FOLDER} has the files of ${repository} at commit ${commit}. Links and submodules aren’t in it.${missing}${same}${long}]`
}
