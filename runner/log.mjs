import { appendFileSync, renameSync, statSync } from 'node:fs'

const LOG_LIMIT = 5 * 1024 * 1024
const LOOK_EVERY = 200

export function fileLog(file, { limit = LOG_LIMIT, during = act => act() } = {}) {
  let writes = 0
  return line => {
    const text = `${new Date().toISOString()} ${line}\n`
    during(() => {
      if (writes++ % LOOK_EVERY === 0) {
        try {
          if (statSync(file).size > limit) renameSync(file, `${file}.1`)
        } catch {}
      }
      try {
        appendFileSync(file, text, { mode: 0o600 })
      } catch {
        process.stderr.write(text)
      }
    })
  }
}
