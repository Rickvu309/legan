import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { firstPart } from './cut.mjs'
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

export async function holds(path, { sha, size }) {
  const found = await stat(path).catch(() => null)
  if (!found?.isFile() || found.size !== size) return false
  return (await hashFile(path).catch(() => null)) === sha
}

export async function writeInput(body, target, expected) {
  await mkdir(dirname(target), { recursive: true })
  const part = join(dirname(target), `.legan-${randomBytes(6).toString('hex')}`)
  const hash = createHash('sha256')
  let size = 0
  const count = new Transform({ transform(chunk, _encoding, done) { hash.update(chunk); size += chunk.length; done(null, chunk) } })
  try {
    await pipeline(body instanceof Readable ? body : Readable.fromWeb(body), count, createWriteStream(part))
    const sha = hash.digest('hex')
    if (expected && (sha !== expected.sha || size !== expected.size)) throw new Error(`${basename(target)} came down different from the file the server named.`)
    await rename(part, target)
    return { sha, size }
  } catch (error) {
    await rm(part, { force: true })
    throw error
  }
}

export const MAX_FILE = 50 * 1024 * 1024
const MAX_FILES = 200
const MAX_DEPTH = 4

const RACY_MS = 2000

const statKey = stat => ({ size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, ino: stat.ino })
const sameStat = (a, b) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino
const touchedAt = stat => Math.max(stat.mtimeMs, stat.ctimeMs)
const trusted = (entry, stat) => sameStat(entry, stat) && touchedAt(stat) < entry.hashedAt - RACY_MS
const unlessGone = error => { if (error.code !== 'ENOENT') throw error; return null }

async function listFiles(dir, skip) {
  const found = []
  let seen = 0
  async function walk(path, depth) {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || seen >= MAX_FILES || (depth === 0 && entry.name === skip)) continue
      const full = join(path, entry.name)
      if (entry.isDirectory() && depth < MAX_DEPTH) await walk(full, depth + 1)
      if (!entry.isFile()) continue
      seen++
      const stats = await stat(full).catch(unlessGone)
      if (stats) found.push({ path: relative(dir, full).split(sep).join('/'), full, stat: stats })
    }
  }
  await walk(dir, 0)
  return found
}

async function hashFile(full) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(full)) hash.update(chunk)
  return hash.digest('hex')
}

async function shaOf(file, cache) {
  const entry = cache[file.path]
  if (trusted(entry, file.stat)) return entry.sha
  const hashedAt = Date.now()
  const sha = await hashFile(file.full)
  cache[file.path] = { ...statKey(file.stat), sha, hashedAt }
  return sha
}

export async function changedFiles(dir, known = {}, cache = {}, skip = null) {
  const changed = []
  const skipped = []
  const next = {}
  for (const file of await listFiles(dir, skip)) {
    if (file.stat.size > MAX_FILE) { skipped.push(file.path); continue }
    const sha = await shaOf(file, cache).catch(unlessGone)
    if (sha === null) continue
    next[file.path] = cache[file.path]
    if (known[file.path] !== sha) changed.push({ path: file.path, full: file.full, size: file.stat.size, sha })
  }
  return { changed, skipped, cache: next }
}

export const CHECK_FILE = '.legan-check.md'
export const DECK_CHECK_FILE = '.legan-check-deck.md'
const DRAFT_FILE = '.legan-draft.md'
export const REPORT_FILE = 'report.md'

export const forgetCheck = dir => Promise.all([CHECK_FILE, DECK_CHECK_FILE, DRAFT_FILE].map(name => rm(join(dir, name), { force: true })))

export async function copyDraft(dir, report) {
  const full = join(dir, DRAFT_FILE)
  const bytes = await readFile(join(dir, report ? REPORT_FILE : DECK_CHECK_FILE))
  await writeFile(full, bytes)
  return { path: report ? REPORT_FILE : DECK_CHECK_FILE.slice(1), full, sha: sha256(bytes) }
}

export async function checkReply(dir, marker = CHECK_FILE, secrets = []) {
  const { push, end } = hiding({}, secrets)
  return firstPart((push(await readFile(join(dir, marker), 'utf8').catch(() => '')) + end()).trim().split('\n')[0], 1000)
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
