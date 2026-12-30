import { appendFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { plain } from './failing-lines.mjs'
import { failuresOf, gh, laneOf } from './not-yours.mjs'
import { LANE_TASKS, LIMITS, STORY_TASKS, WORKFLOW } from './remote/lanes.mjs'

export const MAX_COMMITS = 20
export const SEARCH_MARK = 'Culprit search for run'
export const RUN_FILE = 'shaky-run.json'
const FINISHED = ['success', 'failure', 'timed_out']
const RED = ['failure', 'timed_out']
const POLL_MS = 30 * 1000
const LIMIT_MS = 50 * 60 * 1000
const STORY_LINE = /^\s+([a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*)(?::\s| \[[\w-]+\][\s:])/
const PASS_COUNT = /\d+\/\d+ (?:stories|documentation pages|entries) passed/
const LANE_STEP = 'node ci/remote.mjs run'

const json = (api, ...args) => JSON.parse(api(...args))
const short = sha => String(sha).slice(0, 7)
const lines = text => String(text).split('\n').filter(Boolean)
export const titleOf = branch => `${branch} is red`

export function finishedRuns(api, branch) {
  const query = branch === 'main' ? '&event=push' : ''
  return json(api, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}${query}&status=completed&per_page=100`).workflow_runs
    .filter(run => FINISHED.includes(run.conclusion))
}

export function flakeOf(api, run, branch) {
  const first = failuresOf(api, run.id, 1)
  const error = `Failed on the first attempt of ci on ${branch} at ${short(run.head_sha)}, then passed when its failed jobs ran once more.`
  const records = [
    ...first.tests.map(test => {
      const at = test.indexOf(': ')
      return { lane: test.slice(0, at), name: test.slice(at + 2) }
    }),
    ...[...first.unnamed, ...first.description].map(job => ({ lane: laneOf(job), name: `job ${job}` })),
  ].map(record => ({ ...record, error, own: false }))
  return { run: run.id, url: run.html_url, event: 'push', pr: null, at: run.updated_at, records }
}

export function settle(api, { branch = 'main', trigger = null, out = console.log } = {}) {
  const run = finishedRuns(api, branch)[0]
  if (!run) return out(`No finished ci run on ${branch}.`), { state: 'none' }
  const own = !trigger || String(run.id) === String(trigger)
  out(`Newest finished ci run on ${branch}: ${run.id} at ${short(run.head_sha)}, ${run.conclusion} on attempt ${run.run_attempt}.`)
  if (run.conclusion === 'success') {
    const flake = own && run.run_attempt > 1 ? flakeOf(api, run, branch) : null
    if (flake) out(`It failed first and passed when its failed jobs ran once more: ${flake.records.length} shaky entr${flake.records.length === 1 ? 'y' : 'ies'} recorded.`)
    return { state: 'green', run, flake }
  }
  if (run.run_attempt === 1) {
    if (!own) return out(`Run ${run.id} is not the run that finished, so its own event reruns it.`), { state: 'wait', run }
    api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun-failed-jobs`)
    out(`Reran the failed jobs of run ${run.id} once. ${branch} counts as red only if they fail again.`)
    return { state: 'rerun', run }
  }
  return { state: 'red', run }
}

function openIssue(api, title) {
  return lines(api('repos/{owner}/{repo}/issues?state=open&per_page=100', '--paginate', '--jq', '.[] | select(.pull_request == null) | {number, title}'))
    .map(line => JSON.parse(line)).filter(issue => issue.title === title).sort((a, b) => a.number - b.number)[0]?.number ?? null
}

const said = (api, issue) => [
  api(`repos/{owner}/{repo}/issues/${issue}`, '--jq', '.body // ""'),
  api(`repos/{owner}/{repo}/issues/${issue}/comments?per_page=100`, '--paginate', '--jq', '.[].body'),
].join('\n')

const comment = (api, issue, body) => api('-X', 'POST', `repos/{owner}/{repo}/issues/${issue}/comments`, '-f', `body=${body}`)

const jobsOf = (api, run) => json(api, `repos/{owner}/{repo}/actions/runs/${run}/jobs?filter=latest&per_page=100`).jobs

const redJobs = (api, run) => jobsOf(api, run).filter(job => RED.includes(job.conclusion) && job.name !== 'ci')

export const failedJobs = (api, run) => redJobs(api, run).map(job => job.name)

export const storiesIn = log => [...new Set(plain(String(log)).flatMap(line => STORY_LINE.exec(line)?.[1] ?? []))]

export function report(api, { branch = 'main', out = console.log } = {}) {
  const run = finishedRuns(api, branch)[0]
  if (!run) return out(`No finished ci run on ${branch}.`), { issue: null, search: false }
  const issue = openIssue(api, titleOf(branch))
  if (run.conclusion === 'success') {
    if (issue) {
      const how = run.run_attempt > 1 ? ' after its failed jobs ran once more; the first attempt\'s failures are on the shaky list' : ''
      comment(api, issue, `Green again at ${run.head_sha}${how}: ${run.html_url}`)
      api('-X', 'PATCH', `repos/{owner}/{repo}/issues/${issue}`, '-f', 'state=closed')
      out(`Closed #${issue}.`)
    }
    return { issue, search: false }
  }
  if (run.run_attempt === 1) return out(`Run ${run.id} is on its first attempt; its failed jobs rerun before anyone is told.`), { issue, search: false }
  const body = [
    `ci failed on \`${branch}\` at ${run.head_sha}, and failed again when its failed jobs ran once more (attempt ${run.run_attempt}).`,
    '',
    'Failed jobs:',
    ...failedJobs(api, run.id).map(job => `- ${job}`),
    '',
    `Run: ${run.html_url}`,
    `Read the log: \`gh run view ${run.id} --log-failed\``,
    `Fix or revert the commit that broke it. The culprit search names it below when more than one merge landed since the last green run. The next green run on ${branch} closes this issue.`,
  ].join('\n')
  if (!issue) {
    const created = json(api, '-X', 'POST', 'repos/{owner}/{repo}/issues', '-f', `title=${titleOf(branch)}`, '-f', `body=${body}`)
    out(`Opened #${created.number}.`)
    return { issue: created.number, search: true, run: run.id }
  }
  const before = said(api, issue)
  if (!before.includes(run.html_url)) {
    comment(api, issue, body)
    out(`Commented on #${issue}.`)
  }
  const search = !before.includes(SEARCH_MARK)
  if (!search) out(`#${issue} already has a culprit search, so none starts for run ${run.id}.`)
  return { issue, search, run: run.id }
}

export const DAILY = 'The daily Codex check is red'
export const TELLS = 'Tell when the daily run is red'

export function daily(api, { run: id, out = console.log }) {
  const url = json(api, `repos/{owner}/{repo}/actions/runs/${id}`).html_url
  const issue = openIssue(api, DAILY)
  const checks = jobsOf(api, id).filter(job => job.name !== TELLS)
  const failed = checks.filter(job => job.conclusion !== 'success').map(job => `${job.name}: ${job.conclusion ?? 'not finished'}`)
  if (checks.length && !failed.length) {
    if (!issue) return null
    comment(api, issue, `Green again: ${url}`)
    api('-X', 'PATCH', `repos/{owner}/{repo}/issues/${issue}`, '-f', 'state=closed')
    out(`Closed #${issue}.`)
    return issue
  }
  const body = [
    'The daily check of the newest Codex did not pass.', '', 'Jobs that did not end with success:', ...(failed.length ? failed.map(job => `- ${job}`) : ['- none ran']), '',
    `Run: ${url}`, `Read the log: \`gh run view ${id} --log-failed\``, 'The next green daily run closes this issue.',
  ].join('\n')
  if (issue) {
    comment(api, issue, body)
    out(`Commented on #${issue}.`)
    return issue
  }
  const { number } = json(api, '-X', 'POST', 'repos/{owner}/{repo}/issues', '-f', `title=${DAILY}`, '-f', `body=${body}`)
  out(`Opened #${number}.`)
  return number
}

export function failingStories(api, jobs) {
  const ids = {}
  for (const job of jobs) {
    const task = laneOf(job.name)
    if (!STORY_TASKS.includes(task) || ids[task] === null) continue
    const log = job.conclusion === 'failure' ? String(api(`repos/{owner}/{repo}/actions/jobs/${job.id}/logs`)) : ''
    const found = PASS_COUNT.test(log) ? storiesIn(log) : []
    ids[task] = found.length ? new Set([...(ids[task] ?? []), ...found]) : null
  }
  return ids
}

export function lanesOf(jobs, stories = {}) {
  const lanes = new Map()
  const skipped = []
  for (const job of jobs) {
    const task = laneOf(job)
    if (!LANE_TASKS.includes(task)) {
      skipped.push(job)
      continue
    }
    const named = stories[task]?.size ? `^(?:${[...stories[task]].sort().join('|')})$` : null
    const only = named && named.length <= LIMITS.only ? named : null
    if (STORY_TASKS.includes(task) && !only) {
      skipped.push(job)
      continue
    }
    const options = only ? { only } : {}
    const label = task
    lanes.set(label, { task, options, label })
  }
  return { lanes: [...lanes.values()], skipped: [...new Set(skipped)] }
}

export function spread(items, limit) {
  if (items.length <= limit) return items.map((item, at) => ({ item, at }))
  const picked = new Set(Array.from({ length: limit }, (_, k) => Math.round(k * (items.length - 1) / (limit - 1))))
  return [...picked].sort((a, b) => a - b).map(at => ({ item: items[at], at }))
}

export function probeConclusion(api, lane, conclusion) {
  if (!RED.includes(conclusion)) return conclusion
  const jobs = json(api, `repos/{owner}/{repo}/actions/runs/${lane.id}/jobs?per_page=100`).jobs
  const ran = jobs.filter(job => job.steps?.some(step => step.conclusion === 'failure' && step.name.includes(LANE_STEP)))
  if (!ran.length) return 'setup failed'
  if (!lane.options.only) return conclusion
  const wanted = new RegExp(lane.options.only)
  return ran.some(job => storiesIn(api(`repos/{owner}/{repo}/actions/jobs/${job.id}/logs`)).some(id => wanted.test(id))) ? conclusion : 'no named story failed'
}

export function verdictOf(results) {
  if (results.some(lane => RED.includes(lane.conclusion))) return 'fail'
  if (results.length && results.every(lane => lane.conclusion === 'success')) return 'pass'
  return 'unknown'
}

export function blame(commits, tested) {
  const known = tested.filter(entry => entry.verdict !== 'unknown').sort((a, b) => a.at - b.at)
  const passes = known.filter(entry => entry.verdict === 'pass')
  const lastPass = passes.at(-1)?.at ?? -1
  const firstFail = known.find(entry => entry.verdict === 'fail' && entry.at > lastPass)
  const shaky = known.filter(entry => entry.verdict === 'fail' && entry.at < lastPass).map(entry => commits[entry.at].sha)
  if (!firstFail) return { culprit: null, from: lastPass + 1, to: commits.length - 1, shaky }
  return { culprit: firstFail.at === lastPass + 1 ? commits[firstFail.at].sha : null, from: lastPass + 1, to: firstFail.at, shaky }
}

export const prOf = message => /\(#(\d+)\)\s*$/.exec(String(message).split('\n')[0])?.[1] ?? null

function startRun(api, { ref, sha, lane, request }) {
  api('-X', 'POST', 'repos/{owner}/{repo}/git/refs', '-f', `ref=refs/heads/${ref}`, '-f', `sha=${sha}`)
  const answer = api('-X', 'POST', `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/dispatches`,
    '-f', `ref=${ref}`, '-f', `inputs[task]=${lane.task}`, '-f', `inputs[options]=${JSON.stringify(lane.options)}`,
    '-f', `inputs[sha]=${sha}`, '-f', `inputs[request]=${request}`, '-F', 'return_run_details=true')
  try {
    const run = JSON.parse(answer || '{}')
    if (run.workflow_run_id) return { id: run.workflow_run_id, url: run.html_url ?? null }
  } catch {}
  return null
}

function findRun(api, { ref, request }) {
  const runs = json(api, `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=30`).workflow_runs
  const run = runs.find(r => String(r.display_title ?? r.name ?? '').includes(request))
  return run ? { id: run.id, url: run.html_url } : null
}

export async function search(api, { commits, lanes, scope, headKnown = true, wait = () => sleep(POLL_MS), limit = LIMIT_MS, clock = Date.now, out = console.log }) {
  const pool = headKnown ? commits.slice(0, -1) : commits
  const picked = spread(pool, MAX_COMMITS)
  const tested = picked.map(({ item, at }) => ({ at, sha: item.sha, lanes: lanes.map(lane => ({ ...lane, ref: `remote/culprit-${scope}/${short(item.sha)}/${lane.label.replace(/\W+/g, '-')}`, request: `culprit-${scope}-${short(item.sha)}-${lane.label.replace(/\W+/g, '-')}`, id: null, url: null, conclusion: null })) }))
  const runs = tested.flatMap(entry => entry.lanes.map(lane => ({ entry, lane })))
  const made = []
  try {
    for (const { entry, lane } of runs) {
      try {
        const started = startRun(api, { ref: lane.ref, sha: entry.sha, lane, request: lane.request })
        made.push(lane.ref)
        Object.assign(lane, started ?? {})
      } catch (error) {
        lane.conclusion = 'not started'
        out(`Could not start ${lane.label} on ${short(entry.sha)}: ${String(error.message).split('\n')[0]}`)
      }
    }
    out(`Started ${runs.filter(r => r.lane.conclusion !== 'not started').length} runs on ${tested.length} commits.`)
    const started = clock()
    for (;;) {
      const open = runs.filter(({ lane }) => lane.conclusion === null)
      if (!open.length || clock() - started >= limit) break
      await wait()
      for (const { lane } of open) {
        if (!lane.id) Object.assign(lane, findRun(api, lane) ?? {})
        if (!lane.id) continue
        const run = json(api, `repos/{owner}/{repo}/actions/runs/${lane.id}`)
        lane.url = run.html_url ?? lane.url
        if (run.status === 'completed') lane.conclusion = probeConclusion(api, lane, run.conclusion)
      }
    }
  } finally {
    for (const ref of made) {
      try {
        api('-X', 'DELETE', `repos/{owner}/{repo}/git/refs/heads/${ref}`)
      } catch (error) {
        out(`Could not delete ${ref}: ${String(error.message).split('\n')[0]}`)
      }
    }
  }
  for (const entry of tested) entry.verdict = verdictOf(entry.lanes)
  const known = headKnown ? [...tested, { at: commits.length - 1, sha: commits.at(-1).sha, verdict: 'fail', lanes: [] }] : tested
  return { tested: known, ...blame(commits, known) }
}

const linkOf = lane => lane.url ? `[${lane.conclusion ?? 'unfinished'}](${lane.url})` : lane.conclusion ?? 'unfinished'

export function render({ scope, commits, lanes, skipped = [], found, note = null }) {
  const name = at => `${short(commits[at].sha)}${prOf(commits[at].commit?.message) ? ` (#${prOf(commits[at].commit.message)})` : ''}`
  const head = [`${SEARCH_MARK} ${scope}`, '']
  if (note) return [...head, note].join('\n')
  const failing = entry => entry?.lanes?.filter(lane => RED.includes(lane.conclusion)).map(lane => lane.label) ?? []
  const culpritEntry = found.culprit ? found.tested.find(entry => entry.sha === found.culprit) : null
  const headline = found.culprit
    ? `${skipped.length ? `Culprit for ${lanes.map(l => l.label).join(', ')} only` : 'Culprit'}: ${name(found.from)}, "${commits[found.from].commit?.message?.split('\n')[0] ?? ''}". It fails ${failing(culpritEntry).join(', ') || lanes.map(l => l.label).join(', ')} while ${found.from ? name(found.from - 1) : 'the last green commit'} before it passes.`
    : found.from <= found.to ? `No single commit named. The break is in ${found.from === found.to ? name(found.from) : `${name(found.from)} to ${name(found.to)}`}; read its runs below.` : 'No commit failed again on its own run, so the break may be shaky.'
  const rows = found.tested.map(entry => `| ${name(entry.at)} | ${entry.verdict} | ${entry.lanes.length ? entry.lanes.map(linkOf).join(' ') : 'the red run on main'} |`)
  return [
    ...head,
    headline,
    ...(found.shaky.length ? ['', `These failed and a later commit passed, so they may be shaky: ${found.shaky.map(short).join(', ')}.`] : []),
    ...(skipped.length ? ['', `Not run on single commits: ${skipped.join(', ')}${found.culprit ? ', so their break may be anywhere in the range, even before the culprit above' : ''}.`] : []),
    '',
    `| Commit | Result | ${lanes.map(l => l.label).join(' ')} |`,
    '| --- | --- | --- |',
    ...rows,
  ].join('\n')
}

export async function find(api, { run: id, issue = null, out = console.log, ...rest }) {
  const run = json(api, `repos/{owner}/{repo}/actions/runs/${id}`)
  const branch = run.head_branch
  const scope = String(run.id)
  const post = body => {
    out(body)
    if (issue) comment(api, issue, body)
    return body
  }
  const green = finishedRuns(api, branch).find(r => r.conclusion === 'success' && Date.parse(r.created_at) < Date.parse(run.created_at))
  if (!green) return { body: post(render({ scope, note: `No green ci run on ${branch} before run ${id} in the newest 100, so there is no range to search.` })) }
  const compared = json(api, `repos/{owner}/{repo}/compare/${green.head_sha}...${run.head_sha}`)
  if (compared.status !== 'ahead') return { body: post(render({ scope, note: `${short(run.head_sha)} is ${compared.status} of the last green commit ${short(green.head_sha)}, so there is no straight range to search.` })) }
  const commits = compared.commits
  if (compared.total_commits > commits.length) return { body: post(render({ scope, note: `${compared.total_commits} commits landed since the last green run at ${short(green.head_sha)}, more than GitHub lists in one comparison, so there is no complete range to search.` })) }
  const range = `${commits.length} commit${commits.length === 1 ? '' : 's'} since the last green run at ${short(green.head_sha)} (${green.html_url})`
  if (commits.length === 1) {
    const only = commits[0]
    const pr = prOf(only.commit?.message)
    return { culprit: only.sha, body: post(render({ scope, note: `Culprit: ${short(only.sha)}${pr ? ` (#${pr})` : ''}, "${only.commit?.message?.split('\n')[0] ?? ''}". It is the only commit since the last green run at ${short(green.head_sha)}, so no extra runs were needed. Failed jobs: ${failedJobs(api, id).join(', ')}.` })) }
  }
  const jobs = redJobs(api, id)
  const { lanes, skipped } = lanesOf(jobs.map(job => job.name), failingStories(api, jobs))
  if (!lanes.length) return { body: post(render({ scope, note: `The failed jobs (${skipped.join(', ')}) cannot run on single commits, so the break is somewhere in ${range}.` })) }
  out(`Searching ${range} with ${lanes.map(l => l.label).join(', ')}.`)
  const found = await search(api, { commits, lanes, scope, out, ...rest })
  return { culprit: skipped.length ? null : found.culprit, found, body: post(render({ scope, commits, lanes, skipped, found })) }
}

export async function between(api, { good, bad, lanes, scope, out = console.log, ...rest }) {
  const compared = json(api, `repos/{owner}/{repo}/compare/${good}...${bad}`)
  if (compared.status !== 'ahead') throw new Error(`${bad} is ${compared.status} of ${good}.`)
  const commits = compared.commits
  const found = await search(api, { commits, lanes, scope, headKnown: false, out, ...rest })
  const body = render({ scope, commits, lanes, found })
  out(body)
  return { culprit: found.culprit, found, body }
}

const output = (env, values) => {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v ?? ''}\n`).join(''))
}

const USAGE = `Usage: node ci/culprit.mjs settle [branch] [--trigger <run id>] | report [branch] | daily <run id> | find <run id> [--issue <n>] | between <good sha> <bad sha> <lane>...
settle reruns the failed jobs of the newest finished ci run once, or writes ${RUN_FILE} for a run that passed on its rerun.
report opens, comments on or closes the "<branch> is red" issue. find names the merge that broke a red run. .github/workflows/red-main.yml runs all three.
between runs the lanes on up to ${MAX_COMMITS} commits after <good> up to <bad>, each on its own scratch ref, and names the first that fails.`

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { trigger: { type: 'string' }, issue: { type: 'string' } } })
  const [command, ...rest] = positionals
  const env = process.env
  if (command === 'settle') {
    const result = settle(gh, { branch: rest[0] ?? 'main', trigger: values.trigger ?? null })
    if (result.flake?.records.length) writeFileSync(RUN_FILE, JSON.stringify(result.flake))
    output(env, { state: result.state, run: result.run?.id })
  } else if (command === 'report') {
    const result = report(gh, { branch: rest[0] ?? 'main' })
    output(env, { issue: result.issue, search: result.search, run: result.run })
  } else if (command === 'daily' && rest[0]) {
    daily(gh, { run: rest[0] })
  } else if (command === 'find' && rest[0]) {
    await find(gh, { run: rest[0], issue: values.issue || null })
  } else if (command === 'between' && rest.length >= 3) {
    const [good, bad, ...names] = rest
    const { lanes } = lanesOf(names)
    const result = await between(gh, { good, bad, lanes, scope: `local-${short(bad)}-${Date.now().toString(36)}` })
    process.exit(result.culprit ? 0 : 1)
  } else {
    console.log(USAGE)
    process.exit(2)
  }
}
