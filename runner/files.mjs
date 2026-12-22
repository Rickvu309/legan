import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const FOLDER = /^[a-z0-9][a-z0-9._-]{0,127}$/i
export const validFolder = folder => typeof folder === 'string' && FOLDER.test(folder) && !folder.includes('..')

const WINDOWS_UNSAFE = /:|(^|[\\/])(con|prn|aux|nul|com\d|lpt\d)(\.[^\\/]*)?($|[\\/])/i

export function inside(base, path, platform = process.platform) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\0')) return null
  if (platform === 'win32' && WINDOWS_UNSAFE.test(path)) return null
  const rel = normalize(path)
  if (rel.startsWith('..') || isAbsolute(rel) || rel === '.') return null
  const full = join(base, rel)
  return relative(base, full).startsWith('..') ? null : full
}

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

const SHA = /^[a-f0-9]{64}$/
export const promised = input => SHA.test(input?.sha256) && Number.isSafeInteger(input?.size) && input.size >= 0 ? { sha: input.sha256, size: input.size } : null

export async function holds(path, { sha, size }) {
  const found = await stat(path).catch(() => null)
  if (!found?.isFile() || found.size !== size) return false
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk)
  } catch {
    return false
  }
  return hash.digest('hex') === sha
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

export async function changedFiles(dir, known = {}) {
  const changed = []
  const skipped = []
  let seen = 0
  async function walk(path, depth) {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || seen >= MAX_FILES) continue
      const full = join(path, entry.name)
      if (entry.isDirectory() && depth < MAX_DEPTH) await walk(full, depth + 1)
      if (!entry.isFile()) continue
      seen++
      const name = relative(dir, full).split(sep).join('/')
      if ((await stat(full)).size > MAX_FILE) { skipped.push(name); continue }
      const bytes = await readFile(full)
      const sha = sha256(bytes)
      if (known[name] !== sha) changed.push({ path: name, bytes, sha })
    }
  }
  await walk(dir, 0)
  return { changed, skipped }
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
