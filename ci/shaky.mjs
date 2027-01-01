import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { STORY_LANES } from './stories.mjs'

export const SHAKY_DIR = 'ci-shaky'
export const RUN_FILE = 'shaky-run.json'
export const ARTIFACT = 'shaky'
export const ISSUE_TITLE = 'Shaky tests and stories'
export const LIST_AUTHOR = 'github-actions[bot]'
export const WINDOW_DAYS = 30
const DAY = 24 * 60 * 60 * 1000
export const MAX_FRESH = 8
export const READ_BUDGET_MS = 60 * 1000
export const BODY_LIMIT = 65_000
const SEEN_DAYS = 3
const ERROR_CHARS = 160
const NEVER_FAILED = 'the first run\'s log names it'
const FEWEST_ROWS = 20
const MINUTE = 60 * 1000

export function readShaky(dir) {
  if (!existsSync(dir)) return []
  const lines = readdirSync(dir, { recursive: true })
    .filter(file => String(file).endsWith('.jsonl'))
    .sort()
    .flatMap(file => readFileSync(join(dir, String(file)), 'utf8').split('\n').filter(Boolean))
  const byKey = new Map()
  for (const line of lines) {
    const record = JSON.parse(line)
    byKey.set(`${record.lane} ${record.name}`, record)
  }
  return [...byKey.values()]
}

export function passedOnRetry(state) {
  const last = state.at(-1) ?? {}
  const before = state.at(-2) ?? {}
  return Object.entries(last)
    .filter(([key, test]) => test.passed_on_attempt >= 1 && !(key in before) && !test.children?.length)
    .map(([key, test]) => ({ name: test.name, file: key.replace(/:\d+:\d+(:\(\d+\))?$/, '') }))
}

export const rerunStateFile = (name, pid = process.pid) => join(tmpdir(), `legan-rerun-${pid}-${name.replace(/\W+/g, '-')}.json`)

export async function rerunFailures({ lane, step, env, attempt, note }) {
  const state = rerunStateFile(step.name)
  rmSync(state, { force: true })
  const stepEnv = { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --test-rerun-failures=${state}`.trim() }
  try {
    const first = await attempt(stepEnv, { retry: false })
    if (first.ok || !existsSync(state)) return first
    const second = await attempt(stepEnv, { retry: true })
    const ms = first.ms + second.ms
    if (!second.ok) return { ...first, ms, output: `${first.output.trimEnd()}\nRan the failed tests once more, and they failed again.\n` }
    for (const test of passedOnRetry(JSON.parse(readFileSync(state, 'utf8')))) {
      note({ lane, name: test.name, files: [join(step.tests, test.file)], error: firstFailureOf(first.output, test.name) }, env)
    }
    return { ...second, ms, earlier: first.output }
  } finally {
    rmSync(state, { force: true })
  }
}

const placeOf = frames => {
  const places = frames.map(frame => frame.match(/([^\s()\\/]+):(\d+):\d+\)?$/)).filter((found, i) => found && !frames[i].includes('node:'))
  const place = places.find(([, file]) => /\.(?:ui-)?test\.[cm]?[jt]sx?$/.test(file)) ?? places[0]
  return place ? `(${place[1]}:${place[2]})` : ''
}

export function firstFailureOf(output, name) {
  const lines = stripVTControlCharacters(String(output)).split('\n').map(line => line.trim())
  const at = lines.findLastIndex(line => line.startsWith(`✖ ${name} (`))
  const next = lines.findIndex((line, i) => i > at && /^(?:✖ |test at )/.test(line))
  const [error, ...rest] = at === -1 ? [] : lines.slice(at + 1, next === -1 ? undefined : next).filter(Boolean)
  if (!error) return 'it did not run the first time, because its file or its group failed before'
  const trace = rest.findIndex(line => line.startsWith('at '))
  if (trace === -1) return error
  const said = rest.slice(0, trace)
  const differs = said[0] === '+ actual - expected' ? said.slice(1).filter(line => /^[+-]\s/.test(line)) : said
  return [error, placeOf(rest.slice(trace).filter(line => line.startsWith('at '))), ...differs].filter(Boolean).join(' ').replace(/\s+/g, ' ')
}

export const inCode = text => `\`${String(text).replaceAll('`', "'").replaceAll('\n', ' ')}\``

const escape = text => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
export const shakyAnnotation = text => `::warning title=Shaky::${escape(text)}`

export const touches = (record, changed) =>
  record.files.some(file => changed.some(path => path === file || dirname(path) === dirname(file)))

const JUDGED = new Set(['pull_request', 'merge_group'])

export const prOf = env => {
  if (env.GITHUB_EVENT_NAME === 'pull_request') return env.PR ? Number(env.PR) : null
  if (env.GITHUB_EVENT_NAME === 'merge_group') return Number(String(env.GITHUB_REF ?? '').match(/\/pr-(\d+)-[0-9a-f]+$/)?.[1]) || null
  return null
}

const sameTest = (record, lane) => lane === record.lane || (STORY_LANES.includes(record.lane) && STORY_LANES.includes(lane))

export function sightingOf(record, list, now = new Date()) {
  const since = now.getTime() - WINDOW_DAYS * DAY
  const seen = Object.values(list?.entries ?? {})
    .filter(entry => entry.name === record.name && sameTest(record, entry.lane))
    .flatMap(entry => entry.times.filter(time => time.url && !time.own && Date.parse(time.at) >= since).map(time => ({ lane: entry.lane, ...time })))
  return seen.sort((a, b) => b.at.localeCompare(a.at))[0] ?? null
}

export function judge(records, { event, changed, list = null, listError = null, now = new Date() }) {
  const none = { known: [], listError: null }
  if (!JUDGED.has(event)) return { own: [], unrelated: records, unread: false, ...none }
  if (!changed) return { own: records, unrelated: [], unread: true, ...none }
  const touched = records.filter(record => touches(record, changed))
  const sighted = touched.map(record => ({ record, sighting: list ? sightingOf(record, list, now) : null }))
  return {
    own: sighted.filter(s => !s.sighting).map(s => s.record),
    known: sighted.filter(s => s.sighting),
    unrelated: records.filter(record => !touches(record, changed)),
    unread: false,
    listError: list ? null : listError,
  }
}

export function judgeRun(records, { event, changed, read, now = new Date() }) {
  const first = judge(records, { event, changed, now })
  return first.own.length && !first.unread ? judge(records, { event, changed, now, ...read() }) : first
}

const named = records => records.map(record => `${record.lane} ${record.name}`).join(', ')
const whereOf = sighting => sighting.pr ? `in PR #${sighting.pr}` : 'on main'

export function shakyReport({ own, known = [], unrelated, unread, listError = null }) {
  const notes = [
    ...own.map(record => `Shaky, this PR's own: ${record.lane} ${record.name} failed, then passed when run once more. First failure: ${inCode(record.error)}`),
    ...known.map(({ record, sighting }) => `Known shaky, not this PR: ${record.lane} ${record.name} failed, then passed when run once more. This PR changed it or a file in its folder, but it was already shaky in ${sighting.lane} ${whereOf(sighting)} at ${sighting.at.slice(0, 16).replace('T', ' ')} UTC, in a run that did not touch it: ${sighting.url}. First failure: ${inCode(record.error)}`),
    ...unrelated.map(record => `Shaky, not this PR: ${record.lane} ${record.name} failed, then passed when run once more. First failure: ${inCode(record.error)}`),
    ...(own.length && listError ? [`The shaky list could not be read (${listError}), so a shaky test this PR touched counts as its own, as before.`] : []),
  ]
  if (!own.length) return { error: null, notes }
  const why = unread
    ? 'The PR\'s changed files could not be read, so it counts as this PR\'s own.'
    : listError
      ? 'This PR changed it or a file in its folder, and the shaky list could not be read to find it shaky elsewhere.'
      : `This PR changed it or a file in its folder, and no run that left it alone saw it shaky in the last ${WINDOW_DAYS} days.`
  return { error: `Shaky in this PR: ${named(own)} failed, then passed when run once more. ${why} A rerun cannot clear this: a pass on a retry is not proof. Make it steady in this PR, or, if the cause is elsewhere, land that fix and update this branch.`, notes }
}

const ghCall = (args, { binary = false, deadline = Infinity } = {}) => {
  const left = deadline - Date.now()
  if (left <= 0) throw new Error('the time to read the shaky list ran out')
  return execFileSync('gh', args, { encoding: binary ? 'buffer' : 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 26, ...(Number.isFinite(left) ? { timeout: left } : {}) })
}
const gh = (...args) => ghCall(args)

export function changedFiles(env) {
  const pr = prOf(env)
  if (!pr) return null
  try {
    return gh('api', `repos/${env.GITHUB_REPOSITORY}/pulls/${pr}/files`, '--paginate', '--jq', '.[] | .filename, (.previous_filename // empty)')
      .split('\n').filter(Boolean)
  } catch {
    return null
  }
}

export function runRecord(env, judged, now = new Date()) {
  return {
    run: Number(env.GITHUB_RUN_ID),
    url: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
    event: env.GITHUB_EVENT_NAME,
    pr: prOf(env),
    at: now.toISOString(),
    records: [
      ...judged.own.map(record => ({ lane: record.lane, name: record.name, error: record.error, own: true })),
      ...(judged.known ?? []).map(({ record }) => ({ lane: record.lane, name: record.name, error: record.error, own: false })),
      ...judged.unrelated.map(record => ({ lane: record.lane, name: record.name, error: record.error, own: false })),
    ],
  }
}

export function merge(data, runs, now = new Date()) {
  const since = now.getTime() - WINDOW_DAYS * DAY
  const entries = structuredClone(data.entries ?? {})
  const seen = { ...(data.seen ?? {}) }
  for (const { artifact, at, run } of runs) {
    if (seen[artifact]) continue
    seen[artifact] = at
    for (const record of run.records) {
      if (record.error === NEVER_FAILED) continue
      const key = `${record.lane} ${record.name}`
      entries[key] ??= { lane: record.lane, name: record.name, times: [] }
      entries[key].times.push({ at: run.at, url: run.url, pr: run.pr, own: record.own, error: record.error })
    }
  }
  for (const [key, entry] of Object.entries(entries)) {
    entry.times = entry.times.filter(time => Date.parse(time.at) >= since).sort((a, b) => a.at.localeCompare(b.at))
    if (!entry.times.length) delete entries[key]
  }
  for (const [artifact, at] of Object.entries(seen)) if (Date.parse(at) < since) delete seen[artifact]
  return { entries, seen, ...(data.before && { before: data.before }) }
}

export function forgetOldRuns({ entries, seen, before }, now = new Date()) {
  const mark = Math.max(Math.floor(now.getTime() / DAY - SEEN_DAYS) * DAY, before ? Date.parse(before) : 0)
  return { entries, seen: Object.fromEntries(Object.entries(seen).filter(([, at]) => Date.parse(at) >= mark)), before: new Date(mark).toISOString() }
}

const minuteOf = at => Math.floor(Date.parse(at) / MINUTE)
const atOf = minute => new Date(minute * MINUTE).toISOString()
const mapped = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value, key)]))

function packed({ entries, seen, before }) {
  const newest = Object.values(entries).flatMap(({ times }) => times.at(-1)).sort((a, b) => b.at.localeCompare(a.at))[0]
  const pack = ({ at, url, pr, own }) => [minuteOf(at), Number(url.split('/').at(-1)), pr, own ? 1 : 0]
  return {
    runs: newest?.url.replace(/\d+$/, '') ?? null,
    entries: mapped(entries, ({ times }) => {
      const last = times.at(-1)
      const elsewhere = times.findLast(time => time.url && !time.own)
      const whole = [...new Set([elsewhere, last])].filter(Boolean)
      return { earlier: times.filter(time => !whole.includes(time)).map(time => minuteOf(time.at)), whole: whole.map(pack), error: String(last.error).slice(0, ERROR_CHARS) }
    }),
    seen: mapped(seen, minuteOf),
    ...(before && { before }),
  }
}

function unpacked({ runs, entries, seen, before }) {
  return {
    entries: mapped(Object.fromEntries(Object.entries(entries).filter(([, { error }]) => error !== NEVER_FAILED)), ({ earlier, whole, error }, key) => ({
      lane: key.slice(0, key.indexOf(' ')),
      name: key.slice(key.indexOf(' ') + 1),
      times: [...earlier.map(minute => ({ at: atOf(minute) })), ...whole.map(([minute, run, pr, own]) => ({ at: atOf(minute), url: `${runs}${run}`, pr, own: !!own, error }))].sort((a, b) => a.at.localeCompare(b.at)),
    })),
    seen: mapped(seen, atOf),
    ...(before && { before }),
  }
}

const cell = text => inCode(text).replaceAll('|', '\\|')

export function render(data, shown = Infinity) {
  const rows = Object.values(data.entries)
    .map(entry => ({ ...entry, last: entry.times.at(-1) }))
    .sort((a, b) => b.times.length - a.times.length || b.last.at.localeCompare(a.last.at))
  const table = rows.length
    ? [
        '| Name | Lane | Times | Last seen | Last run | Last first failure |',
        '| --- | --- | --- | --- | --- | --- |',
        ...rows.slice(0, shown).map(row => `| ${cell(row.name)} | ${row.lane} | ${row.times.length} | ${row.last.at.slice(0, 16).replace('T', ' ')} UTC | [run](${row.last.url})${row.last.pr ? ` (PR #${row.last.pr}${row.last.own ? ', its own' : ''})` : ''} | ${cell(String(row.last.error).slice(0, ERROR_CHARS))} |`),
        ...(rows.length > shown ? ['', `${rows.length - shown} more, with fewer times, are only in the data below. \`node ci/shaky.mjs list\` prints them all.`] : []),
      ].join('\n')
    : 'Nothing has been shaky in the last 30 days.'
  return [
    `Stories and tests that failed in CI, then passed when CI ran them once more, over the last ${WINDOW_DAYS} days. Most times first.`,
    '',
    table,
    '',
    'A shaky entry that a pull request changed, or whose folder it changed, turns that pull request red, unless a run that did not touch it saw it shaky in the last 30 days (a story in any of stories, a11y and parity). Any other shaky entry passes with a mark. Make the top rows steady. `.github/workflows/shaky.yml` rewrites this issue after every ci run; read it with `node ci/shaky.mjs list`. When the text reaches GitHub\'s limit, the tests not seen for the longest leave it first.',
    '',
    '<details><summary>Data</summary>',
    '',
    '```json',
    JSON.stringify(packed(data)),
    '```',
    '',
    '</details>',
    '',
  ].join('\n')
}

const fits = body => Buffer.byteLength(body) <= BODY_LIMIT

function firstThatFits(from, to, bodyOf) {
  let [low, high] = [from, to]
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (fits(bodyOf(middle))) high = middle
    else low = middle + 1
  }
  return bodyOf(low)
}

export function renderWithinLimit(data) {
  const lastAt = key => data.entries[key].times.at(-1).at
  const oldestFirst = Object.keys(data.entries).sort((a, b) => lastAt(a).localeCompare(lastAt(b)))
  const count = oldestFirst.length
  const without = (dropped, hidden) => {
    const gone = new Set(oldestFirst.slice(0, dropped))
    return render({ ...data, entries: Object.fromEntries(Object.entries(data.entries).filter(([key]) => !gone.has(key))) }, count - dropped - hidden)
  }
  const mostHidden = Math.max(0, count - FEWEST_ROWS)
  if (fits(without(0, mostHidden))) return firstThatFits(0, mostHidden, hidden => without(0, hidden))
  const body = firstThatFits(0, count, dropped => without(dropped, Math.max(0, count - dropped - FEWEST_ROWS)))
  if (!fits(body)) throw new Error('the shaky list does not fit into an issue even without a test')
  return body
}

export function dataOf(body) {
  const block = String(body ?? '').match(/```json\n([\s\S]*?)\n```/)
  if (!block) return { entries: {}, seen: {} }
  try {
    const data = JSON.parse(block[1])
    return 'runs' in data ? unpacked(data) : data
  } catch {
    return { entries: {}, seen: {} }
  }
}

function listIssue(repo, { call = ghCall, deadline = Infinity } = {}) {
  const pages = call(['api', `repos/${repo}/issues?state=all&creator=${encodeURIComponent(LIST_AUTHOR)}&per_page=100`, '--paginate', '--jq', `.[] | select(.pull_request == null and .title == ${JSON.stringify(ISSUE_TITLE)}) | {number, state, body}`], { deadline })
  return pages.split('\n').filter(Boolean).map(line => JSON.parse(line)).sort((a, b) => (b.state === 'open') - (a.state === 'open') || a.number - b.number)[0] ?? null
}

function newRuns(repo, { seen = {}, before }, now, { call = ghCall, deadline = Infinity, limit = Infinity, log = console.log } = {}) {
  const since = Math.max(now.getTime() - WINDOW_DAYS * DAY, before ? Date.parse(before) : 0)
  const pages = Number.isFinite(limit) ? [] : ['--paginate']
  const listed = call(['api', `repos/${repo}/actions/artifacts?name=${ARTIFACT}&per_page=100`, ...pages, '--jq', '.artifacts[] | {id, expired, created_at}'], { deadline })
    .split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(artifact => !artifact.expired && !seen[artifact.id] && Date.parse(artifact.created_at) >= since)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit)
  const dir = mkdtempSync(join(tmpdir(), 'shaky-'))
  try {
    return listed.flatMap(artifact => {
      const zip = join(dir, `${artifact.id}.zip`)
      try {
        writeFileSync(zip, call(['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { binary: true, deadline }))
        const run = JSON.parse(execFileSync('unzip', ['-p', zip, RUN_FILE], { encoding: 'utf8' }))
        return [{ artifact: artifact.id, at: artifact.created_at, run }]
      } catch (error) {
        log(`Skipped artifact ${artifact.id}: ${String(error.message).split('\n')[0]}`)
        return []
      }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function readList(env, { call = ghCall, now = new Date(), budget = READ_BUDGET_MS, log = () => {} } = {}) {
  const deadline = Date.now() + budget
  try {
    const repo = env.GITHUB_REPOSITORY
    if (!repo) throw new Error('GITHUB_REPOSITORY is not set')
    const data = dataOf(listIssue(repo, { call, deadline })?.body)
    const runs = newRuns(repo, data, now, { call, deadline, limit: MAX_FRESH, log })
    return { list: merge(data, runs, now) }
  } catch (error) {
    return { listError: String(error.message).split('\n')[0].slice(0, 200) }
  }
}

export function updateIssue(repo, { dryRun, call = ghCall, now = new Date(), log = console.log }) {
  const issue = listIssue(repo, { call })
  const before = dataOf(issue?.body)
  const runs = newRuns(repo, before, now, { call, log })
  const merged = forgetOldRuns(merge(before, runs, now), now)
  const body = renderWithinLimit(merged)
  log(`${runs.length} new ci run${runs.length === 1 ? '' : 's'} with a shaky entry.`)
  const dropped = Object.keys(merged.entries).length - Object.keys(dataOf(body).entries).length
  if (dropped) log(`${dropped} test${dropped === 1 ? '' : 's'} not seen for the longest left the list, to keep it under GitHub's limit.`)
  if (dryRun) return log(body)
  if (issue?.state === 'open' && issue.body === body) return log(`Issue #${issue.number} is up to date.`)
  const file = join(mkdtempSync(join(tmpdir(), 'shaky-body-')), 'body.md')
  writeFileSync(file, body)
  if (issue) {
    call(['api', '-X', 'PATCH', `repos/${repo}/issues/${issue.number}`, '-f', 'state=open', '-F', `body=@${file}`])
    log(`${issue.state === 'open' ? 'Updated' : 'Reopened and updated'} issue #${issue.number}.`)
  } else {
    log(call(['issue', 'create', '--repo', repo, '--title', ISSUE_TITLE, '--body-file', file]).trim())
  }
}

function list(repo) {
  const issue = listIssue(repo)
  if (!issue) return console.log(`No issue named "${ISSUE_TITLE}" yet, so nothing has been shaky since the list began.`)
  console.log(`Issue #${issue.number}${issue.state === 'open' ? '' : ' (closed; the next ci run opens it again)'}: https://github.com/${repo}/issues/${issue.number}`)
  console.log(render(dataOf(issue.body)).split('\n<details>')[0].trimEnd())
}

const COMMANDS = {
  list: 'Prints the shaky list: every story and test that failed, then passed when CI ran it once more, in the last 30 days',
  issue: 'Rewrites the shaky list issue from the ci runs\' shaky artifacts; .github/workflows/shaky.yml runs it. --dry-run prints it instead',
}

if (import.meta.main) {
  const { values, positionals: [command] } = parseArgs({ options: { 'dry-run': { type: 'boolean' } }, allowPositionals: true })
  if (!COMMANDS[command]) {
    console.log(Object.entries(COMMANDS).map(([name, what]) => `node ci/shaky.mjs ${name}  ${what}`).join('\n'))
    process.exit(command ? 2 : 0)
  }
  const repo = process.env.GH_REPO ?? process.env.GITHUB_REPOSITORY ?? gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner').trim()
  if (command === 'list') list(repo)
  else updateIssue(repo, { dryRun: values['dry-run'] })
}
