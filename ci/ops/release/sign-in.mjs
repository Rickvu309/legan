import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { ask, runProgram } from './platform.mjs'

export const SINCE = 'SPLIT_SINCE'
const SERVER_RULE = 'server/src/modules/identity/signInRule.ts'

export function has(root, commit, word, path) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) return false
  try {
    execFileSync('git', ['grep', '--quiet', '--fixed-strings', word, commit, '--', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export const siteSaysRule = (root, commit) => has(root, commit, SINCE, 'site/worker/*.js')
export const serverKnowsRule = (root, commit) => has(root, commit, 'x-legan-sign-in', SERVER_RULE)
export const siteKnowsFamily = (root, commit) => has(root, commit, 'FAMILY_COOKIE', 'site/worker/*.js')
export const serverKnowsFamily = (root, commit) => has(root, commit, 'identity.family_unclear', SERVER_RULE)

export async function secretSeen(secret, { root, env, wrangler }) {
  const listed = await runProgram('npx', ['--yes', wrangler, 'secret', 'list', '--format', 'json'], { cwd: join(root, 'site'), env, timeout: 120_000 })
  try {
    const names = JSON.parse(listed.stdout).map(one => one.name)
    return listed.code === 0 ? names.includes(secret) : null
  } catch {
    return null
  }
}

export const splitSeen = at => secretSeen(SINCE, at)

export async function serverTime(backend) {
  const health = await ask(backend, '/api/health', { init: { cache: 'no-store' } })
  const time = health.status === 200 ? Date.parse(health.headers.get('date') ?? '') : NaN
  return Number.isFinite(time) ? time : null
}
