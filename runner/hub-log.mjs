import { closeSync, fchmodSync, fstatSync, openSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileLog } from './log.mjs'

const KEEP_DAYS = 30
const DAY_MS = 24 * 60 * 60_000
const LOOK_MS = DAY_MS
const RETRY_MS = 60 * 60_000
const WAIT_MS = 3000
const LEFT_MS = 2000
const AGAIN_MS = 2
const NEWLINE = 10
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z(?= )/

const fileOf = home => join(home.home, 'hub.log')
const lockOf = file => `${file}.lock`
const nextOf = file => `${file}.next`

export const hubLogFiles = /^hub\.log(?:\.lock|(?:\.1)?(?:\.next)?)$/

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function isLeft(lock) {
  try {
    return Math.abs(Date.now() - statSync(lock).mtimeMs) > LEFT_MS
  } catch {
    return false
  }
}

function take(lock) {
  for (const end = performance.now() + WAIT_MS; performance.now() < end; pause(AGAIN_MS)) {
    try {
      closeSync(openSync(lock, 'wx', 0o600))
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') return false
      if (isLeft(lock)) rmSync(lock, { force: true })
    }
  }
  return false
}

function locked(file, act) {
  const held = take(lockOf(file))
  try {
    return act(held)
  } finally {
    if (held) rmSync(lockOf(file), { force: true })
  }
}

export const hubLog = (home, options) => fileLog(fileOf(home), { ...options, during: act => locked(fileOf(home), act) })

function readFrom(fd, at) {
  const bytes = Buffer.alloc(Math.max(0, fstatSync(fd).size - at))
  let read = 0
  while (read < bytes.length) {
    const more = readSync(fd, bytes, read, bytes.length - read, at + read)
    if (!more) break
    read += more
  }
  return bytes.subarray(0, read)
}

function writeAll(fd, bytes) {
  for (let at = 0; at < bytes.length;) {
    const wrote = writeSync(fd, bytes, at)
    if (!wrote) throw new Error('The disk took none of the bytes.')
    at += wrote
  }
}

function kept(bytes, oldest) {
  const lines = []
  let gone = 0
  let unread = 0
  for (let at = 0, end; at < bytes.length; at = end) {
    end = bytes.indexOf(NEWLINE, at) + 1
    const time = Date.parse(TIME.exec(bytes.toString('latin1', at, Math.min(end, at + 25)))?.[0] ?? '')
    if (time < oldest) {
      gone++
      continue
    }
    if (Number.isNaN(time)) unread++
    lines.push(bytes.subarray(at, end))
  }
  return { bytes: Buffer.concat(lines), gone, unread }
}

const isAt = (file, { dev, ino }) => {
  const now = statSync(file, { throwIfNoEntry: false })
  return !!now && now.dev === dev && now.ino === ino
}

function shorten(file, lock, oldest, before) {
  const next = nextOf(file)
  let from
  let to
  try {
    from = openSync(file, 'r')
  } catch (error) {
    if (error.code === 'ENOENT') return { gone: 0, unread: 0 }
    throw error
  }
  try {
    const first = readFrom(from, 0)
    const whole = first.lastIndexOf(NEWLINE) + 1
    const { bytes, gone, unread } = kept(first.subarray(0, whole), oldest)
    if (!gone) return { gone, unread }
    to = openSync(next, 'w', 0o600)
    fchmodSync(to, 0o600)
    writeAll(to, bytes)
    before?.(file)
    const done = locked(lock, held => {
      if (!held || !isAt(file, fstatSync(from)) || !isAt(next, fstatSync(to))) return false
      writeAll(to, readFrom(from, whole))
      if (!fstatSync(to).size && file !== lock) rmSync(file)
      else renameSync(next, file)
      return true
    })
    return done ? { gone, unread } : null
  } finally {
    closeSync(from)
    if (to !== undefined) {
      closeSync(to)
      rmSync(next, { force: true })
    }
  }
}

function limit(home, now, before) {
  const file = fileOf(home)
  const oldest = now - (KEEP_DAYS * DAY_MS - LOOK_MS)
  let unread = 0
  for (const each of [file, `${file}.1`]) {
    rmSync(nextOf(each), { force: true })
    let done = null
    for (let tries = 0; !done && tries < 3; tries++) done = shorten(each, file, oldest, before)
    if (!done) throw new Error('another process was changing the log')
    unread += done.unread
  }
  return unread
}

export function createLogLimit({ home, log, now = Date.now, before }) {
  let looked = null
  let wait = LOOK_MS
  return () => {
    const at = now()
    if (looked !== null && Math.abs(at - looked) < wait) return
    looked = at
    wait = LOOK_MS
    try {
      const unread = limit(home, at, before)
      if (unread) log(`hub: ${unread} ${unread === 1 ? 'line' : 'lines'} of the log had no time that can be read, so ${unread === 1 ? 'it stays' : 'they stay'} longer than ${KEEP_DAYS} days.`)
    } catch (error) {
      wait = RETRY_MS
      log(`hub: couldn’t remove the oldest lines of the log: ${error.code ?? error.message}. Legan tries again in an hour.`)
    }
  }
}
