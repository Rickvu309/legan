import { execFileSync } from 'node:child_process'
import { hostOf, isNextSettled, isSettled, moveLine, nextLine, placesOf, readApps, readPlace } from './address.mjs'
import { backendDeployments, pastOf, servedCommits, withDeployed } from './history.mjs'
import { judgeServerFiles } from './image.mjs'
import { MINUTE, readLive, runProgram } from './platform.mjs'
import { MIGRATION } from './schema.mjs'

export const AREAS = ['server', 'runner', 'site', 'app']
const SITE_INPUTS = [/^site\//, /^app\//, /^runner\//, /^server\/src\/modules\/identity\/address\.json$/]
const SITE = { relevant: (git, files) => ({ relevant: files.some(file => SITE_INPUTS.some(input => input.test(file))) }), quiet: 'no change it serves' }
const BACKEND = {
  relevant: (git, files, target) => {
    const judged = judgeServerFiles(files, files.length ? serverIgnore(git, target) : '')
    return { relevant: judged.runtime.length > 0, judged }
  },
  quiet: 'no change to what the backend image runs',
  backend: true,
}
const FULL_COMMIT = /^[0-9a-f]{40}$/

export const gitIn = root => (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const succeeds = run => {
  try {
    run()
    return true
  } catch {
    return false
  }
}

export function repositoryRoot(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function serverIgnore(git, commit) {
  try {
    return git('show', `${commit}:server/.dockerignore`)
  } catch {
    return ''
  }
}

function range(git, live, main, kind) {
  if (!live.commit) return { known: false, behind: null, needs: true, reason: live.problem }
  if (!FULL_COMMIT.test(live.commit) || !succeeds(() => git('cat-file', '-e', `${live.commit}^{commit}`))) {
    return { known: false, behind: null, needs: true, reason: `${live.commit} is not a commit this checkout knows` }
  }
  const same = live.commit === main
  if (!same && succeeds(() => git('merge-base', '--is-ancestor', main, live.commit))) {
    return { known: true, behind: null, newer: true, needs: false, reason: `newer than ${main.slice(0, 7)}` }
  }
  if (!same && !succeeds(() => git('merge-base', '--is-ancestor', live.commit, main))) {
    return { known: true, behind: null, needs: true, reason: `${live.commit.slice(0, 7)} is not on origin/main` }
  }
  const behind = same ? 0 : Number(git('rev-list', '--count', `${live.commit}..${main}`))
  const files = same ? [] : git('diff', '--name-only', '--no-renames', live.commit, main).split('\n').filter(Boolean)
  const migrations = kind.backend && files.some(file => MIGRATION.test(file))
    ? git('diff', '--name-only', '--no-renames', '--diff-filter=A', live.commit, main).split('\n').filter(file => MIGRATION.test(file))
    : []
  const touched = AREAS.filter(area => files.some(file => file.startsWith(area + '/')))
  const { relevant, judged } = kind.relevant(git, files, main)
  const dirty = live.dirty === true
  return {
    known: true,
    behind,
    touched,
    runnerChanged: files.some(file => file.startsWith('runner/')),
    migrations,
    ...(judged ? { judged } : {}),
    needs: relevant || dirty,
    reason: dirty ? 'it was built from a checkout with uncommitted changes' : relevant ? null : behind ? kind.quiet : null,
  }
}

export async function ciState(root, env, commit) {
  const r = await runProgram('gh', ['run', 'list', '--workflow', 'ci', '--branch', 'main', '--event', 'push', '--commit', commit, '--limit', '1', '--json', 'status,conclusion'], { cwd: root, env, timeout: MINUTE })
  if (r.missing) return { green: false, text: 'unknown, gh is not on PATH', setup: true }
  if (r.code !== 0) return { green: false, text: 'unknown, gh run list failed (is gh signed in?)', setup: true }
  let run
  try {
    run = JSON.parse(r.stdout)[0]
  } catch {
    return { green: false, text: 'unknown, gh answered something unreadable', setup: true }
  }
  if (!run) return { green: false, text: 'no ci run for this commit' }
  if (run.status !== 'completed') return { green: false, text: `ci ${run.status}` }
  return { green: run.conclusion === 'success', text: `ci ${run.conclusion}` }
}

export async function newestGreen(root, env) {
  const r = await runProgram('gh', ['run', 'list', '--workflow', 'ci', '--branch', 'main', '--event', 'push', '--limit', '40', '--json', 'headSha,status,conclusion'], { cwd: root, env, timeout: MINUTE })
  if (r.code !== 0) return null
  try {
    return JSON.parse(r.stdout).find(run => run.status === 'completed' && run.conclusion === 'success')?.headSha ?? null
  } catch {
    return null
  }
}

export function partsAt(root, live, target) {
  const git = gitIn(root)
  return {
    site: { ...live.site, ...range(git, live.site, target, SITE) },
    backend: { ...live.backend, ...range(git, live.backend, target, BACKEND) },
  }
}

export function resolveCommit(root, commit) {
  const git = gitIn(root)
  let sha
  try {
    sha = git('rev-parse', '--verify', '--quiet', `${commit}^{commit}`)
  } catch {
    return { problem: `${commit} is not a commit this checkout knows: run git fetch origin` }
  }
  const main = git('rev-parse', 'origin/main')
  if (!succeeds(() => git('merge-base', '--is-ancestor', sha, main))) return { problem: `${sha.slice(0, 7)} is not on origin/main` }
  return { sha }
}

export async function readState({ root, env, site, commit = null, look = {} }) {
  const git = gitIn(root)
  git('fetch', '--quiet', 'origin', 'main')
  const main = git('rev-parse', 'origin/main')
  const resolved = commit ? resolveCommit(root, commit) : { sha: main }
  if (resolved.problem) return { main, problem: resolved.problem }
  const target = resolved.sha
  const [seen, ci, green, railway] = await Promise.all([readLive(site), ciState(root, env, target), newestGreen(root, env), backendDeployments({ root, env })])
  const live = withDeployed(seen, railway)
  const parts = partsAt(root, live, target)
  const addresses = await readAddresses({ root, site, live, ...look })
  const history = { site: live.site.history ?? null, backend: railway.deployments ? servedCommits(railway.deployments) : null }
  for (const part of ['site', 'backend']) parts[part].rolledBackFrom = pastOf(root, live[part].commit, history[part]).rolledBackFrom
  return { main, target, ci, green, live, ...addresses, ...parts, railway: { deployments: railway.deployments ?? null, problem: railway.problem ?? null, missing: railway.missing === true } }
}

async function readAddresses({ root, site, live, open = true, ...looks }) {
  const { known, problem, apps, listed, next, move } = await readApps({ root, site, live, ...looks })
  const line = apps.length ? moveLine(move) : null
  const nextIs = next.state === 'none' ? null : nextLine(next)
  const at = { seen: { known, problem, apps, listed, next, move }, apps, listed, next, move, moveLine: line, nextLine: nextIs }
  const places = placesOf(apps)
  if (!known) return { ...at, wrong: false, addresses: places.map(({ name, address }) => ({ name, address, line: `${hostOf(address)} was not checked: ${problem}` })) }
  if (!open) return { ...at, wrong: false, addresses: [] }
  const looked = await Promise.all(places.map(place => readPlace({ site, apps, place, state: move.state, version: live.backend.commit, siteVersion: live.site.commit })))
  const addresses = looked.map(({ name, address, needed, nobody, problems, redirects, fine }) => {
    const all = [...problems, redirects].filter(Boolean)
    return { name, address, wrong: Boolean(redirects) || (needed && all.length > 0), line: `${all.length ? `${hostOf(address)} is wrong: ${all.join('; ')}` : fine}${needed ? '' : `. ${nobody}`}` }
  })
  return { ...at, wrong: addresses.some(one => one.wrong) || (nextIs !== null && !isNextSettled(next.state)) || (apps.length > 0 && !isSettled(move.state)), addresses }
}

export const addressLines = state => [...(state.moveLine ? [`move         ${state.moveLine}`] : []), ...(state.nextLine ? [state.nextLine] : []), ...state.addresses.map(({ name, line }) => `${name.padEnd(12)} ${line}`)]

export function rollbackLine(name, part) {
  if (!part.rolledBackFrom) return null
  return `the ${name} was rolled back: it serves ${part.commit.slice(0, 7)}, older than ${part.rolledBackFrom.slice(0, 7)}, which it served before`
}

export function describePart(part) {
  if (!part.known) return `${part.commit ? part.commit.slice(0, 12) : 'unknown'}, ${part.reason}`
  if (part.behind === null) return `${part.commit.slice(0, 7)}, ${part.reason}`
  if (part.behind === 0 && !part.needs) return `${part.commit.slice(0, 7)}, up to date`
  const parts = [`${part.commit.slice(0, 7)}, ${part.behind} commit${part.behind === 1 ? '' : 's'} behind`]
  if (part.behind) parts.push(part.touched.length ? `touching ${part.touched.map(a => a + '/').join(' ')}` : 'touching none of server/ runner/ site/ app/')
  if (part.migrations.length) parts.push(`${part.migrations.length} new migration${part.migrations.length === 1 ? '' : 's'}: ${part.migrations.join(' ')}`)
  if (part.reason) parts.push(part.needs ? part.reason : `nothing to deploy, ${part.reason}`)
  return parts.join(', ')
}

export const deployLine = sha => `git switch --detach ${sha} && node ci/ops.mjs deploy --commit ${sha}`

export function greenAdvice(root, state) {
  if (!state.green) return { line: 'none among the newest 40 ci runs on main', due: [] }
  const git = gitIn(root)
  const parts = partsAt(root, state.live, state.green)
  const due = ['site', 'backend'].filter(part => parts[part].needs)
  const behind = Number(git('rev-list', '--count', `${state.green}..${state.main}`))
  const where = behind ? `${behind} commit${behind === 1 ? '' : 's'} behind origin/main` : 'the tip of origin/main'
  return { due, line: due.length ? `${state.green.slice(0, 7)}, ${where}, ahead of the live ${due.join(' and ')}: ${deployLine(state.green)}` : `${state.green.slice(0, 7)}, ${where}, nothing to deploy at it` }
}
