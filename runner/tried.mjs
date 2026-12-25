import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RAN = new Set(['passed', 'failed'])

function noteOf({ home, repo, version }, commit) {
  const { key, install = null, checks, tools = [], env = [] } = repo
  const decides = [version ?? null, key, commit, install, checks.map(({ command, online = false }) => [command, online]), tools, env]
  return join(home.work, `tried-${createHash('sha256').update(JSON.stringify(decides)).digest('hex').slice(0, 32)}.json`)
}

export function keepTried(context, commit, checks) {
  const results = checks.map(({ status }) => RAN.has(status) ? status : null)
  if (results.some(Boolean)) writeFileSync(noteOf(context, commit), JSON.stringify(results), { mode: 0o600 })
}

export function triedOn(context, commit) {
  try {
    return JSON.parse(readFileSync(noteOf(context, commit), 'utf8'))
  } catch {
    return []
  }
}
