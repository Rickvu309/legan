import { chmodSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, read, readSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { open, readdir, rm, rmdir, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const { O_RDONLY, O_NOFOLLOW = 0, O_DIRECTORY = 0, O_NONBLOCK = 0 } = constants
const O_PATH = 0x200000
const LINUX = process.platform === 'linux'
const MAC = process.platform === 'darwin'
const WINDOWS = process.platform === 'win32'
const NOT_REAL = new Set(['ELOOP', 'EMLINK', 'ENOTDIR', 'ENXIO', 'ENODEV', 'EOPNOTSUPP', 'ENOTSUP'])
const MOST_TRIES = 3
const AT_ONCE = 16
const PIECE = 256 * 1024
const readPiece = promisify(read)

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

function untilClosed(found, shut = () => {}) {
  const going = new Set()
  let closed = false
  const now = () => {
    if (closed) throw new Error('This file or folder is already closed.')
    return found
  }
  return {
    get at() { return now().at },
    get fd() { return now().fd },
    use(work) {
      const doing = work(now())
      going.add(doing)
      return doing.finally(() => going.delete(doing))
    },
    close() {
      if (closed) return
      closed = true
      if (!going.size) return shut()
      return Promise.allSettled(going).then(shut)
    },
  }
}

function folderAt(fd, path, facts) {
  const { at, held } = fd === null ? { at: path, held: false } : heldAt(fd, path)
  return Object.assign(untilClosed({ at, fd }, () => { if (fd !== null) closeSync(fd) }), { held, ...facts })
}

function openFolder(dir) {
  const same = () => idOf(statSync(dir, exact))
  if (WINDOWS) return folderAt(null, dir, { dir, name: '', id: same(), same })
  const fd = openSync(dir, O_RDONLY | O_DIRECTORY)
  return folderAt(fd, dir, { dir, name: '', id: idOf(fstatSync(fd, exact)), same })
}

function openInside(parent, part) {
  const name = join(parent.name, part)
  const path = join(parent.at, part)
  const same = () => { const found = lookAt(join(parent.at, part)); return found?.isDirectory() ? idOf(found) : null }
  if (WINDOWS) {
    const found = lookAt(path)
    if (!found) throw Object.assign(new Error(`There is no ${name}.`), { code: 'ENOENT' })
    if (!found.isDirectory()) throw new NotReal(name)
    return folderAt(null, path, { name, parent, same, id: idOf(found) })
  }
  const fd = orNotReal(name, () => openSync(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW))
  return folderAt(fd, path, { name, parent, same, id: idOf(fstatSync(fd, exact)) })
}

async function closeAll(folder) {
  for (let at = folder; at; at = at.parent) {
    const left = at.close()
    if (left) await left
  }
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
    void closeAll(folder)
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
    const stat = fstatSync(fd)
    return Object.assign(untilClosed({ fd }, () => closeSync(fd)), { stat })
  } catch (error) {
    if (fd !== null) closeSync(fd)
    throw error
  } finally {
    void closeAll(folder)
  }
}

export function readReal(dir, path, most = Infinity) {
  const file = openReal(dir, path)
  try {
    const { size } = file.stat
    if (size > most) throw Object.assign(new Error(`${path} is too large.`), { code: 'TOO_LARGE' })
    const bytes = Buffer.alloc(size)
    let got = 0
    for (let more = 1; more && got < size; got += more) more = readSync(file.fd, bytes, got, size - got, got)
    return bytes.subarray(0, got)
  } finally {
    file.close()
  }
}

export async function* chunksOf(file) {
  const { size } = file.stat
  for (let at = 0; at < size;) {
    const { bytesRead, buffer } = await file.use(({ fd }) => readPiece(fd, Buffer.allocUnsafeSlow(Math.min(PIECE, size - at)), 0, Math.min(PIECE, size - at), at))
    if (!bytesRead) return
    at += bytesRead
    yield buffer.subarray(0, bytesRead)
  }
}

export async function writeReal(dir, path, chunks, check) {
  const [folders, name] = split(path)
  const folder = folderOf(dir, folders, madeInside)
  const part = `.legan-${randomBytes(6).toString('hex')}`
  try {
    const file = await folder.use(({ at }) => open(join(at, part), 'wx'))
    try {
      try { await file.writeFile(chunks()) } finally { await file.close() }
      check()
      sure(folder)
      renameSync(join(folder.at, part), join(folder.at, name))
    } catch (error) {
      rmSync(join(folder.at, part), { force: true })
      throw error
    }
  } finally {
    await closeAll(folder)
  }
}

export async function listReal(dir, visit) {
  async function walk(folder, depth) {
    const entries = await folder.use(({ at }) => readdir(at, { withFileTypes: true })).catch(() => [])
    try { sure(folder) } catch { return }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const name = join(folder.name, entry.name)
      if (!visit(entry, name, depth) || !entry.isDirectory()) continue
      let inside = null
      try { inside = openInside(folder, entry.name) } catch { continue }
      try { await walk(inside, depth + 1) } finally { await inside.close() }
    }
  }
  let top
  try { top = openFolder(dir) } catch { return }
  try { await walk(top, 0) } finally { await top.close() }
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
  let folder
  try {
    folder = openInside(parent, part)
  } catch (error) {
    if (error.code === 'ENOENT') return
    if (error.code === 'NOT_REAL') return parent.use(({ at }) => unlink(join(at, part))).catch(unlessGone)
    if (error.code !== 'EACCES') throw error
    letIn(join(parent.at, part))
    folder = openInside(parent, part)
  }
  try {
    sure(folder)
    if ((fstatSync(folder.fd).mode & 0o700) !== 0o700) fchmodSync(folder.fd, 0o700)
    const files = []
    for (const entry of await folder.use(({ at }) => readdir(at, { withFileTypes: true }))) {
      if (entry.isDirectory()) await empty(folder, entry.name)
      else files.push(entry.name)
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
      for (let name = files.pop(); name !== undefined; name = files.pop()) await folder.use(({ at }) => unlink(join(at, name))).catch(unlessGone)
    }))
  } finally {
    await folder.close()
  }
  await parent.use(({ at }) => rmdir(join(at, part))).catch(unlessGone)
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
    await parent.close()
  }
}
