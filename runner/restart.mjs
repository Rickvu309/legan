import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WAITS_MS = [0, 10_000, 30_000, 60_000, 120_000, 300_000]
const UNKNOWN = 4
const WELL_MS = 10 * 60 * 1000
const LEAVE_MS = 10_000
const TRIES = 3

export const isVersion = text => typeof text === 'string' && /^\d+\.\d+\.\d+$/.test(text)
const whole = number => Math.max(0, Math.trunc(Number(number))) || 0

export function restarts(home, version) {
  const file = join(home.home, 'runner', 'failures')
  const read = () => {
    let saved
    try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch {}
    if (typeof saved === 'number') saved = { count: saved }
    const named = ['to', 'from', 'skip', 'slow'].filter(key => isVersion(saved?.[key])).map(key => [key, saved[key]])
    return { count: whole(saved?.count), tries: whole(saved?.tries), ...Object.fromEntries(named) }
  }
  const write = record => {
    try {
      if (!Object.values(record).some(Boolean)) rmSync(file, { force: true })
      else {
        mkdirSync(join(home.home, 'runner'), { recursive: true, mode: 0o700 })
        writeFileSync(file, JSON.stringify(record), { mode: 0o600 })
      }
      return true
    } catch {
      return false
    }
  }
  return {
    failed({ own = true } = {}) {
      const saved = read()
      const mine = own && isVersion(version) && saved.to === version
      const count = saved.count + 1
      const tries = saved.tries + (mine ? 1 : 0)
      const known = write({ ...saved, count, tries }) ? count : Math.max(count, UNKNOWN)
      return { count: known, waitMs: WAITS_MS[Math.min(known, WAITS_MS.length) - 1], back: mine && tries >= TRIES && saved.from ? saved.from : null }
    },
    switched(to) {
      const { count, ...saved } = read()
      return write({ count, to, from: saved.to === version ? saved.from : version, tries: 0 })
    },
    tried(next, result) {
      const saved = read()
      const skip = result === 'broken' || (result === 'unsure' && saved.slow === next)
      write({ ...saved, slow: result === 'unsure' && !skip ? next : undefined, ...(skip && { skip: next }) })
      return skip
    },
    skipped: () => read().skip,
    skip: () => write({ ...read(), skip: version }),
    noWayBack: () => write({ ...read(), from: undefined }),
    forgetOnce(runner, { wellMs = WELL_MS, everyMs = 60_000 } = {}) {
      const timer = setInterval(() => {
        if (runner.wellFor() < wellMs) return
        clearInterval(timer)
        const { to, from, tries, skip, slow } = read()
        write({ skip, slow, ...(to !== version && { to, from, tries }) })
      }, everyMs).unref()
    },
  }
}

export async function within(work, ms) {
  let timer
  try {
    return await Promise.race([work, new Promise(ok => { timer = setTimeout(ok, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

export async function leave(runner, waitMs = LEAVE_MS) {
  if (runner) await within(runner.close().catch(() => {}), waitMs)
}
