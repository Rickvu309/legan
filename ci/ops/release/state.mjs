import { execFileSync } from 'node:child_process'
import { hostOf, isSettled, isSplit, isUsed, moveLine, pageProblem, readTask } from './address.mjs'
import { backendDeployments, pastOf, servedCommits } from './history.mjs'
import { judgeServerFiles } from './image.mjs'
import { MINUTE, readLive, runProgram } from './platform.mjs'
import { MIGRATION } from './schema.mjs'

export const AREAS = ['server', 'runner', 'site', 'app']
const SITE_INPUTS = [/^site\//, /^app\//, /^runner\//, /^server\/src\/modules\/identity\/address\.json$/]
const SITE = { relevant: (git, files) => ({ relevant: files.some(file => SITE_INPUTS.some(input => input.test(file))) }), quiet: 'no change it serves' }
const BACKEND = {
  relevant: (git, files, target) => {
    const judged = judgeServerFiles(files, serverIgnore(git, target))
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
  if (live.commit !== main && succeeds(() => git('merge-base', '--is-ancestor', main, live.commit))) {
    return { known: true, behind: null, newer: true, needs: false, reason: `newer than ${main.slice(0, 7)}` }
  }
  if (!succeeds(() => git('merge-base', '--is-ancestor', live.commit, main))) {
    return { known: true, behind: null, needs: true, reason: `${live.commit.slice(0, 7)} is not on origin/main` }
  }
  const behind = Number(git('rev-list', '--count', `${live.commit}..${main}`))
  const files = git('diff', '--name-only', '--no-renames', live.commit, main).split('\n').filter(Boolean)
  const added = git('diff', '--name-only', '--no-renames', '--diff-filter=A', live.commit, main).split('\n').filter(Boolean)
  const touched = AREAS.filter(area => files.some(file => file.startsWith(area + '/')))
  const { relevant, judged } = kind.relevant(git, files, main)
  const dirty = live.dirty === true
  return {
    known: true,
    behind,
    touched,
    runnerChanged: files.some(file => file.startsWith('runner/')),
    migrations: kind.backend ? added.filter(file => MIGRATION.test(file)) : [],
    ...(judged ? { judged } : {}),
    needs: relevant || dirty,
    reason: dirty ? 'it was built from a checkout with uncommitted changes' : relevant ? null : behind ? kind.quiet : null,
  }
}

export async function ciState(root, env, commit) {
  const r = await runProgram('gh', ['run', 'list', '--workflow', 'ci', '--commit', commit, '--limit', '1', '--json', 'status,conclusion'], { cwd: root, env, timeout: MINUTE })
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
  const r = await runProgram('gh', ['run', 'list', '--workflow', 'ci', '--branch', 'main', '--limit', '40', '--json', 'headSha,status,conclusion'], { cwd: root, env, timeout: MINUTE })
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

export async function readState({ root, env, site, commit = null }) {
  const git = gitIn(root)
  git('fetch', '--quiet', 'origin', 'main')
  const main = git('rev-parse', 'origin/main')
  const resolved = commit ? resolveCommit(root, commit) : { sha: main }
  if (resolved.problem) return { main, problem: resolved.problem }
  const target = resolved.sha
  const [live, ci, green, railway] = await Promise.all([readLive(site), ciState(root, env, target), newestGreen(root, env), backendDeployments({ root, env })])
  const parts = partsAt(root, live, target)
  const { task, factory } = await readAddresses({ root, site, live })
  const history = { site: live.site.history ?? null, backend: railway.deployments ? servedCommits(railway.deployments) : null }
  for (const part of ['site', 'backend']) parts[part].rolledBackFrom = pastOf(root, live[part].commit, history[part]).rolledBackFrom
  return { main, target, ci, green, live, task, factory, ...parts, railway: { deployments: railway.deployments ?? null, problem: railway.problem ?? null, missing: railway.missing === true } }
}

async function readAddresses({ root, site, live }) {
  const { known, problem, task, factory, move } = await readTask({ root, site, live })
  if (!known) {
    const unchecked = origin => ({ origin, known, wrong: false, line: origin && `${hostOf(origin)} was not checked: ${problem}` })
    return { task: { ...unchecked(task), move }, factory: unchecked(factory) }
  }
  const [first, second] = await Promise.all([
    readAddress({ origin: task, live, needed: isUsed(move.state) }),
    readAddress({ origin: task && factory, live, needed: isSplit(move.state), sendsTo: isSplit(move.state) ? null : task }),
  ])
  return {
    task: { ...first, move, wrong: first.wrong || (Boolean(task) && !isSettled(move.state)), line: first.line && `${first.line}, ${moveLine(move)}` },
    factory: { ...second, line: second.line && `${second.line}${isSplit(move.state) ? '' : ', nobody is sent there before the split'}` },
  }
}

async function readAddress({ origin, live, needed, sendsTo = null }) {
  if (!origin) return { origin: null, wrong: false, line: null }
  const [there, page] = await Promise.all([readLive(origin), pageProblem(origin, true, { sendsTo })])
  const problems = [
    ...(there.site.commit === live.site.commit ? [] : [there.site.commit ? `it serves ${there.site.commit.slice(0, 7)}, not ${live.site.commit.slice(0, 7)}` : there.site.problem]),
    ...(there.backend.commit === live.backend.commit ? [] : [there.backend.problem ?? `its backend is ${there.backend.commit.slice(0, 7)}`]),
    ...(page ? [`${page.path} answered ${page.res.status || page.res.failure}`] : []),
  ]
  return { origin, wrong: problems.length > 0 && needed, problems, line: `${hostOf(origin)} ${problems.length ? `is wrong: ${problems.join('; ')}` : `serves ${there.site.commit.slice(0, 7)}`}` }
}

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
