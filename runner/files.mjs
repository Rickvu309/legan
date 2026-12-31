import { createHash } from 'node:crypto'
import { fstatSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { Readable } from 'node:stream'
import { Unreachable } from './api.mjs'
import { firstPart } from './cut.mjs'
import { chunksOf, listReal, openReal, readReal, writeReal } from './real-files.mjs'
import { hiding } from './redact.mjs'

const FOLDER = /^[a-z0-9][a-z0-9._-]{0,127}$/i
export const validFolder = folder => typeof folder === 'string' && FOLDER.test(folder) && !folder.includes('..')

const WINDOWS_UNSAFE = /:|(^|[\\/])(con|prn|aux|nul|com\d|lpt\d)(\.[^\\/]*)?($|[\\/])/i

export function inside(base, path, platform = process.platform) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\0')) return null
  if (platform === 'win32' && WINDOWS_UNSAFE.test(path)) return null
  const rel = normalize(path)
  if (isAbsolute(rel) || rel.split(sep).some(part => part.startsWith('.'))) return null
  const full = join(base, rel)
  return relative(base, full).startsWith('..') ? null : full
}

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

const SHA = /^[a-f0-9]{64}$/
export const promised = input => SHA.test(input?.sha256) && Number.isSafeInteger(input?.size) && input.size >= 0 ? { sha: input.sha256, size: input.size } : null

async function hashOf(file) {
  const hash = createHash('sha256')
  for await (const chunk of chunksOf(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function holds(dir, path, { sha, size }) {
  let file
  try { file = openReal(dir, path) } catch { return false }
  try {
    return file.stat.size === size && await hashOf(file) === sha
  } catch {
    return false
  } finally {
    await file.close()
  }
}

export async function writeInput(body, dir, path, expected) {
  const hash = createHash('sha256')
  let size = 0
  let sha = null
  async function* counted() {
    for await (const chunk of body instanceof Readable ? body : Readable.fromWeb(body)) {
      hash.update(chunk)
      size += chunk.length
      yield chunk
    }
  }
  await writeReal(dir, path, counted, () => {
    sha = hash.digest('hex')
    if (expected && (sha !== expected.sha || size !== expected.size)) throw new Error(`${basename(path)} came down different from the file the server named.`)
  })
  return { sha, size }
}

export const MAX_FILE = 50 * 1024 * 1024
const MAX_FILES = 200
const MAX_DEPTH = 4

const RACY_MS = 2000

const statKey = stat => ({ size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, ino: stat.ino })
const sameStat = (a, b) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino
const touchedAt = stat => Math.max(stat.mtimeMs, stat.ctimeMs)
const trusted = (entry, stat) => sameStat(entry, stat) && touchedAt(stat) < entry.hashedAt - RACY_MS
const isGone = error => ['ENOENT', 'NOT_REAL'].includes(error.code)

async function listFiles(dir, skip) {
  const found = []
  let seen = 0
  await listReal(dir, (entry, name, depth) => {
    if (entry.name.startsWith('.') || seen >= MAX_FILES || (depth === 0 && entry.name === skip)) return false
    if (entry.isFile()) {
      seen++
      found.push(name.split(sep).join('/'))
    }
    return depth < MAX_DEPTH
  })
  return found
}

async function shaOf(path, file, cache) {
  const entry = cache[path]
  if (trusted(entry, file.stat)) return entry.sha
  const hashedAt = Date.now()
  const sha = await hashOf(file)
  cache[path] = { ...statKey(file.stat), sha, hashedAt }
  return sha
}

export async function changedFiles(dir, known = {}, cache = {}, skip = null) {
  const changed = []
  const skipped = []
  const notReal = []
  const next = {}
  for (const path of await listFiles(dir, skip)) {
    let file
    try {
      file = openReal(dir, path)
    } catch (error) {
      if (error.code === 'NOT_REAL') notReal.push(path)
      if (isGone(error)) continue
      throw error
    }
    try {
      const { size } = file.stat
      if (size > MAX_FILE) { skipped.push(path); continue }
      const sha = await shaOf(path, file, cache)
      next[path] = cache[path]
      if (known[path] !== sha) changed.push({ path, size, sha })
    } finally {
      await file.close()
    }
  }
  return { changed, skipped, notReal, cache: next }
}

export const CHECK_FILE = '.legan-check.md'
export const DECK_CHECK_FILE = '.legan-check-deck.md'
const DRAFT_FILE = '.legan-draft.md'
export const REPORT_FILE = 'report.md'

export const forgetCheck = dir => Promise.all([CHECK_FILE, DECK_CHECK_FILE, DRAFT_FILE].map(name => rm(join(dir, name), { force: true })))

function readResult(dir, path, as = path) {
  const bytes = readReal(dir, path, MAX_FILE)
  return { path: as, bytes: new Blob([bytes]), sha: sha256(bytes) }
}

export class FileChanged extends Error {}

async function* unchanged(file, changed) {
  yield* chunksOf(file)
  if (!sameStat(file.stat, fstatSync(file.fd))) throw changed()
}

function openResult(dir, path) {
  try {
    return openReal(dir, path)
  } catch (error) {
    throw error.code === 'ENOENT' ? new Error(`“${path}” was deleted before all of it was sent.`, { cause: error }) : error
  }
}

export async function withResult(dir, path, send) {
  const file = openResult(dir, path)
  let changed = null
  const isChanged = () => { changed = new FileChanged(`“${path}” kept changing while it was sent. Wait until nothing writes to it, then try again.`); return changed }
  try {
    const { size } = file.stat
    if (size > MAX_FILE) throw new Error(`${path} is too large.`)
    return await send({ size, chunks: () => unchanged(file, isChanged) })
  } catch (error) {
    throw changed && error instanceof Unreachable ? changed : error
  } finally {
    await file.close()
  }
}

export const readDraft = (dir, report) => report ? readResult(dir, REPORT_FILE) : readResult(dir, DECK_CHECK_FILE, DECK_CHECK_FILE.slice(1))

export async function checkReply(dir, marker = CHECK_FILE, secrets = []) {
  const { push, end } = hiding({}, secrets)
  let said = ''
  try { said = String(readReal(dir, marker, MAX_FILE)) } catch {}
  return firstPart((push(said) + end()).trim().split('\n')[0], 1000)
}

export async function inOrder(items, limit, work, signal) {
  const results = Array.from({ length: items.length })
  const failures = []
  let next = 0
  async function worker() {
    while (next < items.length && !failures.length) {
      if (signal?.aborted) return
      const index = next++
      try {
        results[index] = await work(items[index], index)
      } catch (error) {
        failures.push({ index, error })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  if (failures.length) throw failures.sort((a, b) => a.index - b.index)[0].error
  return results
}
