import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { LANE_TASKS, LIMITS, STORY_TASKS, WORKFLOW } from '../remote/lanes.mjs'
import { TASKS, checkTask, describeTask, scratchRef } from '../remote/tasks.mjs'
import { MAX_SHARDS } from '../stories.mjs'
import { AUTO_MACHINES, PAGES_PER_MACHINE, PUBLIC_SITES, machinesFor, siteStepProblems, splitSteps } from '../remote/site.mjs'
import { REPEAT_RULE, copiesInput, groupFailures, repeatOf, repeatTask, tallyLine, tallyOf } from '../remote/repeat.mjs'
import { noUiTest, uiTestsNamed } from '../remote/ui-tests.mjs'
import { journeyNames, parseStep } from '../verify/core/steps.mjs'
import { GROUPS } from '../journeys-lane.mjs'
import { failuresOf } from './land.mjs'
import { conditionalReader, limitGuard, pacer, splitResponse } from './poll.mjs'

export const summary = 'Run one heavy check on CI from this commit, before a PR exists, and print its verdict; --status reads it later'

export const UNREACHABLE = 3
const FIND_TRIES = 30
const SETTLE_TRIES = 10
const FIND_PACE = { near: 3000, late: 15000 }
const USUAL_OF = 5
const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000
const PRUNE_STEP_MS = 1000
const AGE_UNITS = { m: 60000, h: 3600000, d: 86400000 }
export const WHOLE_LANE_PARTS = Object.fromEntries(STORY_TASKS.map(task => [task, MAX_SHARDS[task] ?? LIMITS.shards]))
const MOST_STORY_PARTS = Math.max(LIMITS.shards, ...Object.values(MAX_SHARDS))

export const USAGE = `Usage:
  node ci/dev.mjs remote <task> [options] [--repeat <n>] [--include-dirty] [--no-wait] [--json]
  node ci/dev.mjs remote --status [--wait] [--run <id>] [--json]
  node ci/dev.mjs remote --prune [--delete] [--json]

Tasks, each run on a GitHub runner by .github/workflows/${WORKFLOW} with the setup the ci workflow uses:
  ${LANE_TASKS.filter(t => !STORY_TASKS.includes(t) && t !== 'server').join(' | ')}      one lane of node ci/run.mjs
  ui --only <test name pattern>           only the ci/verify/core/*.ui-test.mjs tests so named, such as the film tests
  stories | a11y | parity [--only <story id pattern>] [--shard k/n] [--machines <n>]   builds Storybook, then checks the stories.
                                          With no --only and no --shard it is the whole lane, so it is split into parts that run side by side,
                                          each on its own runner: ${STORY_TASKS.map(task => `${task} ${WHOLE_LANE_PARTS[task]}`).join(', ')}. --machines <n> sets the number of parts,
                                          also for a wide --only; --machines 1 keeps it on one runner
  server [<server test file>...]          the server lane, or only these test files (src/.../x.test.ts)
  journey <name>                          node ci/verify.mjs journey on a fresh stack: ${journeyNames().join(', ')}
                                          or one group of them in sequence, as CI runs them: ${Object.keys(GROUPS).join(', ')}
  drive <step>...                         node ci/verify.mjs drive with these steps on a fresh stack
  drive --site <site> [--machines <n>] <step>...
                                          the same steps on a public site, signed out and with no stack: ${PUBLIC_SITES.join(' or ')}.
                                          The pages, each from an open step, spread over n runners, at most ${LIMITS.shards}; by default one per ${PAGES_PER_MACHINE} pages, at most ${AUTO_MACHINES}
  bench [--rounds <n>] [--issues <n>]     app/scripts/bench.mjs, this commit against its merge base with origin/main

It pushes the commit to the scratch branch remote/<branch>/<task> on origin, starts the workflow there, waits,
prints the failing lines of a red run, downloads the run's files (failure screenshots, evidence) into
.legan/remote/<run id>/, and deletes the scratch branch. It never pushes to main or to your branch.

  --repeat <n>     run n copies of the task side by side, each on its own runner, and print "k of n passed" with the
                   failing lines of each failed copy. For an unreliable test, story, journey or drive. At most 50
  --include-dirty  run on HEAD plus your uncommitted and untracked files, as a scratch commit. Your tree and index stay as they are
  --no-wait        print the run URL and return; read it later with remote --status
  --status         read the newest remote run started from this worktree, or --run <id>; --wait follows it to the end
  --prune          list the scratch branches under remote/ on origin, from any worktree or machine, whose workflow runs
                   all ended over a day ago. A branch with a run queued or in progress, with no run, or that moved since its
                   newest run is kept. It only prints the list; --delete deletes them, each leased at the commit it listed
  --json           print one JSON object

Exit codes: 0 green, 1 red or refused, 2 a usage or setup problem, ${UNREACHABLE} CI or origin could not be reached.`

class Stop extends Error {
  constructor(code, line, { keepRef = false } = {}) {
    super(line)
    this.code = code
    this.keepRef = keepRef
  }
}

class LimitStop extends Stop {}

const limitsFor = io => io.guard ?? limitGuard({ say: line => io.err(line), stop: line => { throw new LimitStop(UNREACHABLE, line) }, ...io.limits })

const OFFLINE = /could not resolve|connection (refused|reset|timed out)|timed? ?out|tls|eof|network is unreachable|HTTP 5\d\d|no such host|Could not read from remote/i
const firstLine = text => String(text).trim().split('\n').find(Boolean) ?? ''

function tools(io) {
  const run = (cmd, args, env) => {
    const r = spawnSync(cmd, args, { cwd: io.cwd, env: { ...io.env, ...env }, encoding: 'utf8', maxBuffer: 2 ** 28 })
    if (r.error?.code === 'ENOENT') throw new Stop(2, `${cmd} is not installed or not on PATH.`)
    return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
  }
  const where = run('git', ['rev-parse', '--show-toplevel'])
  if (!where.ok) throw new Stop(2, 'Run this inside a Legan checkout.')
  const root = where.stdout.trim()
  const git = (args, env) => {
    const r = spawnSync('git', args, { cwd: root, env: { ...io.env, ...env }, encoding: 'utf8', maxBuffer: 2 ** 28 })
    return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
  }
  const gitLater = args => new Promise(done => {
    const child = spawn('git', args, { cwd: root, env: io.env, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('close', status => done({ ok: status === 0, stderr }))
  })
  const call = args => {
    const r = spawnSync('gh', args, { cwd: root, env: io.env, encoding: 'utf8', maxBuffer: 2 ** 28 })
    if (r.error?.code === 'ENOENT') throw new Stop(2, 'gh is not installed or not on PATH.')
    const out = { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
    if (!out.ok && /gh auth login|not logged in/i.test(out.stderr)) throw new Stop(2, 'gh is not signed in. Run gh auth login.')
    return out
  }
  const guard = limitsFor(io)
  const reached = r => {
    if (!r.ok && OFFLINE.test(r.stderr)) throw new Stop(UNREACHABLE, `GitHub could not be reached: ${firstLine(r.stderr)}`)
    return r
  }
  const gh = (...args) => guard.again(() => call(args))
  const api = async (...args) => reached(await gh('api', ...args))
  const apiOnce = async (...args) => reached(await guard.once(() => call(['api', ...args])))
  const read = conditionalReader(api)
  return { root, git, gitLater, gh, api, apiOnce, read }
}

export function taskFromArgs(positionals, values) {
  const [task, ...rest] = positionals
  if (!TASKS.includes(task)) throw new Stop(2, `${task ? `No task ${task}.` : 'Name a task.'}\n${USAGE}`)
  const options = {}
  if (values.only !== undefined) options.only = values.only
  if (values.shard !== undefined) options.shard = values.shard
  if (values.rounds !== undefined) options.rounds = Number(values.rounds)
  if (values.issues !== undefined) options.issues = Number(values.issues)
  if (task === 'server' && rest.length) options.files = rest
  else if (task === 'journey') options.journey = rest.length === 1 ? rest[0] : undefined
  else if (task === 'drive') options.steps = rest
  else if (rest.length) throw new Stop(2, `${task} takes no ${rest.length === 1 ? 'argument' : 'arguments'} ${rest.join(' ')}.\n${USAGE}`)
  if (values.machines !== undefined && values.site === undefined && !STORY_TASKS.includes(task)) throw new Stop(2, `--machines spreads ${STORY_TASKS.join(', ')} or a drive --site over runners; ${task === 'drive' ? 'a stack drive' : task} runs on one.\n${USAGE}`)
  if (values.site !== undefined && values.repeat !== undefined) throw new Stop(2, `--repeat goes with one test, story, journey or stack drive, not a drive --site.\n${USAGE}`)
  if (values.site !== undefined) {
    if (task !== 'drive') throw new Stop(2, `--site goes with drive, not ${task}.\n${USAGE}`)
    return siteParts(rest, values)
  }
  if (task === 'ui' && options.only !== undefined && !uiTestsNamed(options.only).length) throw new Stop(2, noUiTest(options.only))
  if (task === 'journey' && options.journey === undefined) throw new Stop(2, `Name one journey: node ci/dev.mjs remote journey <name>. Journeys: ${journeyNames().join(', ')}.`)
  const checked = checkTask({ task, options, journeys: journeyNames() })
  if (checked.problems.length) throw new Stop(2, `Refused before pushing anything: ${checked.problems.join(' ')}`)
  const machines = STORY_TASKS.includes(task) ? storyMachines(task, values) : 1
  if (machines === 1) return { task, options: checked.options }
  return { task, options: checked.options, parts: Array.from({ length: machines }, (_, at) => ({ ...checked.options, shard: `${at + 1}/${machines}` })) }
}

export function storyMachines(task, values) {
  if (values.machines === undefined) return values.only === undefined && values.shard === undefined && values.repeat === undefined ? WHOLE_LANE_PARTS[task] : 1
  const machines = Number(values.machines)
  if (!Number.isInteger(machines) || machines < 1 || machines > MOST_STORY_PARTS) throw new Stop(2, `--machines is a whole number from 1 to ${MOST_STORY_PARTS}.`)
  if (machines > 1 && values.shard !== undefined) throw new Stop(2, `--shard runs one part and --machines runs every part, so they do not go together.\n${USAGE}`)
  if (machines > 1 && values.repeat !== undefined) throw new Stop(2, `--repeat runs copies of one check on one runner each, so it does not go with --machines above 1.\n${USAGE}`)
  return machines
}

function siteParts(steps, values) {
  const machines = values.machines === undefined ? machinesFor(steps, LIMITS.steps) : Number(values.machines)
  if (!Number.isInteger(machines) || machines < 1 || machines > LIMITS.shards) throw new Stop(2, `--machines is a whole number from 1 to ${LIMITS.shards}.`)
  const parts = (steps.length ? splitSteps(steps, machines) : [[]]).map(part => checkTask({ task: 'drive', options: { site: values.site, steps: part } }))
  const problems = [...new Set([...parts.flatMap(part => part.problems), ...siteStepProblems(steps, parseStep)])]
  if (problems.length) throw new Stop(2, `Refused before pushing anything: ${problems.join(' ')}`)
  return { task: 'drive', options: { site: parts[0].options.site, steps }, parts: parts.map(part => part.options) }
}

export const wireOptions = ({ task, options }) => {
  const { rounds, issues, ...rest } = options
  return task === 'bench' ? { ...rest, rounds, issues } : rest
}

const usableId = id => (Number.isSafeInteger(id) && id > 0) || (typeof id === 'string' && /^[1-9]\d*$/.test(id))
const titleOf = run => [run.display_title, run.name].find(title => typeof title === 'string') ?? ''

export function findRun(runs, request) {
  return (runs ?? []).find(run => run && typeof run === 'object' && usableId(run.id) && titleOf(run).split(/\s+/).includes(request)) ?? null
}

const DONE_RED = ['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required', 'stale']

export function verdictOf(run, record = {}, seconds) {
  const what = `remote ${record.label ?? 'run'} on ${String(record.sha ?? run.head_sha ?? '').slice(0, 7)}${seconds === undefined ? '' : ` in ${duration(seconds)}`}`
  if (run.status !== 'completed') return { code: 0, done: false, line: `Running: ${what} is ${run.status.replace('_', ' ')}. Follow it: node ci/dev.mjs remote --status --wait` }
  if (run.conclusion === 'success') return { code: 0, done: true, line: `Green: ${what} passed.` }
  if (run.conclusion === 'cancelled') return { code: 1, done: true, line: `Cancelled: ${what} was stopped, most often by a newer remote run of the same task from this branch.` }
  if (DONE_RED.includes(run.conclusion)) return { code: 1, done: true, line: `Red: ${what} ${run.conclusion === 'failure' ? 'failed' : `ended ${run.conclusion.replace('_', ' ')}`}. Fix it and run it again; run the check locally only to iterate on what CI showed.` }
  return { code: 1, done: true, line: `Red: ${what} ended ${run.conclusion}.` }
}

export function elapsed(run, record = {}) {
  const ended = Date.parse(run.updated_at)
  const asked = Date.parse(record.started ?? '')
  const from = asked <= ended ? asked : Date.parse(run.created_at)
  return Math.max(0, Math.round((ended - from) / 1000))
}

export const duration = seconds => seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`

const stateFile = root => join(root, '.legan', 'remote', 'runs.json')
const readRecords = root => existsSync(stateFile(root)) ? JSON.parse(readFileSync(stateFile(root), 'utf8')) : []
function saveRecord(root, record) {
  const records = readRecords(root).filter(r => r.id !== record.id)
  mkdirSync(join(root, '.legan', 'remote'), { recursive: true })
  writeFileSync(stateFile(root), `${JSON.stringify([...records, record].slice(-50), null, 2)}\n`)
}

function commitOf({ git }, includeDirty) {
  const head = git(['rev-parse', 'HEAD']).stdout.trim()
  if (!head) throw new Stop(2, 'This checkout has no commit.')
  const dirty = git(['status', '--porcelain']).stdout.split('\n').filter(Boolean)
  if (!dirty.length) return { sha: head, dirty: 0 }
  if (!includeDirty) {
    throw new Stop(1, `${dirty.length} uncommitted path${dirty.length === 1 ? '' : 's'} (${dirty.slice(0, 3).map(l => l.slice(3)).join(', ')}${dirty.length > 3 ? ', …' : ''}) would not reach CI. Commit them, or pass --include-dirty to run on HEAD plus them as a scratch commit that leaves your tree as it is.`)
  }
  const scratch = mkdtempSync(join(tmpdir(), 'legan-remote-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(scratch, 'index') }
    for (const args of [['read-tree', 'HEAD'], ['add', '-A']]) {
      const r = git(args, env)
      if (!r.ok) throw new Stop(2, `git ${args[0]} failed: ${firstLine(r.stderr)}`)
    }
    const tree = git(['write-tree'], env).stdout.trim()
    const made = git(['commit-tree', tree, '-p', head, '-m', 'remote: HEAD with uncommitted changes'])
    if (!made.ok) throw new Stop(2, `git commit-tree failed: ${firstLine(made.stderr)}`)
    return { sha: made.stdout.trim(), dirty: dirty.length }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

async function dispatch(t, { ref, task, options, sha, request, copies = 1 }, wait) {
  const r = await t.apiOnce('-X', 'POST', `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/dispatches`,
    '-f', `ref=${ref}`, '-f', `inputs[task]=${task}`, '-f', `inputs[options]=${JSON.stringify(options)}`,
    '-f', `inputs[sha]=${sha}`, '-f', `inputs[request]=${request}`, '-F', 'return_run_details=true', ...(copies > 1 ? ['-f', `inputs[copies]=${copiesInput(copies)}`] : []), '-i').catch(error => {
    if (error instanceof LimitStop) throw unsure({ ref, sha, request, cause: 'GitHub\'s API limit answered the start of the workflow' }, firstLine(error.message))
    throw error
  })
  if (r.limited) return settle(t, { ref, sha, request, tries: SETTLE_TRIES, cause: 'GitHub\'s API limit answered the start of the workflow' }, wait)
  return started(r, { ref, copies }) ?? settle(t, { ref, sha, request, tries: FIND_TRIES, cause: 'GitHub took the start of the workflow but gave back no run id' }, wait)
}

const unsure = ({ ref, sha, request, cause }, why) => new Stop(UNREACHABLE, `${cause}, so whether run ${request} started is unknown, and it is not started again: ${why.replace(/\.$/, '')}. Look for a run named ${request} on ${ref} in the Actions tab first. If there is none, delete the scratch branch only at the commit this command pushed, since a newer run may use the same name: git push origin --force-with-lease=refs/heads/${ref}:${sha} :refs/heads/${ref}. Then run the command again.`, { keepRef: true })

async function settle(t, { ref, sha, request, tries, cause }, wait) {
  let last = ''
  for (let i = 0; i < tries; i++) {
    if (i) await wait()
    const r = await t.api(`repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=30`).catch(error => {
      if (error instanceof Stop) throw unsure({ ref, sha, request, cause }, firstLine(error.message))
      throw error
    })
    const runs = runsIn(r)
    const found = findRun(runs, request)
    if (found) return { id: found.id, url: found.html_url }
    last = !r.ok ? `the list of runs answered ${firstLine(r.stderr)}` : runs ? '' : 'the list of runs was not readable'
  }
  throw unsure({ ref, sha, request, cause }, `no run named ${request} showed up in ${tries} looks${last ? `; the last look: ${last}` : ''}`)
}

function runsIn(r) {
  try {
    const runs = r.ok ? JSON.parse(r.stdout)?.workflow_runs : null
    return Array.isArray(runs) ? runs : null
  } catch {
    return null
  }
}

function started(r, { ref, copies }) {
  if (!r.ok) {
    if (/HTTP 404|Not Found/i.test(r.stderr)) throw new Stop(2, `GitHub has no workflow ${WORKFLOW} to start on ${ref}. A new workflow file starts only once it is on main.`)
    if (copies > 1 && /HTTP 422/i.test(r.stderr) && /copies/i.test(r.stderr)) throw new Stop(2, `This commit's ${WORKFLOW} cannot run copies yet: ${firstLine(r.stderr)} Rebase on origin/main for --repeat.`)
    if (/HTTP 422/i.test(r.stderr)) throw new Stop(1, `GitHub refused the inputs: ${firstLine(r.stderr)}`)
    throw new Stop(UNREACHABLE, `Could not start the workflow: ${firstLine(r.stderr)}`)
  }
  try {
    const answer = JSON.parse(splitResponse(r.stdout).body || '{}')
    return usableId(answer?.workflow_run_id) ? { id: answer.workflow_run_id, url: answer.html_url } : null
  } catch {
    return null
  }
}

async function readRun({ read }, id) {
  const r = await read(`repos/{owner}/{repo}/actions/runs/${id}`)
  if (!r.ok) throw new Stop(/HTTP 404|Not Found/i.test(r.stderr) ? 1 : UNREACHABLE, `Could not read run ${id}: ${firstLine(r.stderr)}`)
  return JSON.parse(r.stdout)
}

async function listJobs(tools, id) {
  const r = await tools.api(`repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100`)
  return r.ok ? { jobs: JSON.parse(r.stdout).jobs } : { problem: `Could not list the jobs: ${firstLine(r.stderr)}` }
}

const failuresOfJobs = (tools, jobs) => failuresOf(tools.gh, jobs.filter(job => DONE_RED.includes(job.conclusion)).map(job => ({ name: job.name, state: 'fail', url: job.html_url })))

async function failedJobs(tools, id) {
  const { jobs, problem } = await listJobs(tools, id)
  return problem ? [{ name: 'jobs', lines: [problem] }] : failuresOfJobs(tools, jobs)
}

async function repeatOutcome(tools, record, verdict, seconds) {
  const { jobs = [], problem } = await listJobs(tools, record.id)
  const tally = tallyOf(jobs, record.copies)
  const red = tally.failed.length + tally.stopped.length + tally.missing.length > 0
  const line = `${red ? 'Red' : 'Green'}: remote ${record.label} on ${String(record.sha).slice(0, 7)}, ${record.copies} copies side by side in ${duration(seconds)}: ${tallyLine(tally)}`
  return {
    tally,
    code: red ? 1 : verdict.code,
    verdict: problem ? `${verdict.line} ${problem}` : line,
    failures: problem ? [] : groupFailures(await failuresOfJobs(tools, jobs)),
    artifacts: [...tally.failed, ...tally.stopped].map(copy => `remote-${record.task}-${copy}`),
  }
}

async function download({ gh, root }, id, only = []) {
  const dir = join(root, '.legan', 'remote', String(id))
  rmSync(dir, { recursive: true, force: true })
  const r = await gh('run', 'download', String(id), '--dir', dir, ...only.flatMap(name => ['-n', name]))
  if (!r.ok) return { dir: null, names: [], note: /no (valid )?artifacts?( matches)?/i.test(r.stderr) ? 'the run kept no files' : `could not download its files: ${firstLine(r.stderr)}` }
  const names = existsSync(dir) ? readdirSync(dir) : []
  const report = names.map(name => join(dir, name, 'report.md')).find(existsSync)
  return { dir: relative(root, dir), names, note: names.length ? null : 'the run kept no files', report: report ? readFileSync(report, 'utf8').trimEnd() : null }
}

async function deleteRef({ gitLater }, ref, sha) {
  const r = await gitLater(['push', '--quiet', `--force-with-lease=refs/heads/${ref}:${sha}`, 'origin', `:refs/heads/${ref}`])
  if (r.ok || /remote ref does not exist/i.test(r.stderr)) return 'deleted'
  return /stale info|fetch first|non-fast-forward/i.test(r.stderr) ? 'moved' : firstLine(r.stderr.replace(/^error: /m, '')) || 'git push failed'
}

async function dropRef(t, record) {
  if (!record.ref || record.dropped) return null
  const gone = await deleteRef(t, record.ref, record.sha)
  if (gone === 'deleted') return { note: `deleted the scratch branch ${record.ref}`, done: true }
  if (gone === 'moved') return { note: `kept the scratch branch ${record.ref}: it moved, so a newer remote run uses it`, done: true }
  return { note: `could not delete the scratch branch ${record.ref}: ${gone}. node ci/dev.mjs remote --prune --delete deletes it once its run is over a day old`, done: false }
}

const stays = (error, record) => {
  if (error instanceof Stop && record.ref && !record.dropped) error.message = `${error.message} The scratch branch ${record.ref} stays while run ${record.id} may still be going: node ci/dev.mjs remote --status --wait --run ${record.id} deletes it when the run ends, and remote --prune --delete once the run is over a day old.`
  return error
}

export function historyOf(roots) {
  const byId = new Map()
  for (const root of new Set(roots)) {
    try {
      for (const r of readRecords(root)) byId.set(r.id, r)
    } catch {}
  }
  return [...byId.values()].sort((a, b) => String(a.started ?? '').localeCompare(String(b.started ?? '')))
}

const worktreesOf = git => git(['worktree', 'list', '--porcelain']).stdout.split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))

const taskOf = label => String(label ?? '').split(' ')[0]

export function usualFor(records, record) {
  const green = records.filter(r => r.conclusion === 'success' && Number.isFinite(r.seconds) && r.seconds > 0)
  const same = green.filter(r => r.label === record.label)
  const seconds = (same.length ? same : green.filter(r => taskOf(r.label) === taskOf(record.label))).slice(-USUAL_OF).map(r => r.seconds).sort((a, b) => a - b)
  return seconds.length ? seconds[Math.floor(seconds.length / 2)] * 1000 : 0
}

async function follow(t, io, values, record) {
  const usual = usualFor(historyOf([t.root, ...worktreesOf(t.git)]), record)
  const wait = pacer({ usual, knob: io.env.LEGAN_REMOTE_POLL_MS, since: Date.parse(record.started ?? '') || Date.now(), ...io.pace })
  let last = ''
  for (;;) {
    const run = await readRun(t, record.id).catch(error => { throw stays(error, record) })
    const seconds = run.status === 'completed' ? elapsed(run, record) : undefined
    const verdict = verdictOf(run, record, seconds)
    if (!verdict.done && values.wait) {
      const now = `wait    ${run.status.replace('_', ' ')}`
      if (now !== last && !values.json) io.out(now)
      last = now
      await wait()
      continue
    }
    const result = { id: record.id, url: run.html_url ?? record.url, task: record.task, label: record.label, sha: record.sha, ref: record.ref, status: run.status, conclusion: run.conclusion, code: verdict.code, verdict: verdict.line, failures: [], files: null, ...(record.copies > 1 ? { copies: record.copies } : {}) }
    if (verdict.done) {
      result.seconds = seconds
      const dropping = dropRef(t, record)
      const repeat = record.copies > 1 ? await repeatOutcome(t, record, verdict, seconds) : null
      if (repeat) Object.assign(result, { code: repeat.code, verdict: repeat.verdict, failures: repeat.failures, tally: repeat.tally })
      else if (verdict.code) result.failures = await failedJobs(t, record.id)
      const files = repeat && !repeat.artifacts.length ? { dir: null, names: [], note: 'every copy passed, so no files were kept' } : await download(t, record.id, repeat?.artifacts)
      result.files = files.dir
      result.fileNames = files.names
      result.fileNote = files.note
      result.report = files.report
      const dropped = await dropping
      result.refNote = dropped?.note ?? null
      saveRecord(t.root, { ...record, dropped: record.dropped || Boolean(dropped?.done), conclusion: run.conclusion, seconds })
    }
    return result
  }
}

function report(io, values, result) {
  if (values.json) {
    io.out(JSON.stringify(result))
    return
  }
  io.out(`run     ${result.url}`)
  if (result.report) io.out(result.report)
  for (const failure of result.failures) {
    io.out(`--- ${failure.name}`)
    for (const line of failure.lines) io.out(`    ${line}`)
  }
  if (result.files) io.out(`files   ${result.files}/ (${result.fileNames.join(', ')})`)
  else if (result.fileNote) io.out(`files   ${result.fileNote}`)
  if (result.refNote) io.out(`ref     ${result.refNote}`)
  io.out(result.verdict)
}

export async function runRemote(target, values, io) {
  const copies = repeatOf(values.repeat)
  if (!copies) throw new Stop(2, REPEAT_RULE)
  const t = tools(io)
  const { sha, dirty } = commitOf(t, values['include-dirty'])
  const branch = t.git(['symbolic-ref', '--quiet', '--short', 'HEAD']).stdout.trim()
  const label = describeTask(target)
  const ref = scratchRef({ branch, task: copies > 1 ? repeatTask(target.task, label) : target.part ? `${target.task}-${target.part}` : target.task === 'journey' ? `journey-${target.options.journey}` : target.task, sha })
  const request = `r-${randomBytes(4).toString('hex')}`
  if (!values.json) io.out(`remote  ${label} on ${sha.slice(0, 7)}${copies > 1 ? `, ${copies} copies side by side` : ''}${dirty ? ` (HEAD plus ${dirty} uncommitted path${dirty === 1 ? '' : 's'})` : ''}`)
  const pushed = t.git(['push', '--quiet', '--force', 'origin', `${sha}:refs/heads/${ref}`])
  if (!pushed.ok) throw new Stop(UNREACHABLE, `Could not push the scratch branch ${ref} to origin: ${firstLine(pushed.stderr)}`)
  if (!values.json) io.out(`push    ${ref}`)
  const started = new Date().toISOString()
  const wait = pacer({ ...FIND_PACE, knob: io.env.LEGAN_REMOTE_POLL_MS, since: Date.parse(started), ...io.pace })
  let found
  try {
    found = await dispatch(t, { ref, task: target.task, options: wireOptions(target), sha, request, copies }, wait)
  } catch (error) {
    if (!error.keepRef) await dropRef(t, { ref, sha })
    throw error
  }
  const { id } = found
  const url = found.url ?? (await readRun(t, id)).html_url
  const record = { id, url, task: target.task, label, sha, ref, branch, request, started, ...(copies > 1 ? { copies } : {}) }
  saveRecord(t.root, record)
  if (values['no-wait']) return { ...record, status: 'queued', code: 0, started: true }
  if (!values.json) io.out(`run     ${url}`)
  return { ...await follow(t, io, { ...values, wait: true }, record), root: t.root }
}

const picturesIn = dir => !existsSync(dir) ? 0 : readdirSync(dir, { recursive: true }).filter(name => String(name).endsWith('.png')).length

async function startSite(target, values, io) {
  const total = target.parts.length
  const begun = Date.now()
  if (!values.json) io.out(`remote  drive on ${new URL(target.options.site).host}: ${target.options.steps.length} steps on ${total} runner${total === 1 ? '' : 's'}`)
  const settled = await Promise.allSettled(target.parts.map((options, at) => {
    const tag = total === 1 ? '' : `[${at + 1}/${total}] `
    const tagged = { ...io, out: line => io.out(`${tag}${line}`), err: line => io.err(`${tag}${line}`) }
    return runRemote({ task: 'drive', options, part: total === 1 ? null : `${at + 1}of${total}` }, values, tagged).then(result => ({ result, tagged }))
  }))
  const seconds = Math.round((Date.now() - begun) / 1000)
  const results = settled.map(one => one.status === 'fulfilled' ? one.value.result : { code: one.reason instanceof Stop ? one.reason.code : 1, error: one.reason.message })
  const pictures = results.reduce((sum, result) => sum + (result.files ? picturesIn(join(result.root, result.files)) : 0), 0)
  const code = Math.max(...results.map(result => result.code ?? 0))
  if (values.json) {
    io.out(JSON.stringify({ code, seconds, pictures, runs: results.map(({ root, ...result }) => result) }))
    return code
  }
  settled.forEach((one, at) => {
    if (one.status === 'rejected') io.err(`${total === 1 ? '' : `[${at + 1}/${total}] `}${one.reason.message}`)
    else if (!one.value.result.started) report(one.value.tagged, values, one.value.result)
  })
  if (values['no-wait']) {
    io.out(`Started ${results.filter(result => result.url).map(result => result.url).join(' ')}\nRead each later: node ci/dev.mjs remote --status --wait --run <id>`)
    return code
  }
  for (const result of results.filter(result => result.id)) io.out(`fetch   gh run download ${result.id} --dir .legan/remote/${result.id}   (kept 7 days)`)
  io.out(`${code === 0 ? 'Green' : 'Red'}: ${pictures} picture${pictures === 1 ? '' : 's'} from ${total} runner${total === 1 ? '' : 's'} in ${duration(seconds)}, in the evidence folders above.`)
  return code
}

const listedParts = parts => parts.length === 1 ? `part ${parts[0]}` : `parts ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

async function startParts(target, values, io) {
  const total = target.parts.length
  const label = describeTask(target)
  const begun = Date.now()
  if (!values.json) io.out(`remote  ${label}: ${total} parts side by side, each on its own runner`)
  const settled = await Promise.allSettled(target.parts.map((options, at) => {
    const tag = `[${at + 1}/${total}] `
    const tagged = { ...io, out: line => io.out(`${tag}${line}`), err: line => io.err(`${tag}${line}`) }
    return runRemote({ task: target.task, options, part: `${at + 1}of${total}` }, values, tagged).then(result => ({ result, tagged }))
  }))
  const seconds = Math.round((Date.now() - begun) / 1000)
  const results = settled.map(one => one.status === 'fulfilled' ? one.value.result : { code: one.reason instanceof Stop ? one.reason.code : 1, error: one.reason.message })
  const code = Math.max(...results.map(result => result.code ?? 0))
  const red = results.flatMap((result, at) => result.code ? [at + 1] : [])
  const sha = String(results.find(result => result.sha)?.sha ?? '').slice(0, 7)
  const verdict = values['no-wait']
    ? `Started ${results.filter(result => result.url).length} of ${total} parts of remote ${label}.`
    : `${code === 0 ? 'Green' : 'Red'}: remote ${label}${sha ? ` on ${sha}` : ''}, ${total} parts side by side in ${duration(seconds)}: ${total - red.length} of ${total} passed${red.length ? `; ${listedParts(red)} did not. Run one part again: node ci/dev.mjs remote ${label} --shard ${red[0]}/${total}` : ''}.`
  if (values.json) {
    io.out(JSON.stringify({ code, seconds, parts: total, passed: total - red.length, verdict, runs: results.map(({ root, ...result }) => result) }))
    return code
  }
  settled.forEach((one, at) => {
    if (one.status === 'rejected') io.err(`[${at + 1}/${total}] ${one.reason.message}`)
    else if (!one.value.result.started) report(one.value.tagged, values, one.value.result)
  })
  if (values['no-wait']) io.out(`Started ${results.filter(result => result.url).map(result => result.url).join(' ')}\nRead each later: node ci/dev.mjs remote --status --wait --run <id>`)
  io.out(verdict)
  return code
}

async function start(positionals, values, io) {
  const target = taskFromArgs(positionals, values)
  if (target.parts) return target.options.site ? startSite(target, values, io) : startParts(target, values, io)
  const result = await runRemote(target, values, io)
  if (result.started) {
    if (values.json) io.out(JSON.stringify(result))
    else io.out(`Started ${result.url}\nRead it later: node ci/dev.mjs remote --status --wait`)
    return 0
  }
  report(io, values, result)
  return result.code
}

const ago = ms => ms >= AGE_UNITS.d ? `${Math.floor(ms / AGE_UNITS.d)}d` : ms >= AGE_UNITS.h ? `${Math.floor(ms / AGE_UNITS.h)}h` : `${Math.max(1, Math.floor(ms / AGE_UNITS.m))}m`

export function pruneVerdict(runs, { sha, total, now }) {
  if (!runs.length) return { keep: 'no workflow run was started on it' }
  const unnamed = runs.find(r => typeof r?.path !== 'string' || !r.path)
  if (unnamed) return { keep: `run ${unnamed?.id} names no workflow file, so it may not be a scratch branch` }
  if (runs.some(r => r.path !== `.github/workflows/${WORKFLOW}`)) return { keep: 'it has a run of another workflow, so it is not a scratch branch' }
  if (total > runs.length) return { keep: `it has ${total} runs, more than one page shows` }
  const open = runs.find(r => r.status !== 'completed')
  if (open) return { keep: `run ${open.id} is ${String(open.status).replace(/_/g, ' ')}` }
  const newest = runs.reduce((a, b) => Date.parse(b.created_at) > Date.parse(a.created_at) ? b : a)
  if (newest.head_sha !== sha) return { keep: `it points at ${sha.slice(0, 7)}, not at ${String(newest.head_sha).slice(0, 7)} that its newest run ${newest.id} ran, so a run may be about to start` }
  const since = now - Math.max(...runs.map(r => Date.parse(r.updated_at)))
  if (!(since >= 0)) return { keep: 'its runs carry no readable end time' }
  if (since <= PRUNE_AFTER_MS) return { keep: `its newest run ${newest.id} ended ${ago(since)} ago, within a day` }
  return { line: `run ${newest.id} ${newest.conclusion}, ended ${ago(since)} ago` }
}

const unreadLine = r => {
  const status = r.ok ? 'the answer was not JSON' : firstLine(r.stderr) || 'gh gave no reason'
  const why = /HTTP 404|Not Found/i.test(status) ? '. A 404 here most likely means the repo or the gh sign-in is wrong, not the branch: a branch with no runs reads as an empty list.' : ''
  return `its runs could not be read: ${status}; nothing was deleted for it${why}`
}

async function prune(values, io) {
  const t = tools(io)
  const listed = t.git(['ls-remote', '--heads', 'origin', 'refs/heads/remote/*'])
  if (!listed.ok) throw new Stop(UNREACHABLE, `Could not list the scratch branches on origin: ${firstLine(listed.stderr)}`)
  const heads = listed.stdout.split('\n').map(line => line.split('\t')).filter(([, name]) => name?.startsWith('refs/heads/remote/')).map(([sha, name]) => ({ sha, ref: name.slice('refs/heads/'.length) }))
  const wait = pacer({ knob: io.env.LEGAN_REMOTE_POLL_MS, near: PRUNE_STEP_MS, far: PRUNE_STEP_MS, late: PRUNE_STEP_MS, ...io.pace })
  const rows = []
  for (const [at, head] of heads.entries()) {
    if (at) await wait()
    const r = await t.read(`repos/{owner}/{repo}/actions/runs?branch=${encodeURIComponent(head.ref)}&per_page=100`)
    let answer = null
    try {
      answer = r.ok ? JSON.parse(r.stdout) : null
    } catch {}
    const verdict = Array.isArray(answer?.workflow_runs)
      ? pruneVerdict(answer.workflow_runs, { sha: head.sha, total: answer.total_count ?? 0, now: Date.now() })
      : { keep: unreadLine(r) }
    let row = verdict.keep ? { ...head, action: 'keep', why: verdict.keep } : { ...head, action: values.delete ? 'deleted' : 'would delete', why: verdict.line }
    if (row.action === 'deleted') {
      const gone = await deleteRef(t, head.ref, head.sha)
      if (gone === 'moved') row = { ...head, action: 'keep', why: 'it moved on origin before its delete, so a newer run uses it' }
      else if (gone !== 'deleted') row = { ...head, action: 'keep', why: `the delete failed: ${gone}` }
    }
    rows.push(row)
    if (!values.json) io.out(`${row.action.padEnd(7)} ${row.ref}: ${row.why}`)
  }
  const chosen = rows.filter(row => row.action !== 'keep')
  const scope = `${heads.length} scratch branch${heads.length === 1 ? '' : 'es'} under remote/ whose runs all ended over a day ago`
  if (values.json) io.out(JSON.stringify({ deleting: Boolean(values.delete), [values.delete ? 'deleted' : 'wouldDelete']: chosen.map(row => row.ref), refs: rows }))
  else io.out(values.delete ? `Deleted ${chosen.length} of ${scope}; kept ${rows.length - chosen.length}.` : `Dry run: would delete ${chosen.length} of ${scope}; deleted none. node ci/dev.mjs remote --prune --delete deletes them.`)
  return 0
}

async function status(values, io) {
  const t = tools(io)
  const records = readRecords(t.root)
  const record = values.run ? records.find(r => String(r.id) === values.run) ?? { id: values.run, label: 'run' } : records.at(-1)
  if (!record) throw new Stop(1, 'No remote run was started from this worktree. Start one: node ci/dev.mjs remote <task>')
  const result = await follow(t, io, values, record)
  report(io, values, result)
  return result.code
}

export async function run(argv, io) {
  io = { ...io, guard: limitsFor(io) }
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        only: { type: 'string' }, shard: { type: 'string' }, site: { type: 'string' }, machines: { type: 'string' }, rounds: { type: 'string' }, issues: { type: 'string' },
        repeat: { type: 'string' }, 'include-dirty': { type: 'boolean' }, 'no-wait': { type: 'boolean' }, json: { type: 'boolean' },
        status: { type: 'boolean' }, wait: { type: 'boolean' }, run: { type: 'string' }, help: { type: 'boolean' },
        prune: { type: 'boolean' }, delete: { type: 'boolean' },
      },
    })
  } catch (error) {
    io.err(`${error.message}\n${USAGE}`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if ((values.wait || values.run) && !values.status) {
    io.err(`--wait and --run go with --status.\n${USAGE}`)
    return 2
  }
  if (values.delete && !values.prune) {
    io.err(`--delete goes with --prune.\n${USAGE}`)
    return 2
  }
  if (values.prune && (values.status || positionals.length)) {
    io.err(`--prune takes no task and does not go with --status.\n${USAGE}`)
    return 2
  }
  try {
    return values.prune ? await prune(values, io) : values.status ? await status(values, io) : await start(positionals, values, io)
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    if (values.json) io.out(JSON.stringify({ error: error.message, code: error.code }))
    else (error.code === 0 ? io.out : io.err)(error.message)
    return error.code
  }
}
