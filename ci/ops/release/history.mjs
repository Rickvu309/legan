import { execFileSync } from 'node:child_process'
import { MINUTE, RAILWAY_TARGET, runProgram } from './platform.mjs'

const COMMIT = /\b[0-9a-f]{40}\b/g
const SERVED = new Set(['SUCCESS', 'REMOVED', 'SLEEPING'])

export function commitOf(meta) {
  const found = new Set()
  const walk = value => {
    if (typeof value === 'string') for (const [sha] of value.matchAll(COMMIT)) found.add(sha)
    else if (value && typeof value === 'object') for (const inner of Object.values(value)) walk(inner)
  }
  walk(meta)
  return found.size === 1 ? [...found][0] : null
}

export async function backendDeployments({ root, env }) {
  const r = await runProgram('railway', ['deployment', 'list', ...RAILWAY_TARGET, '--limit', '50', '--json'], { cwd: root, env, timeout: MINUTE })
  if (r.missing) return { problem: 'the railway CLI is not on PATH', missing: true }
  if (r.code !== 0) return { problem: `railway deployment list ${r.reason ?? `exited ${r.code}`}` }
  let list
  try {
    list = JSON.parse(r.stdout)
  } catch {
    list = null
  }
  if (!Array.isArray(list)) return { problem: 'railway deployment list answered something unreadable' }
  const deployments = list
    .map(d => ({ id: String(d.id), status: String(d.status), createdAt: d.createdAt, commit: commitOf(d.meta) }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  return { deployments }
}

export const served = deployment => SERVED.has(deployment.status) && Boolean(deployment.commit)
export const withDeployed = (live, { deployments }) => ({ ...live, deployed: deployments?.find(served)?.commit ?? null })
export const servedCommits = deployments => deployments.filter(served).map(d => d.commit)

export const isAncestor = (root, older, newer) => {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', older, newer], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export function pastOf(root, live, past) {
  if (!live || !past) return { rolledBackFrom: null, previous: null }
  const others = past.filter(commit => commit !== live)
  return {
    rolledBackFrom: others.find(commit => isAncestor(root, live, commit)) ?? null,
    previous: others.find(commit => isAncestor(root, commit, live)) ?? null,
  }
}
