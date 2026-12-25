import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { appsIn } from '../ops/release/address.mjs'
import { readList } from '../products.mjs'
import { failuresOf } from './land.mjs'
import { conditionalReader, knobOf, limitGuard, pacer, splitResponse } from './poll.mjs'

export const summary = 'Follow old links and walk the live app signed in as the CI check account on a GitHub runner, and print pass or fail with the failing lines and pictures'

export const WORKFLOW = 'live.yml'
const FIND_MS = 15000
const FIND_TRIES = 20
const SETTLE_TRIES = 10

export const ADDRESSES = ['auto', 'site', ...appsIn(readList(join(import.meta.dirname, '../..'))).map(app => app.key)]

export const USAGE = `Usage:
  node ci/dev.mjs live [--address ${ADDRESSES.join('|')}] [--stack [--ref <branch>]] [--no-wait] [--json]

Starts .github/workflows/${WORKFLOW} on main, which runs node ci/verify.mjs live check on a GitHub runner: it follows
old links from https://legan.app, then walks the live app with the steps in ci/verify/live/check.steps, signed in as the account whose workspace is
"Legan CI check" at /legancicheck, from the LEGAN_LIVE_SESSION secret of the live-check environment. It reads pages,
and creates and deletes one plain issue in that workspace. It pairs no computer and starts no agent.
It waits, prints the failing lines, downloads summary.json and the checked evidence with its pictures into
.legan/live/<run id>/, and prints the verdict. Run it after each deploy. No browser starts on this machine.

  --address     where to walk: auto (the default) is the address people use now, the site before the move and
                the main app after it, and it opens every other app too; site is legan.app, and an app's name walks that app alone
  --stack       walk a fresh local stack on the runner the same way, with a new account and no secret
  --ref         with --stack, the branch whose code runs (main when not given)
  --no-wait     print the run URL and return
  --json        print one JSON object

Exit codes: 0 passed, 1 failed, 2 skipped (no secret yet), refused or a usage problem, 3 GitHub could not be reached.`

class Stop extends Error {
  constructor(code, line) {
    super(line)
    this.code = code
  }
}

class LimitStop extends Stop {}

const firstLine = text => String(text).trim().split('\n').find(Boolean) ?? ''
const OFFLINE = /could not resolve|connection (refused|reset|timed out)|timed? ?out|tls|eof|network is unreachable|HTTP 5\d\d|no such host/i

function tools(io) {
  const where = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: io.cwd, encoding: 'utf8' })
  if (where.status !== 0) throw new Stop(2, 'Run this inside a Legan checkout.')
  const root = where.stdout.trim()
  const call = args => {
    const r = spawnSync('gh', args, { cwd: root, env: io.env, encoding: 'utf8', maxBuffer: 2 ** 28 })
    if (r.error?.code === 'ENOENT') throw new Stop(2, 'gh is not installed or not on PATH.')
    const out = { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
    if (!out.ok && /gh auth login|not logged in/i.test(out.stderr)) throw new Stop(2, 'gh is not signed in. Run gh auth login.')
    if (!out.ok && args[0] === 'api' && OFFLINE.test(out.stderr)) throw new Stop(3, `GitHub could not be reached: ${firstLine(out.stderr)}`)
    return out
  }
  const guard = limitGuard({ say: line => io.err(line), stop: line => { throw new LimitStop(3, line) }, ...io.limits })
  const gh = (...args) => guard.again(() => call(args))
  gh.once = (...args) => guard.once(() => call(args))
  return { root, gh, read: conditionalReader((...args) => gh('api', ...args)), pause: io.pace?.pause ?? sleep }
}

const usableId = id => (Number.isSafeInteger(id) && id > 0) || (typeof id === 'string' && /^[1-9]\d*$/.test(id))
const titleOf = run => [run.display_title, run.name].find(title => typeof title === 'string') ?? ''

export function findRun(runs, request) {
  return (runs ?? []).find(run => run && typeof run === 'object' && usableId(run.id) && titleOf(run).split(/\s+/).includes(request)) ?? null
}

const VERDICT_CODES = { passed: 0, failed: 1, skipped: 2, refused: 2 }

export function verdictOf(run, record) {
  if (run.status !== 'completed') return { done: false, code: 0, line: `Running: live ${record.target} is ${run.status.replace('_', ' ')}.` }
  if (record.summary?.verdict) {
    const { verdict, line } = record.summary
    return { done: true, code: VERDICT_CODES[verdict] ?? 1, line: `${verdict[0].toUpperCase()}${verdict.slice(1)}: live ${record.target}. ${line}` }
  }
  if (run.conclusion === 'skipped') return { done: true, code: 2, line: `Skipped: live ${record.target} did not run. The site job runs only from main in Rickvu309/legan.` }
  if (run.conclusion === 'success') return { done: true, code: 1, line: `Undecided: live ${record.target} ended green but kept no summary.json.` }
  return { done: true, code: 1, line: `Red: live ${record.target} ended ${String(run.conclusion).replace('_', ' ')} before it wrote a verdict.` }
}

async function dispatch(t, { ref, target, request, address }, poll) {
  const r = await t.gh.once('api', '-X', 'POST', `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/dispatches`, '-f', `ref=${ref}`, '-f', `inputs[target]=${target}`, '-f', `inputs[request]=${request}`, ...(address ? ['-f', `inputs[address]=${address}`] : []), '-i').catch(error => {
    if (error instanceof LimitStop) throw unsure(request, firstLine(error.message))
    throw error
  })
  if (r.limited) return settle(t, { request, ref, tries: SETTLE_TRIES, cause: LIMITED_START }, poll)
  return started(r, ref) ?? settle(t, { request, ref, tries: FIND_TRIES, cause: `GitHub took the start of ${WORKFLOW} but gave back no run id` }, poll)
}

const LIMITED_START = `GitHub's API limit answered the start of ${WORKFLOW}`
const unsure = (request, why, cause = LIMITED_START) => new Stop(3, `${cause}, so whether run ${request} started is unknown, and it is not started again: ${why.replace(/\.$/, '')}. Look for a run named ${request} in the Actions tab, and run the command again only if there is none.`)

async function settle({ read, pause }, { ref, request, tries, cause }, poll) {
  let last = ''
  for (let i = 0; i < tries; i++) {
    if (i) await pause(poll)
    const r = await read(`repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=30`).catch(error => {
      if (error instanceof Stop) throw unsure(request, firstLine(error.message), cause)
      throw error
    })
    const runs = runsIn(r)
    const found = findRun(runs, request)
    if (found) return { id: found.id, url: found.html_url }
    last = !r.ok ? `the list of runs answered ${firstLine(r.stderr)}` : runs ? '' : 'the list of runs was not readable'
  }
  throw unsure(request, `no run named ${request} showed up in ${tries} looks${last ? `; the last look: ${last}` : ''}`, cause)
}

function runsIn(r) {
  try {
    const runs = r.ok ? JSON.parse(r.stdout)?.workflow_runs : null
    return Array.isArray(runs) ? runs : null
  } catch {
    return null
  }
}

function started(r, ref) {
  if (!r.ok) {
    if (/HTTP 404|Not Found/i.test(r.stderr)) throw new Stop(2, `GitHub has no workflow ${WORKFLOW} on ${ref}. A new workflow file starts only once it is on main.`)
    throw new Stop(/HTTP 4\d\d/.test(r.stderr) ? 1 : 3, `Could not start ${WORKFLOW}: ${firstLine(r.stderr)}`)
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
  if (!r.ok) throw new Stop(3, `Could not read run ${id}: ${firstLine(r.stderr)}`)
  return JSON.parse(r.stdout)
}

async function download({ gh, root }, id) {
  const dir = join(root, '.legan', 'live', String(id))
  rmSync(dir, { recursive: true, force: true })
  const r = await gh('run', 'download', String(id), '--dir', dir)
  if (!r.ok) return { dir: null, summary: null }
  const names = existsSync(dir) ? readdirSync(dir) : []
  const file = names.map(name => join(dir, name, 'summary.json')).find(existsSync)
  let summary = null
  try {
    summary = file ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {}
  return { dir: relative(root, dir), summary }
}

async function jobFailures(t, id) {
  const r = await t.read(`repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=20`)
  if (!r.ok) return []
  const red = JSON.parse(r.stdout).jobs.filter(job => ['failure', 'timed_out', 'cancelled'].includes(job.conclusion))
  return failuresOf(t.gh, red.map(job => ({ name: job.name, state: 'fail', url: job.html_url })))
}

async function follow(t, io, values, record) {
  const wait = pacer({ knob: io.env.LEGAN_LIVE_POLL_MS })
  let last = ''
  for (;;) {
    const run = await readRun(t, record.id)
    if (run.status !== 'completed') {
      const now = `wait    ${run.status.replace('_', ' ')}`
      if (now !== last && !values.json) io.out(now)
      last = now
      await wait()
      continue
    }
    const files = await download(t, record.id)
    const verdict = verdictOf(run, { ...record, summary: files.summary })
    const failures = files.summary ? [] : await jobFailures(t, record.id)
    return { ...record, url: run.html_url ?? record.url, conclusion: run.conclusion, code: verdict.code, verdict: verdict.line, sent: files.summary?.sent ?? null, failing: files.summary?.failing ?? [], failures, files: files.dir }
  }
}

function report(io, values, result) {
  if (values.json) {
    io.out(JSON.stringify(result))
    return
  }
  io.out(`run     ${result.url}`)
  for (const line of result.failing) io.out(`    ${line}`)
  for (const failure of result.failures) {
    io.out(`--- ${failure.name}`)
    for (const line of failure.lines) io.out(`    ${line}`)
  }
  if (result.files) io.out(`files   ${result.files}/ (summary.json, and the evidence with its pictures)`)
  if (result.sent) io.out(`sent    ${result.sent}`)
  io.out(result.verdict)
}

export function targetOf(values) {
  if (values.ref !== undefined && !values.stack) throw new Stop(2, `--ref goes with --stack: the site check runs only from main.\n${USAGE}`)
  if (values.address !== undefined && (values.stack || !ADDRESSES.includes(values.address))) throw new Stop(2, `--address is ${ADDRESSES.join(', ')}, and does not go with --stack.`)
  if (values.ref !== undefined && !/^[A-Za-z0-9._/-]{1,200}$/.test(values.ref)) throw new Stop(2, '--ref names a branch.')
  return { target: values.stack ? 'stack' : 'site', ref: values.ref ?? 'main' }
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: false, options: { address: { type: 'string' }, stack: { type: 'boolean' }, ref: { type: 'string' }, 'no-wait': { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n${USAGE}`)
    return 2
  }
  const { values } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  try {
    const { target, ref } = targetOf(values)
    const t = tools(io)
    const request = `l-${randomBytes(4).toString('hex')}`
    const poll = Math.min(knobOf(io.env.LEGAN_LIVE_POLL_MS) ?? FIND_MS, FIND_MS)
    if (!values.json) io.out(`live    ${target} from ${ref}`)
    const found = await dispatch(t, { ref, target, request, address: values.address }, poll)
    const url = found.url ?? (await readRun(t, found.id)).html_url
    const record = { id: found.id, url, target, ref, request }
    if (values['no-wait']) {
      io.out(values.json ? JSON.stringify({ ...record, code: 0 }) : `Started ${url}`)
      return 0
    }
    if (!values.json) io.out(`run     ${url}`)
    const result = await follow(t, io, values, record)
    report(io, values, result)
    return result.code
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    if (values.json) io.out(JSON.stringify({ error: error.message, code: error.code }))
    else io.err(error.message)
    return error.code
  }
}
