import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WAITS_MS = [0, 10_000, 30_000, 60_000, 120_000, 300_000]
const UNKNOWN = 4
const WELL_MS = 10 * 60 * 1000
const LEAVE_MS = 10_000

export function restarts(home) {
  const file = join(home.home, 'runner', 'failures')
  const read = () => { try { return Math.max(0, Math.trunc(Number(readFileSync(file, 'utf8')))) || 0 } catch { return 0 } }
  return {
    failed() {
      let count = read() + 1
      try {
        mkdirSync(join(home.home, 'runner'), { recursive: true, mode: 0o700 })
        writeFileSync(file, String(count), { mode: 0o600 })
      } catch {
        count = Math.max(count, UNKNOWN)
      }
      return { count, waitMs: WAITS_MS[Math.min(count, WAITS_MS.length) - 1] }
    },
    forgetOnce(runner, { wellMs = WELL_MS, everyMs = 60_000 } = {}) {
      const timer = setInterval(() => {
        if (runner.wellFor() < wellMs) return
        clearInterval(timer)
        try { rmSync(file, { force: true }) } catch {}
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
