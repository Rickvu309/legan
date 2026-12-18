import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'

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
