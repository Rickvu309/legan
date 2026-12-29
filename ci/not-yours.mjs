import { spawnSync } from 'node:child_process'
import { failingLines, plain } from './failing-lines.mjs'

export const MARK = "Not this change's failure"
export const HALT_STEP = 'Stop if the title or body failed'
const DESCRIPTION_JOBS = ['title', 'pr-body']
const RED = ['failure', 'timed_out', 'cancelled']
const FINISHED = ['success', 'failure', 'timed_out']
const STORY = /^([a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*)(?::| \[|$)/
const NODE_TEST = /^✖ (.+?) \([\d.]+m?s\)$/
const TAP = /^not ok \d+ - (.+)$/
const JOURNEY = /^FAIL (\S+) in [\d.]+ m?s\b/
const TYPE_ERROR = /error TS\d+/
const RERUN_WINDOW_MS = 6 * 60 * 60 * 1000

export const laneOf = job => job.replace(/ \(.*\)$/, '')

const namesIn = lines => {
  const names = []
  for (const line of lines) {
    const match = STORY.exec(line) ?? NODE_TEST.exec(line) ?? TAP.exec(line) ?? JOURNEY.exec(line)
    if (match) names.push(match[1])
    else if (TYPE_ERROR.test(line)) names.push(line)
  }
  return names
}

const LANE_TITLE = /^[\w:-]+: /
const GENERIC = /^(?:… \d+ more lines|pass\s.*|Fix: .*|\d+ of \d+ .* failed\.)$/

export function testsOf(job, log) {
  const lane = laneOf(job)
  const tests = failingLines(log).flatMap(entry => {
    const names = namesIn(entry.lines)
    if (names.length || LANE_TITLE.test(entry.title)) return names
    return entry.lines.filter(line => !GENERIC.test(line))
  })
  return [...new Set(tests.map(name => `${lane}: ${name}`))]
}

export function compare(here, main) {
  const onMain = new Set(main.tests)
  const rows = [
    ...here.tests.map(test => ({ test, onMain: onMain.has(test) })),
    ...here.unnamed.map(job => ({ test: `${job}: no failing test could be named, read its log`, onMain: false })),
  ]
  return { rows, all: rows.length > 0 && rows.every(row => row.onMain) && !here.description.length }
}

const short = sha => sha.slice(0, 7)

export function note(here, main) {
  if (!main) return null
  const { rows, all } = compare(here, main)
  const rowLines = rows.map(row => `  ${row.onMain ? 'also on main' : 'only here   '}  ${row.test}`)
  const lines = [`Failing tests, checked against the newest finished ci run on main (${short(main.sha)}, ${main.conclusion}): ${main.url}`, ...rowLines]
  if (all) {
    return {
      all,
      lines,
      headline: `${MARK}: every failing test also fails on main at ${short(main.sha)}. If main turns green again on ${short(main.sha)}, this run's failed jobs rerun by themselves. If a fix commit turns it green, node ci/dev.mjs land --follow waits for that and updates this branch so CI tests the fix.`,
    }
  }
  const shared = rows.filter(row => row.onMain).length
  return { all, lines, headline: shared ? `${shared} of ${rows.length} failing tests also fail on main at ${short(main.sha)}; the rest are this change's.` : null }
}

const NOTE_LINE = /^(?:Failing tests, checked against |  also on main  |  only here     )/

export function noteOfLog(log) {
  const lines = plain(log)
  const headline = lines.map(line => line.replace(/^##\[error\]/, '')).find(line => markOf(line) || / failing tests also fail on main at /.test(line))
  const rows = lines.filter(line => NOTE_LINE.test(line))
  if (!rows.length) return null
  return { mark: headline ? markOf(headline) : null, lines: headline ? [headline, ...rows] : rows }
}

export function markOf(message) {
  const match = new RegExp(`^${MARK}: every failing test also fails on main at ([0-9a-f]{7,40})\\.`).exec(message ?? '')
  return match ? match[1] : null
}

const ESCAPES = '--allow-escape-sequences'

export const gh = (...args) => {
  const call = extra => spawnSync('gh', ['api', ...extra, ...args], { encoding: 'utf8', maxBuffer: 2 ** 28 })
  let r = call([])
  if (r.status !== 0 && (r.stderr ?? '').includes(ESCAPES)) r = call([ESCAPES])
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${(r.stderr ?? '').trim().split('\n')[0]}`)
  return r.stdout
}
const json = (api, route) => JSON.parse(api(route))
const halted = job => (job.steps ?? []).some(step => step.name === HALT_STEP && step.conclusion === 'failure')
const jobsOf = (api, run, attempt) => json(api, attempt ? `repos/{owner}/{repo}/actions/runs/${run}/attempts/${attempt}/jobs?per_page=100` : `repos/{owner}/{repo}/actions/runs/${run}/jobs?filter=latest&per_page=100`).jobs

export function failuresOf(api, run, attempt) {
  const red = jobsOf(api, run, attempt).filter(job => RED.includes(job.conclusion) && job.name !== 'ci' && !halted(job))
  const description = red.filter(job => DESCRIPTION_JOBS.includes(job.name)).map(job => job.name)
  const tests = []
  const unnamed = []
  for (const job of red.filter(job => !DESCRIPTION_JOBS.includes(job.name))) {
    const found = job.conclusion === 'failure' ? testsOf(job.name, api(`repos/{owner}/{repo}/actions/jobs/${job.id}/logs`)) : []
    if (found.length) tests.push(...found)
    else unnamed.push(job.name)
  }
  return { description, tests: [...new Set(tests)], unnamed }
}

export function newestOnMain(api) {
  const runs = json(api, 'repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main&event=push&status=completed&per_page=100').workflow_runs
  return runs.find(run => FINISHED.includes(run.conclusion)) ?? null
}

export function mainSide(api, run) {
  if (!run) return null
  const side = { sha: run.head_sha, url: run.html_url, conclusion: run.conclusion, tests: [] }
  if (run.conclusion === 'success') return side
  return { ...side, tests: failuresOf(api, run.id).tests }
}

export function noteFor(api, { run, base, against }) {
  if (base !== 'main') return null
  const here = failuresOf(api, run)
  if (!here.tests.length && !here.unnamed.length) return null
  return note(here, mainSide(api, against ? json(api, `repos/{owner}/{repo}/actions/runs/${against}`) : newestOnMain(api)))
}

export function rerunPlan(green, candidates) {
  const plan = []
  for (const c of candidates) {
    const skip = why => plan.push({ run: c.run.id, pr: c.pr, rerun: false, why })
    if (!c.base) skip('it has no open pull request')
    else if (c.base !== 'main') skip(`based on ${c.base}, not main`)
    else if (c.run.run_attempt !== 1) skip(`already on attempt ${c.run.run_attempt}`)
    else if (c.newest !== c.run.id) skip(`a newer run ${c.newest} replaced it`)
    else if (!c.mark) skip('some failure was its own')
    else if (!green.head_sha.startsWith(c.mark)) skip(`its failures were on main at ${c.mark}, and main turned green through a fix commit ${short(green.head_sha)}; run node ci/dev.mjs land on it`)
    else plan.push({ run: c.run.id, pr: c.pr, rerun: true, why: `every failure was on main at ${c.mark}, which is green again` })
  }
  return plan
}

export function rerunAfterGreen(api, { branch = 'main', now = Date.now(), out = console.log } = {}) {
  const query = branch === 'main' ? '&event=push' : ''
  const runs = json(api, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}${query}&status=completed&per_page=100`).workflow_runs
  const green = runs.find(run => FINISHED.includes(run.conclusion))
  if (!green || green.conclusion !== 'success') return out(`The newest finished ci run on ${branch} is not green, so nothing is rerun.`), []
  if (green.run_attempt === 1) return out(`${branch} is green at ${short(green.head_sha)} on its first attempt. A PR whose failures were on an older ${branch} commit needs that fix, which a rerun cannot pick up, so nothing is rerun.`), []
  const since = new Date(Math.min(now, Date.parse(green.created_at)) - RERUN_WINDOW_MS).toISOString()
  const failed = json(api, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=pull_request&status=failure&created=>=${since}&per_page=100`).workflow_runs
  const candidates = failed.map(run => {
    const pr = run.pull_requests?.[0]
    const base = pr?.base?.ref ?? null
    if (base !== 'main' || run.run_attempt !== 1) return { run, pr: pr?.number, base, newest: run.id, mark: null }
    const newest = json(api, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=pull_request&branch=${encodeURIComponent(run.head_branch)}&per_page=1`).workflow_runs[0]?.id ?? run.id
    if (newest !== run.id) return { run, pr: pr.number, base, newest, mark: null }
    const verdict = jobsOf(api, run.id).find(job => job.name === 'ci')
    const annotations = verdict ? json(api, `repos/{owner}/{repo}/check-runs/${verdict.id}/annotations`) : []
    const mark = annotations.map(a => markOf(a.message)).find(Boolean) ?? null
    return { run, pr: pr.number, base, newest, mark }
  })
  const plan = rerunPlan(green, candidates)
  for (const step of plan) {
    out(`${step.rerun ? 'rerun' : 'skip '}  #${step.pr ?? '?'} run ${step.run}: ${step.why}`)
    if (step.rerun) api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${step.run}/rerun-failed-jobs`)
  }
  return plan
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'rerun') rerunAfterGreen(gh, { branch: rest[0] ?? 'main' })
  else if (command === 'note') {
    const result = noteFor(gh, { run: rest[0], base: 'main', against: rest[1] })
    console.log(result ? [result.headline, ...result.lines].filter(Boolean).join('\n') : 'No failing job to compare, or no base on main.')
  } else {
    console.log('Usage: node ci/not-yours.mjs note <run id> [main run id] | rerun [branch]')
    process.exit(2)
  }
}
