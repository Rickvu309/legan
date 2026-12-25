const moved = file => `import fs from 'node:fs'
  import { syncBuiltinESMExports } from 'node:module'
  const read = fs.readFileSync
  const { now } = Date
  const ahead = () => { try { return Number(read(${JSON.stringify(file)}, 'utf8')) || 0 } catch { return 0 } }
  Date.now = () => now() + ahead() * 1000
  fs.readFileSync = (path, ...rest) => path === '/proc/stat' ? read(path, ...rest).replace(/^btime (\\d+)$/m, (_, booted) => 'btime ' + (Number(booted) + ahead())) : read(path, ...rest)
  syncBuiltinESMExports()`

export const HOURS = 6 * 3600

export const clockIn = file => `--import=data:text/javascript,${encodeURIComponent(moved(file))}`

export function ownClock(t) {
  const { now } = Date
  t.after(() => { Date.now = now })
  return seconds => { Date.now = () => now() + seconds * 1000 }
}

export const within = (ms, work, label) => {
  let timer
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${label} took longer than ${ms} ms`)), ms) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}
