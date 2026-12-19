import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

export const SHAKY_DIR = 'ci-shaky'
export const RUN_FILE = 'shaky-run.json'
export const ARTIFACT = 'shaky'
export const ISSUE_TITLE = 'Shaky tests and stories'
export const WINDOW_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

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
  return Object.entries(last)
    .filter(([, test]) => test.passed_on_attempt >= 1 && !test.children?.length)
    .map(([key, test]) => ({ name: test.name, file: key.replace(/:\d+:\d+$/, '') }))
}

export function firstFailureOf(output, name) {
  const lines = String(output).split('\n').map(line => line.trim())
  const at = lines.findLastIndex(line => line.startsWith(`✖ ${name} (`))
  return (at === -1 ? null : lines.slice(at + 1).find(Boolean)) ?? 'the first run\'s log names it'
}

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

export function judge(records, { event, changed }) {
  if (!JUDGED.has(event)) return { own: [], unrelated: records, unread: false }
  if (!changed) return { own: records, unrelated: [], unread: true }
  return {
    own: records.filter(record => touches(record, changed)),
    unrelated: records.filter(record => !touches(record, changed)),
    unread: false,
  }
}

const named = records => records.map(record => `${record.lane} ${record.name}`).join(', ')

export function shakyReport({ own, unrelated, unread }) {
  const notes = [
    ...own.map(record => `Shaky, this PR's own: ${record.lane} ${record.name} failed, then passed when run once more. First failure: ${record.error}`),
    ...unrelated.map(record => `Shaky, not this PR: ${record.lane} ${record.name} failed, then passed when run once more. First failure: ${record.error}`),
  ]
  if (!own.length) return { error: null, notes }
  const why = unread
    ? 'The PR\'s changed files could not be read, so it counts as this PR\'s own.'
    : 'This PR changed it or a file in its folder.'
  return { error: `Shaky in this PR: ${named(own)} failed, then passed when run once more. ${why} Make it steady before it lands: a pass on a retry is not proof.`, notes }
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 26 })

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
  return { entries, seen }
}

const cell = text => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')

export function render(data) {
  const rows = Object.values(data.entries)
    .map(entry => ({ ...entry, last: entry.times.at(-1) }))
    .sort((a, b) => b.times.length - a.times.length || b.last.at.localeCompare(a.last.at))
  const table = rows.length
    ? [
        '| Name | Lane | Times | Last seen | Last run | Last first failure |',
        '| --- | --- | --- | --- | --- | --- |',
        ...rows.map(row => `| \`${cell(row.name)}\` | ${row.lane} | ${row.times.length} | ${row.last.at.slice(0, 16).replace('T', ' ')} UTC | [run](${row.last.url})${row.last.pr ? ` (PR #${row.last.pr}${row.last.own ? ', its own' : ''})` : ''} | ${cell(row.last.error).slice(0, 160)} |`),
      ].join('\n')
    : 'Nothing has been shaky in the last 30 days.'
  return [
    `Stories and tests that failed in CI, then passed when CI ran them once more, over the last ${WINDOW_DAYS} days. Most times first.`,
    '',
    table,
    '',
    'A shaky entry that a pull request changed, or whose folder it changed, turns that pull request red. Any other shaky entry passes with a mark. Make the top rows steady. `.github/workflows/shaky.yml` rewrites this issue after every ci run; read it with `node ci/shaky.mjs list`.',
    '',
    '<details><summary>Data</summary>',
    '',
    '```json',
    JSON.stringify(data),
    '```',
    '',
    '</details>',
    '',
  ].join('\n')
}

export function dataOf(body) {
  const block = String(body ?? '').match(/```json\n([\s\S]*?)\n```/)
  if (!block) return { entries: {}, seen: {} }
  try {
    return JSON.parse(block[1])
  } catch {
    return { entries: {}, seen: {} }
  }
}

function openIssue(repo) {
  const pages = gh('api', `repos/${repo}/issues?state=open&per_page=100`, '--paginate', '--jq', `.[] | select(.pull_request == null and .title == ${JSON.stringify(ISSUE_TITLE)}) | {number, body}`)
  return pages.split('\n').filter(Boolean).map(line => JSON.parse(line)).sort((a, b) => a.number - b.number)[0] ?? null
}

function newRuns(repo, seen, now) {
  const since = now.getTime() - WINDOW_DAYS * DAY
  const listed = gh('api', `repos/${repo}/actions/artifacts?name=${ARTIFACT}&per_page=100`, '--paginate', '--jq', '.artifacts[] | {id, expired, created_at}')
    .split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(artifact => !artifact.expired && !seen[artifact.id] && Date.parse(artifact.created_at) >= since)
  const dir = mkdtempSync(join(tmpdir(), 'shaky-'))
  try {
    return listed.flatMap(artifact => {
      const zip = join(dir, `${artifact.id}.zip`)
      try {
        writeFileSync(zip, execFileSync('gh', ['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { maxBuffer: 2 ** 26 }))
        const run = JSON.parse(execFileSync('unzip', ['-p', zip, RUN_FILE], { encoding: 'utf8' }))
        return [{ artifact: artifact.id, at: artifact.created_at, run }]
      } catch (error) {
        console.log(`Skipped artifact ${artifact.id}: ${String(error.message).split('\n')[0]}`)
        return []
      }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function updateIssue(repo, { dryRun }) {
  const now = new Date()
  const issue = openIssue(repo)
  const before = dataOf(issue?.body)
  const runs = newRuns(repo, before.seen ?? {}, now)
  const body = render(merge(before, runs, now))
  console.log(`${runs.length} new ci run${runs.length === 1 ? '' : 's'} with a shaky entry.`)
  if (dryRun) {
    console.log(body)
    return
  }
  if (issue && issue.body === body) return console.log(`Issue #${issue.number} is up to date.`)
  const file = join(mkdtempSync(join(tmpdir(), 'shaky-body-')), 'body.md')
  writeFileSync(file, body)
  if (issue) {
    gh('api', '-X', 'PATCH', `repos/${repo}/issues/${issue.number}`, '-F', `body=@${file}`)
    console.log(`Updated issue #${issue.number}.`)
  } else {
    console.log(gh('issue', 'create', '--repo', repo, '--title', ISSUE_TITLE, '--body-file', file).trim())
  }
}

function list(repo) {
  const issue = openIssue(repo)
  if (!issue) return console.log(`No open issue named "${ISSUE_TITLE}" yet, so nothing has been shaky since the list began.`)
  console.log(`Issue #${issue.number}: https://github.com/${repo}/issues/${issue.number}`)
  console.log(issue.body.split('\n<details>')[0].trimEnd())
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
