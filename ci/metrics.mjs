import { execFile } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { parseArgs, promisify } from 'node:util'

export const DEFAULT_DAYS = 1
export const PER_PAGE = 100
export const MAX_PAGES = 10
export const MAX_BRANCH_PAGES = 3
export const MAX_MAIN_PAGES = 20
export const PARALLEL = 8
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const MINUTE = 60 * 1000
const WORKFLOW = 'ci.yml'
const RUN_FIELDS = '[.workflow_runs[] | {id, created_at, updated_at, status, conclusion, head_branch, message: .head_commit.message}]'
const PR_FIELDS = '[.[] | {number, created_at, merged_at, updated_at, base: .base.ref, head: .head.ref}]'
const RED = ['failure', 'timed_out']

export const isMergeOfMain = message => /^Merge (remote-tracking )?branch '(origin\/)?main' into /.test(String(message ?? ''))

const execute = promisify(execFile)
const ghCall = async args => (await execute('gh', args, { encoding: 'utf8', maxBuffer: 2 ** 26 })).stdout

export async function readPages(call, path, jq, { max = MAX_PAGES, done = () => false } = {}) {
  const items = []
  for (let page = 1; page <= max; page++) {
    const batch = JSON.parse(await call(['api', `${path}${path.includes('?') ? '&' : '?'}per_page=${PER_PAGE}&page=${page}`, '--jq', jq]))
    items.push(...batch)
    if (batch.length < PER_PAGE || done(batch)) break
  }
  return items
}

export async function mergedPrs(repo, since, until, { call = ghCall } = {}) {
  const pulls = await readPages(call, `repos/${repo}/pulls?state=closed&base=main&sort=updated&direction=desc`, PR_FIELDS, {
    done: batch => Date.parse(batch.at(-1).updated_at) < since,
  })
  return pulls.filter(pr => pr.merged_at && Date.parse(pr.merged_at) >= since && Date.parse(pr.merged_at) < until)
}

export async function prRuns(repo, pr, { call = ghCall } = {}) {
  const runs = await readPages(call, `repos/${repo}/actions/workflows/${WORKFLOW}/runs?event=pull_request&branch=${encodeURIComponent(pr.head)}`, RUN_FIELDS, { max: MAX_BRANCH_PAGES })
  return runs.filter(run => run.head_branch === pr.head && Date.parse(run.created_at) >= Date.parse(pr.created_at) && Date.parse(run.created_at) <= Date.parse(pr.merged_at))
}

export async function mainRuns(repo, since, { call = ghCall } = {}) {
  return readPages(call, `repos/${repo}/actions/workflows/${WORKFLOW}/runs?event=push&branch=main`, RUN_FIELDS, {
    max: MAX_MAIN_PAGES,
    done: batch => batch.some(run => Date.parse(run.created_at) < since && run.conclusion === 'success'),
  })
}

export function redSpells(runs, since, until) {
  const judged = runs
    .filter(run => run.conclusion === 'success' || RED.includes(run.conclusion))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const spells = []
  let from = null
  for (const run of judged) {
    if (RED.includes(run.conclusion)) from ??= Date.parse(run.updated_at)
    else if (from !== null) {
      spells.push([from, Date.parse(run.updated_at)])
      from = null
    }
  }
  if (from !== null) spells.push([from, until])
  return spells
    .map(([start, end]) => [Math.max(start, since), Math.min(end, until)])
    .filter(([start, end]) => end > start)
}

export function percentile(values, share) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))]
}

export function measure({ prs, runsByPr, main, since, until }) {
  const runs = prs.flatMap(pr => runsByPr.get(pr.number) ?? [])
  const toMerge = prs.flatMap(pr => {
    const starts = (runsByPr.get(pr.number) ?? []).map(run => Date.parse(run.created_at))
    return starts.length ? [Date.parse(pr.merged_at) - Math.min(...starts)] : []
  })
  const spells = redSpells(main, since, until)
  return {
    since,
    until,
    merged: prs.length,
    runs: runs.length,
    refreshes: runs.filter(run => isMergeOfMain(run.message)).length,
    redMs: spells.reduce((sum, [start, end]) => sum + end - start, 0),
    redSpells: spells.length,
    timed: toMerge.length,
    p50: percentile(toMerge, 0.5),
    p90: percentile(toMerge, 0.9),
  }
}

export const duration = ms => {
  if (ms === null) return 'none'
  const minutes = Math.round(ms / MINUTE)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const share = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : 'none')
const stamp = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')

export function render(numbers) {
  const perPr = numbers.merged ? (numbers.runs / numbers.merged).toFixed(1) : 'none'
  return [
    `### CI metrics, ${stamp(numbers.since)} to ${stamp(numbers.until)} UTC`,
    '',
    '| Number | Value |',
    '| --- | --- |',
    `| PR ci runs per merged PR | ${perPr} (${numbers.runs} runs, ${numbers.merged} merged PRs) |`,
    `| Share of those runs on merge-of-main commits | ${share(numbers.refreshes, numbers.runs)} (${numbers.refreshes} of ${numbers.runs}) |`,
    `| Minutes main was red | ${Math.round(numbers.redMs / MINUTE)} (${numbers.redSpells} red spell${numbers.redSpells === 1 ? '' : 's'}) |`,
    `| First ci run to merge, p50 | ${duration(numbers.p50)} (${numbers.timed} PRs) |`,
    `| First ci run to merge, p90 | ${duration(numbers.p90)} |`,
    '',
  ].join('\n')
}

export async function pool(items, work, size = PARALLEL) {
  const results = Array.from({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  return results
}

export async function collect(repo, { days = DEFAULT_DAYS, now = Date.now(), call = ghCall } = {}) {
  const until = now
  const since = now - days * DAY
  const prs = await mergedPrs(repo, since, until, { call })
  const runsByPr = new Map(await pool(prs, async pr => [pr.number, await prRuns(repo, pr, { call })]))
  const main = await mainRuns(repo, since, { call })
  return measure({ prs, runsByPr, main, since, until })
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { days: { type: 'string', default: String(DEFAULT_DAYS) } } })
  const days = Number(values.days)
  if (!(days > 0)) {
    console.error(`--days takes a positive number of days, not '${values.days}'.`)
    process.exit(2)
  }
  const repo = process.env.GH_REPO ?? process.env.GITHUB_REPOSITORY ?? (await ghCall(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])).trim()
  const table = render(await collect(repo, { days }))
  console.log(table)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${table}`)
}
