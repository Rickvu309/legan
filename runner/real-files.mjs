import { chmodSync, closeSync, constants, createReadStream, createWriteStream, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { readdir, rm, rmdir, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const { O_RDONLY, O_NOFOLLOW = 0, O_DIRECTORY = 0, O_NONBLOCK = 0 } = constants
const O_PATH = 0x200000
const LINUX = process.platform === 'linux'
const MAC = process.platform === 'darwin'
const WINDOWS = process.platform === 'win32'
const NOT_REAL = new Set(['ELOOP', 'EMLINK', 'ENOTDIR', 'ENXIO', 'ENODEV', 'EOPNOTSUPP', 'ENOTSUP'])
const MOST_TRIES = 3
const AT_ONCE = 16

export class NotReal extends Error {
  constructor(path) {
    super(`“${path}” in the folder of this work is a link, or not a plain file or folder. Legan reads and writes only real files there. Remove it, then try again.`)
    this.code = 'NOT_REAL'
  }
}

const idOf = ({ dev, ino }) => `${dev}:${ino}`
const exact = { bigint: true }
const lookAt = path => lstatSync(path, { ...exact, throwIfNoEntry: false })

function heldAt(fd, path) {
  const { dev, ino } = fstatSync(fd, exact)
  const at = LINUX ? `/proc/self/fd/${fd}` : MAC ? `/.vol/${dev}/${ino}` : null
  try {
    if (at && idOf(statSync(at, exact)) === `${dev}:${ino}`) return { at, held: true }
  } catch {}
  return { at: path, held: false }
}

function orNotReal(path, work) {
  try {
    return work()
  } catch (error) {
    throw NOT_REAL.has(error.code) ? new NotReal(path) : error
  }
}

function openFolder(dir) {
  if (WINDOWS) return { dir, at: dir, held: false, name: '', id: idOf(statSync(dir, exact)), same: () => idOf(statSync(dir, exact)), close() {} }
  const fd = openSync(dir, O_RDONLY | O_DIRECTORY)
  return { dir, ...heldAt(fd, dir), name: '', id: idOf(fstatSync(fd, exact)), same: () => idOf(statSync(dir, exact)), close: () => closeSync(fd) }
}

function openInside(parent, part) {
  const name = join(parent.name, part)
  const path = join(parent.at, part)
  const same = () => { const found = lookAt(path); return found?.isDirectory() ? idOf(found) : null }
  const inside = { name, parent, same }
  if (WINDOWS) {
    const found = lookAt(path)
    if (!found) throw Object.assign(new Error(`There is no ${name}.`), { code: 'ENOENT' })
    if (!found.isDirectory()) throw new NotReal(name)
    return { ...inside, at: path, held: false, id: idOf(found), close: () => parent.close() }
  }
  const fd = orNotReal(name, () => openSync(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW))
  return { ...inside, fd, ...heldAt(fd, path), id: idOf(fstatSync(fd, exact)), close() { closeSync(fd); parent.close() } }
}

function sure(folder) {
  for (let at = folder; at; at = at.parent) if (!at.held && at.same() !== at.id) throw new NotReal(at.name || basename(at.dir))
}

function madeInside(parent, part) {
  for (let tries = 1; ; tries++) try {
    return openInside(parent, part)
  } catch (error) {
    if (tries === MOST_TRIES || !['ENOENT', 'NOT_REAL'].includes(error.code)) throw error
    const path = join(parent.at, part)
    if (lookAt(path)?.isSymbolicLink()) unlinkSync(path)
    try { mkdirSync(path) } catch (made) { if (made.code !== 'EEXIST') throw made }
  }
}

function folderOf(dir, parts, step = openInside) {
  let folder = openFolder(dir)
  try {
    for (const part of parts) folder = step(folder, part)
    sure(folder)
    return folder
  } catch (error) {
    folder.close()
    throw error
  }
}

function split(path) {
  const parts = path.split(WINDOWS ? /[\\/]/ : '/')
  if (parts.some(part => !part || part === '.' || part === '..')) throw new NotReal(path)
  return [parts.slice(0, -1), parts.at(-1)]
}

export function openReal(dir, path) {
  const [folders, name] = split(path)
  const folder = folderOf(dir, folders)
  let fd = null
  try {
    const full = join(folder.at, name)
    if (!O_NOFOLLOW && lookAt(full)?.isSymbolicLink()) throw new NotReal(path)
    fd = orNotReal(path, () => openSync(full, O_RDONLY | O_NOFOLLOW | O_NONBLOCK))
    const found = fstatSync(fd, exact)
    if (!found.isFile() || found.nlink > 1n) throw new NotReal(path)
    if (!folder.held) {
      sure(folder)
      const there = lookAt(full)
      if (!there?.isFile() || idOf(there) !== idOf(found)) throw new NotReal(path)
    }
    return { fd, stat: fstatSync(fd), close: () => closeSync(fd) }
  } catch (error) {
    if (fd !== null) closeSync(fd)
    throw error
  } finally {
    folder.close()
  }
}

export function readReal(dir, path, most = Infinity) {
  const { fd, stat, close } = openReal(dir, path)
  try {
    if (stat.size > most) throw new Error(`${path} is too large.`)
    const bytes = Buffer.alloc(stat.size)
    let got = 0
    for (let read = 1; read && got < bytes.length; got += read) read = readSync(fd, bytes, got, bytes.length - got, got)
    return bytes.subarray(0, got)
  } finally {
    close()
  }
}

export async function* chunksOf({ fd, stat }) {
  if (stat.size) yield* createReadStream('', { fd, autoClose: false, start: 0, end: stat.size - 1 })
}

export async function writeReal(dir, path, chunks, check) {
  const [folders, name] = split(path)
  const folder = folderOf(dir, folders, madeInside)
  const part = join(folder.at, `.legan-${randomBytes(6).toString('hex')}`)
  try {
    await pipeline(chunks, createWriteStream(part, { flags: 'wx' }))
    check()
    sure(folder)
    renameSync(part, join(folder.at, name))
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  } finally {
    folder.close()
  }
}

export async function listReal(dir, visit) {
  async function walk(folder, depth) {
    const entries = await readdir(folder.at, { withFileTypes: true }).catch(() => [])
    try { sure(folder) } catch { return }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const name = join(folder.name, entry.name)
      if (!visit(entry, name, depth) || !entry.isDirectory()) continue
      let inside = null
      try { inside = openInside({ ...folder, close() {} }, entry.name) } catch { continue }
      try { await walk(inside, depth + 1) } finally { inside.close() }
    }
  }
  let top
  try { top = openFolder(dir) } catch { return }
  try { await walk(top, 0) } finally { top.close() }
}

function letIn(path) {
  if (MAC) {
    const found = lookAt(path)
    if (found?.isDirectory()) chmodSync(`/.vol/${found.dev}/${found.ino}`, 0o700)
    return
  }
  const fd = openSync(path, O_PATH | O_DIRECTORY | O_NOFOLLOW)
  try { chmodSync(`/proc/self/fd/${fd}`, 0o700) } finally { closeSync(fd) }
}

const unlessGone = error => { if (error.code !== 'ENOENT') throw error }

async function empty(parent, part) {
  const path = join(parent.at, part)
  const shared = { ...parent, close() {} }
  let folder
  try {
    folder = openInside(shared, part)
  } catch (error) {
    if (error.code === 'ENOENT') return
    if (error.code === 'NOT_REAL') return unlink(path).catch(unlessGone)
    if (error.code !== 'EACCES') throw error
    letIn(path)
    folder = openInside(shared, part)
  }
  try {
    sure(folder)
    if ((fstatSync(folder.fd).mode & 0o700) !== 0o700) fchmodSync(folder.fd, 0o700)
    const files = []
    for (const entry of await readdir(folder.at, { withFileTypes: true })) {
      if (entry.isDirectory()) await empty(folder, entry.name)
      else files.push(entry.name)
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
      for (let name = files.pop(); name !== undefined; name = files.pop()) await unlink(join(folder.at, name)).catch(unlessGone)
    }))
  } finally {
    folder.close()
  }
  await rmdir(path).catch(unlessGone)
}

export async function removeReal(path) {
  let parent
  try { parent = openFolder(dirname(path)) } catch (error) { return unlessGone(error) }
  try {
    if (!parent.held) return await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    for (let tries = 1; ; tries++) try {
      return await empty(parent, basename(path))
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'EISDIR', 'EPERM'].includes(error.code) || tries === MOST_TRIES) throw error
    }
  } finally {
    parent.close()
  }
}
