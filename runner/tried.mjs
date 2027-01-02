import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function noteOf({ home, repo, version, shared }, commit) {
  const { key, install = null, checks, tools = [], env = [] } = repo
  const decides = [version ?? null, key, commit, install, checks.map(({ command, online = false }) => [command, online]), tools, env]
  if (shared) decides.push(shared)
  return join(home.work, `${shared ? 'shared-' : ''}tried-${createHash('sha256').update(JSON.stringify(decides)).digest('hex').slice(0, 32)}.json`)
}

function orderOf({ home, repo, shared }) {
  const { key, install = null, checks } = repo
  const decides = [key, install, checks.map(({ command, online = false }) => [command, online])]
  if (shared) decides.push(shared)
  return join(home.work, `${shared ? 'shared-' : ''}ordered-${createHash('sha256').update(JSON.stringify(decides)).digest('hex').slice(0, 32)}.json`)
}

function noted(context, work) {
  try {
    work()
  } catch (error) {
    context.log(`couldn't change a note about this repository: ${error.code ?? error.name}`)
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

export function needsOrder(context) {
  const file = orderOf(context)
  if (!existsSync(file)) return false
  try { utimesSync(file, new Date(), new Date()) } catch {}
  return true
}

export const keepOrder = context => noted(context, () => writeFileSync(orderOf(context), 'true\n', { mode: 0o600 }))
