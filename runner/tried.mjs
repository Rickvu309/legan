import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function noteOf({ home, repo, version }, commit) {
  const { key, install = null, checks, tools = [], env = [] } = repo
  const decides = [version ?? null, key, commit, install, checks.map(({ command, online = false }) => [command, online]), tools, env]
  if (context.shared) decides.push(context.shared)
  return join(home.work, `${context.shared ? 'shared-' : ''}tried-${createHash('sha256').update(JSON.stringify(decides)).digest('hex').slice(0, 32)}.json`)
}

function noted(context, work) {
  try {
    work()
  } catch (error) {
    context.log(`couldn't change the note of a try: ${error.code ?? error.name}`)
  }
}

export const forgetTried = (context, commit) => noted(context, () => rmSync(noteOf(context, commit), { force: true }))

export function keepPassed(context, commit, checks) {
  const results = checks.map(({ status }) => status === 'passed' ? status : null)
  if (results.some(Boolean)) noted(context, () => writeFileSync(noteOf(context, commit), JSON.stringify(results), { mode: 0o600 }))
}

export function triedOn(context, commit) {
  try {
    return JSON.parse(readFileSync(noteOf(context, commit), 'utf8'))
  } catch {
    return []
  }
}
