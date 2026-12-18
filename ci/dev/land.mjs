import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { checkedRun } from '../checked.mjs'
import { failingLines } from '../failing-lines.mjs'
import { checkTitle } from '../title.mjs'

export const summary = 'Check, push and open the PR with auto-merge; --status [--wait] follows its checks'

const USAGE = 'Usage: node ci/dev.mjs land [--title "type(scope): subject"] [--body-file <file>] [--checked <run>] | land --status [--wait] [--pr <n>] [--json]'
const POLL_MS = 20000

class Stop extends Error {
  constructor(code, line) {
    super(line)
    this.code = code
  }
}

const exec = (io, cwd, cmd, args) => {
  const r = spawnSync(cmd, args, { cwd, env: io.env, encoding: 'utf8', maxBuffer: 2 ** 28 })
  if (r.error?.code === 'ENOENT') throw new Stop(2, `${cmd} is not installed or not on PATH.`)
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}
const firstLine = text => text.trim().split('\n').find(Boolean) ?? ''

function tools(io) {
  const where = exec(io, io.cwd, 'git', ['rev-parse', '--show-toplevel'])
  if (!where.ok) throw new Stop(2, 'Run this inside a Legan checkout.')
  const root = where.stdout.trim()
  const git = (...args) => exec(io, root, 'git', args)
  const gh = (...args) => {
    const r = exec(io, root, 'gh', args)
    if (!r.ok && /gh auth login|not logged in/i.test(r.stderr)) throw new Stop(2, 'gh is not signed in. Run gh auth login.')
    return r
  }
  return { root, git, gh }
}


const branchOf = git => {
  const branch = git('symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim()
  if (!branch) throw new Stop(1, 'HEAD is detached. Check out your branch first.')
  if (branch === 'main') throw new Stop(1, 'You are on main. Land from a branch: git switch -c <branch>.')
  return branch
}

const openPull = (gh, branch) => {
  const r = gh('pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url,title', '--limit', '1')
  if (!r.ok) throw new Stop(2, `Could not list pull requests: ${firstLine(r.stderr)}`)
  return JSON.parse(r.stdout || '[]')[0] ?? null
}

const runChanged = (io, root) => new Promise(done => {
  const child = spawn(process.execPath, ['ci/run.mjs', 'changed'], { cwd: root, env: io.env, stdio: ['ignore', 'pipe', 'pipe'] })
  let rest = ''
  const forward = chunk => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) io.out(`    ${line}`)
  }
  child.stdout.setEncoding('utf8').on('data', forward)
  child.stderr.setEncoding('utf8').on('data', forward)
  child.on('close', (code, signal) => {
    if (rest) io.out(`    ${rest}`)
    done(signal ? `was stopped by ${signal}` : code === 0 ? null : 'failed')
  })
})

const createPull = (gh, { branch, title, bodyFile }) => {
  const made = gh('pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body-file', bodyFile)
  if (made.ok) {
    const url = firstLine(made.stdout)
    return { url, number: Number(url.match(/\/pull\/(\d+)/)?.[1]), via: 'gh pr create' }
  }
  if (!/graphql/i.test(made.stderr)) throw new Stop(1, `gh pr create failed: ${firstLine(made.stderr)}`)
  const rest = gh('api', 'repos/{owner}/{repo}/pulls', '-f', `title=${title}`, '-f', `head=${branch}`, '-f', 'base=main', '-F', `body=@${bodyFile}`, '--jq', '{number: .number, url: .html_url}')
  if (!rest.ok) throw new Stop(1, `gh pr create failed with a GraphQL error, and the REST call failed too: ${firstLine(rest.stderr)}`)
  return { ...JSON.parse(rest.stdout), via: 'the REST API, after gh pr create failed with a GraphQL error' }
}

async function land(values, io) {
  const { root, git, gh } = tools(io)
  const branch = branchOf(git)
  const dirty = git('status', '--porcelain').stdout.split('\n').filter(Boolean)
  if (dirty.length) throw new Stop(1, `Commit or remove ${dirty.length} uncommitted path${dirty.length === 1 ? '' : 's'} first: ${dirty.slice(0, 5).map(l => l.slice(3)).join(', ')}${dirty.length > 5 ? ', …' : ''}`)
  io.out(`branch  ${branch}`)
  const pull = openPull(gh, branch)
  let title = values.title
  if (pull) io.out(`pr      #${pull.number} is already open: ${pull.url}`)
  else {
    title ??= firstLine(git('log', '--reverse', '--format=%s', 'origin/main..HEAD').stdout)
    if (!title) throw new Stop(0, `Nothing to land: ${branch} has no commit that origin/main lacks.`)
    if (!values['body-file']) throw new Stop(1, 'Write the PR body from .github/pull_request_template.md to a file, then pass --body-file <file>.')
  }
  if (title) {
    const problems = checkTitle(title)
    if (problems.length) throw new Stop(1, `Title: ${problems.join(' ')} Pass --title "type(scope): subject".`)
    io.out(`title   ${title}`)
  }
  const bodyFile = values['body-file'] ? resolve(io.cwd, values['body-file']) : null
  if (bodyFile) {
    if (!existsSync(bodyFile) || !readFileSync(bodyFile, 'utf8').trim()) throw new Stop(1, `The body file ${values['body-file']} is missing or empty.`)
    const body = exec(io, root, process.execPath, ['ci/pr-body.mjs', bodyFile])
    if (!body.ok) {
      for (const line of `${body.stdout}${body.stderr}`.trim().split('\n')) io.out(`    ${line}`)
      throw new Stop(1, `Fix the body in ${values['body-file']}, then run land again. Nothing was pushed.`)
    }
    io.out('body    passes node ci/pr-body.mjs')
  }
  if (values.checked) {
    const checked = checkedRun(root, values.checked)
    if (!checked.ok) throw new Stop(1, `Not checked: ${checked.why}. Run node ci/dev.mjs land without --checked.`)
    io.out(`check   run ${values.checked} already passed on these files`)
  } else {
    io.out('check   node ci/run.mjs changed')
    const problem = await runChanged(io, root)
    if (problem) throw new Stop(1, `node ci/run.mjs changed ${problem}, so nothing was pushed. Fix it and run land again.`)
  }
  const pushed = git('push', '-u', 'origin', `HEAD:refs/heads/${branch}`)
  if (!pushed.ok) {
    const behind = /rejected|non-fast-forward|fetch first/.test(pushed.stderr)
    throw new Stop(1, behind
      ? `Push refused: origin/${branch} has commits this branch lacks. land never force-pushes. Rebase, then push with git push --force-with-lease yourself.`
      : `Push failed: ${firstLine(pushed.stderr)}`)
  }
  io.out(`push    ${/Everything up-to-date/.test(pushed.stderr) ? 'origin already had this commit' : `pushed ${git('rev-parse', '--short', 'HEAD').stdout.trim()}`}`)
  const target = pull ?? createPull(gh, { branch, title, bodyFile })
  if (!pull) io.out(`pr      opened #${target.number} through ${target.via}`)
  else if (title || bodyFile) {
    const fields = [...(title ? ['-f', `title=${title}`] : []), ...(bodyFile ? ['-F', `body=@${bodyFile}`] : [])]
    const edit = gh('api', '-X', 'PATCH', `repos/{owner}/{repo}/pulls/${pull.number}`, ...fields, '--silent')
    if (!edit.ok) throw new Stop(1, `Pushed, but the ${[title && 'title', bodyFile && 'body'].filter(Boolean).join(' and ')} did not update: ${firstLine(edit.stderr)}`)
    io.out(`pr      updated the ${[title && 'title', bodyFile && 'body'].filter(Boolean).join(' and ')} of #${pull.number}`)
  }
  const merge = gh('pr', 'merge', String(target.number), '--auto', '--squash')
  if (!merge.ok) throw new Stop(1, `Pushed, but auto-merge is not on: ${firstLine(merge.stderr)}. ${target.url}`)
  io.out('merge   auto-merge (squash) is on')
  return { code: 0, line: `${pull ? 'Updated' : 'Opened'} ${target.url}. GitHub merges it when ci is green. Follow it: node ci/dev.mjs land --status --wait` }
}

const FIELDS = 'number,url,title,state,mergeStateStatus,autoMergeRequest,statusCheckRollup'

const checkState = c => {
  if (c.__typename === 'StatusContext') return { name: c.context, state: { SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail' }[c.state] ?? 'wait', url: c.targetUrl }
  if (c.status !== 'COMPLETED') return { name: c.name, state: 'wait', url: c.detailsUrl, started: c.startedAt }
  const state = ['SUCCESS', 'NEUTRAL'].includes(c.conclusion) ? 'pass' : ['SKIPPED'].includes(c.conclusion) ? 'skip' : 'fail'
  return { name: c.name, state, url: c.detailsUrl, started: c.startedAt }
}

export function checksOf(rollup) {
  const latest = new Map()
  for (const check of (rollup ?? []).map(checkState)) {
    const known = latest.get(check.name)
    if (!known || (check.started ?? '') >= (known.started ?? '')) latest.set(check.name, check)
  }
  return [...latest.values()]
}

function failuresOf(gh, checks) {
  const red = checks.filter(c => c.state === 'fail')
  const own = red.some(c => c.name !== 'ci') ? red.filter(c => c.name !== 'ci') : red
  return own.map(check => {
    const job = check.url?.match(/\/job\/(\d+)/)?.[1]
    if (!job) return { name: check.name, lines: [`No job log to read. Open ${check.url ?? 'the PR checks page'}.`] }
    const route = `repos/{owner}/{repo}/actions/jobs/${job}/logs`
    const log = gh('api', route)
    if (!log.ok) return { name: check.name, lines: [`Could not read the log (${firstLine(log.stderr)}). Try: gh api ${route}`] }
    const found = failingLines(log.stdout)
    const lines = found.length ? found.flatMap(f => [f.title, ...f.lines.map(l => `  ${l}`)]) : ['The log names no failing line.']
    return { name: check.name, lines: [...lines, `Whole log: gh api ${route}`] }
  })
}

function verdictOf(pull, checks) {
  const count = state => checks.filter(c => c.state === state).length
  if (pull.state === 'MERGED') return { code: 0, done: true, line: `Merged #${pull.number}.` }
  if (pull.state === 'CLOSED') return { code: 1, done: true, line: `#${pull.number} was closed without merging.` }
  if (count('fail')) return { code: 1, done: true, line: `Red: ${checks.filter(c => c.state === 'fail').map(c => c.name).join(', ')}. Fix it, commit, and run node ci/dev.mjs land again.` }
  if (pull.mergeStateStatus === 'DIRTY') return { code: 1, done: true, line: 'It conflicts with main. Run git fetch origin && git rebase origin/main, resolve, then git push --force-with-lease.' }
  if (count('wait') || !checks.length) return { code: 0, done: false, line: `Waiting on ${count('wait') || 'the'} check${count('wait') === 1 ? '' : 's'}. Follow it: node ci/dev.mjs land --status --wait` }
  if (!pull.autoMergeRequest) return { code: 1, done: true, line: 'Every check passed, but auto-merge is off. Run node ci/dev.mjs land to turn it on.' }
  return { code: 0, done: false, line: 'Every check passed. GitHub is merging it.' }
}

function report(io, values, pull, checks, verdict, failures) {
  if (values.json) {
    io.out(JSON.stringify({ number: pull.number, url: pull.url, state: pull.state, checks: checks.map(({ name, state }) => ({ name, state })), failures, verdict: verdict.line }))
    return
  }
  io.out(`#${pull.number} ${pull.title}`)
  io.out(pull.url)
  for (const c of checks.filter(c => c.state !== 'skip')) io.out(`${c.state.padEnd(4)}  ${c.name}`)
  const skipped = checks.filter(c => c.state === 'skip').map(c => c.name)
  if (skipped.length) io.out(`skip  ${skipped.join(', ')}`)
  for (const f of failures) {
    io.out(`--- ${f.name}`)
    for (const line of f.lines) io.out(`    ${line}`)
  }
}

async function status(values, io) {
  const { git, gh } = tools(io)
  const target = values.pr ?? branchOf(git)
  const poll = Number(io.env.LEGAN_LAND_POLL_MS ?? POLL_MS)
  let last = ''
  for (;;) {
    const r = gh('pr', 'view', target, '--json', FIELDS)
    if (!r.ok) throw new Stop(1, /no pull requests? found/i.test(r.stderr) ? `No pull request for ${target}. Open one: node ci/dev.mjs land` : `gh pr view failed: ${firstLine(r.stderr)}`)
    const pull = JSON.parse(r.stdout)
    const checks = checksOf(pull.statusCheckRollup)
    const verdict = verdictOf(pull, checks)
    if (!values.wait || verdict.done) {
      report(io, values, pull, checks, verdict, verdict.code === 1 ? failuresOf(gh, checks) : [])
      return verdict
    }
    const now = `${checks.filter(c => c.state === 'pass').length} passed, ${checks.filter(c => c.state === 'wait').length} running: ${verdict.line}`
    if (now !== last) io.out(now)
    last = now
    await sleep(poll)
  }
}

export async function run(argv, io) {
  let values
  try {
    values = parseArgs({
      args: argv,
      options: { title: { type: 'string' }, 'body-file': { type: 'string' }, checked: { type: 'string' }, status: { type: 'boolean' }, wait: { type: 'boolean' }, pr: { type: 'string' }, json: { type: 'boolean' } },
    }).values
  } catch (e) {
    io.err(`${e.message}\n${USAGE}`)
    return 2
  }
  if ((values.wait || values.pr) && !values.status) {
    io.err(`--wait and --pr go with --status.\n${USAGE}`)
    return 2
  }
  try {
    const { code, line } = values.status ? await status(values, io) : await land(values, io)
    if (!values.json) io.out(line)
    return code
  } catch (e) {
    if (!(e instanceof Stop)) throw e
    if (values.json) io.out(JSON.stringify({ error: e.message, code: e.code }))
    else (e.code === 0 ? io.out : io.err)(e.message)
    return e.code
  }
}
