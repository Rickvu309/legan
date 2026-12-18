import { execFileSync } from 'node:child_process'
import { MINUTE, readLive, runProgram } from './platform.mjs'

export const AREAS = ['server', 'runner', 'site', 'app']
const SITE_INPUTS = [/^site\//, /^app\//, /^runner\//, /^server\/src\/modules\/identity\/address\.json$/]
const BACKEND_INPUTS = [/^server\//]
const MIGRATION = /^server\/src\/modules\/[^/]+\/migrations\/[^/]+\.sql$/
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

function range(git, live, main, inputs) {
  if (!live.commit) return { known: false, behind: null, needs: true, reason: live.problem }
  if (!FULL_COMMIT.test(live.commit) || !succeeds(() => git('cat-file', '-e', `${live.commit}^{commit}`))) {
    return { known: false, behind: null, needs: true, reason: `${live.commit} is not a commit this checkout knows` }
  }
  if (!succeeds(() => git('merge-base', '--is-ancestor', live.commit, main))) {
    return { known: true, behind: null, needs: true, reason: `${live.commit.slice(0, 7)} is not on origin/main` }
  }
  const behind = Number(git('rev-list', '--count', `${live.commit}..${main}`))
  const files = git('diff', '--name-only', '--no-renames', live.commit, main).split('\n').filter(Boolean)
  const added = git('diff', '--name-only', '--no-renames', '--diff-filter=A', live.commit, main).split('\n').filter(Boolean)
  const touched = AREAS.filter(area => files.some(file => file.startsWith(area + '/')))
  const relevant = files.some(file => inputs.some(input => input.test(file)))
  const dirty = live.dirty === true
  return {
    known: true,
    behind,
    touched,
    runnerChanged: files.some(file => file.startsWith('runner/')),
    migrations: inputs === BACKEND_INPUTS ? added.filter(file => MIGRATION.test(file)) : [],
    needs: relevant || dirty,
    reason: dirty ? 'it was built from a checkout with uncommitted changes' : relevant ? null : behind ? 'no change it serves' : null,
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

export async function readState({ root, env, site }) {
  const git = gitIn(root)
  git('fetch', '--quiet', 'origin', 'main')
  const main = git('rev-parse', 'origin/main')
  const [live, ci] = await Promise.all([readLive(site), ciState(root, env, main)])
  return {
    main,
    ci,
    site: { ...live.site, ...range(git, live.site, main, SITE_INPUTS) },
    backend: { ...live.backend, ...range(git, live.backend, main, BACKEND_INPUTS) },
  }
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
