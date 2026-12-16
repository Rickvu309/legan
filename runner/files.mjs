import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'

// A session folder name from the server becomes one folder under tasks/, never a path.
const FOLDER = /^[a-z0-9][a-z0-9._-]{0,127}$/i
export const validFolder = folder => typeof folder === 'string' && FOLDER.test(folder) && !folder.includes('..')

// A relative path from the server, joined under base, or null when it would land anywhere else.
export function inside(base, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\0')) return null
  const rel = normalize(path)
  if (rel.startsWith('..') || isAbsolute(rel) || rel === '.') return null
  const full = join(base, rel)
  return relative(base, full).startsWith('..') ? null : full
}

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// The server takes files up to 50 MB.
export const MAX_FILE = 50 * 1024 * 1024
const MAX_FILES = 200
const MAX_DEPTH = 4

// The files in a session folder whose content differs from what the server already has (sent, or handed in as
// an input): [{ path, bytes, sha }]. Dot files and folders are the agents' own and stay on the computer.
// Files over 50 MB are named in skipped and never read.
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
