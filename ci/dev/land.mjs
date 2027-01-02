import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkedRun } from '../checked.mjs'
import { failingLines } from '../failing-lines.mjs'
import { noteOfLog } from '../not-yours.mjs'
import { checkTitle } from '../title.mjs'
import { mergedRelease, runnerChange } from '../runner-release.mjs'
import { changed, newerOverlapping } from './land/overlap.mjs'
import { pullReader } from './land/pull.mjs'
import { againAfter, conditionalReader, limitGuard, limitOf, pacer, splitResponse } from './poll.mjs'

export const summary = 'Check, push, open the PR, and merge it: through the merge queue when its base has one, else once green, after at most one update for a newer main commit that touches its files; --follow only follows, --status only reads'

const USAGE = 'Usage: node ci/dev.mjs land [--title "type(scope): subject"] [--body-file <file>] [--checked <run>] [--no-wait] | land --follow [--pr <n>] | land --status [--wait] [--pr <n>] [--json]'
const QUEUE = { usual: 180000 }
const CI = { usual: 330000, far: 60000 }
const LOOKS_PER_ROUND = 4
export const MAX_REFRESHES = 1
export const REQUIRED_CHECK = 'ci'
const CHECK_START_MS = 10 * 60 * 1000
const MAX_REFUSALS = 3
const MAX_FETCH_FAILURES = 5
export const MAX_MAIN_WAITS = 2
const MAIN_WAIT_MS = 60 * 60 * 1000
const MAIN_POLL_MS = 60000
const RERUN_GRACE_MS = 10 * 60 * 1000
const UPDATE_APPLY_MS = 10 * 60 * 1000
const MAIN_RUNS = 'repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main&event=push&status=completed&per_page=100'

export class Stop extends Error {
  constructor(code, line) {
    super(line)
    this.code = code
  }
}

class LimitStop extends Stop {}

const exec = (io, cwd, cmd, args) => {
  const r = (io.spawnSync ?? spawnSync)(cmd, args, { cwd, env: io.env, encoding: 'utf8', maxBuffer: 2 ** 28 })
  if (r.error?.code === 'ENOENT') throw new Stop(2, `${cmd} is not installed or not on PATH.`)
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}
const firstLine = text => text.trim().split('\n').find(Boolean) ?? ''
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

export function tools(io) {
  const where = exec(io, io.cwd, 'git', ['rev-parse', '--show-toplevel'])
  if (!where.ok) throw new Stop(2, 'Run this inside a Legan checkout.')
  const root = where.stdout.trim()
  const git = (...args) => exec(io, root, 'git', args)
  const clock = io.limits?.clock ?? Date.now
  const resetOf = args => {
    const resource = args[0] === 'pr' || args[1] === 'graphql' ? 'graphql' : 'core'
    return Number(exec(io, root, 'gh', ['api', 'rate_limit', '--jq', `.resources.${resource} | select(.remaining == 0) | .reset`]).stdout) * 1000
  }
  const call = args => {
    const r = exec(io, root, 'gh', args)
    if (!r.ok && /gh auth login|not logged in/i.test(r.stderr)) throw new Stop(2, 'gh is not signed in. Run gh auth login.')
    return limitOf(r, clock())?.until === null ? { ...r, reset: resetOf(args) } : r
  }
  const guard = limitGuard({ say: line => io.err(line), stop: line => { throw new LimitStop(2, line) }, ...io.limits })
  const gh = (...args) => guard.again(() => call(args))
  gh.once = (...args) => guard.once(() => call(args))
  gh.single = (...args) => guard.single(() => call(args))
  gh.waits = guard.waits
  return { root, git, gh, hub: pullReader(gh, line => { throw new Stop(1, line) }) }
}

const branchOf = git => {
  const branch = git('symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim()
  if (!branch) throw new Stop(1, 'HEAD is detached. Check out your branch first.')
  if (branch === 'main') throw new Stop(1, 'You are on main. Land from a branch: git switch -c <branch>.')
  return branch
}

const runQuick = (io, root) => new Promise(done => {
  const child = spawn(process.execPath, ['ci/run.mjs', 'quick'], { cwd: root, env: io.env, stdio: ['ignore', 'pipe', 'pipe'] })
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

const limitedLine = (r, done, unknown) => `${done} ${unknown} land stopped there. ${againAfter(r.until)}`

const createPull = async (hub, { branch, title, bodyFile, pushed }) => {
  const made = await hub.create({ branch, title, bodyFile })
  if (made.limited) throw new Stop(2, `Pushed ${pushed} to ${branch}. Opening its pull request met GitHub's API limit, so whether it opened is unknown; nothing else was done. ${againAfter(made.until)} A second run finds an open pull request for ${branch} and does not open another.`)
  if (made.ok) return { ...made.pull, via: 'the REST API' }
  const open = await hub.open(branch)
  if (!open) throw new Stop(1, `GitHub did not open the pull request: ${firstLine(made.stderr)}`)
  return { ...open, via: 'the REST API, found open after an error' }
}

const turnAutoMergeOff = async (gh, hub, number) => {
  for (;;) {
    const off = await gh.once('pr', 'merge', String(number), '--disable-auto')
    if (!off.limited) return off
    const pull = await hub.pull(number)
    if (pull?.state !== 'OPEN' || !pull.autoMergeRequest) return { ok: true }
  }
}

const NOT_MERGEABLE = {
  BLOCKED: 'the base branch policy prohibits the merge',
  BEHIND: 'the head branch is not up to date with the base branch',
  DIRTY: 'the merge commit cannot be cleanly created',
}

const squash = async (gh, hub, number, head, release) => {
  const waits = gh.waits()
  const why = NOT_MERGEABLE[(await hub.pull(number))?.mergeStateStatus]
  if (gh.waits() !== waits) return { limited: true }
  if (why) return { ok: false, stderr: `Pull request #${number} is not mergeable: ${why}.` }
  release?.refresh()
  return gh.once('api', '-X', 'PUT', `repos/{owner}/{repo}/pulls/${number}/merge`, '-f', `sha=${head}`, '-f', 'merge_method=squash', ...(release ? ['--jq', '.sha'] : ['--silent']))
}

async function land(values, io) {
  const { root, git, gh, hub } = tools(io)
  const branch = branchOf(git)
  const dirty = git('status', '--porcelain').stdout.split('\n').filter(Boolean)
  if (dirty.length) throw new Stop(1, `Commit or remove ${dirty.length} uncommitted path${dirty.length === 1 ? '' : 's'} first: ${dirty.slice(0, 5).map(l => l.slice(3)).join(', ')}${dirty.length > 5 ? ', …' : ''}`)
  io.out(`branch  ${branch}`)
  const read = git('rev-parse', '--verify', 'HEAD^{commit}')
  const checked = read.stdout.trim()
  if (!read.ok || !SHA.test(checked)) throw new Stop(1, `Could not read the commit HEAD points at (${firstLine(read.stderr) || 'no answer'}), so land has nothing to check or push.`)
  const pull = await hub.open(branch)
  let title = values.title
  if (pull) io.out(`pr      #${pull.number} is already open: ${pull.url}`)
  else {
    title ??= firstLine(git('log', '--reverse', '--format=%s', 'origin/main..HEAD').stdout)
    if (!title) throw new Stop(0, `Nothing to land: ${branch} has no commit that origin/main lacks.`)
    if (!values['body-file'] && existsSync(join(root, '.legan/pr-body.md'))) values = { ...values, 'body-file': join(root, '.legan/pr-body.md') }
    if (!values['body-file']) throw new Stop(1, 'Write the PR body with node ci/dev.mjs body new and replace its TODO lines, then run land again. It reads .legan/pr-body.md, or pass --body-file <file>.')
  }
  if (title) {
    const problems = checkTitle(title)
    if (problems.length) throw new Stop(1, `Title: ${problems.join(' ')} Pass --title "type(scope): subject".`)
    io.out(`title   ${title}`)
  }
  const bodyFile = values['body-file'] ? resolve(io.cwd, values['body-file']) : null
  const bodyText = bodyFile && existsSync(bodyFile) ? readFileSync(bodyFile, 'utf8') : null
  if (bodyFile) {
    if (!bodyText?.trim()) throw new Stop(1, `The body file ${values['body-file']} is missing or empty.`)
    const body = exec(io, root, process.execPath, ['ci/pr-body.mjs', bodyFile])
    if (!body.ok) {
      for (const line of `${body.stdout}${body.stderr}`.trim().split('\n')) io.out(`    ${line}`)
      throw new Stop(1, `Fix the body in ${values['body-file']}, then run land again. Nothing was pushed.`)
    }
    if (!existsSync(bodyFile) || readFileSync(bodyFile, 'utf8') !== bodyText) throw new Stop(1, `The body file ${values['body-file']} changed while land checked it. Run land again. Nothing was pushed.`)
    io.out('body    passes node ci/pr-body.mjs')
  }
  if (values.checked) {
    const checked = checkedRun(root, values.checked)
    if (!checked.ok) throw new Stop(1, `Not checked: ${checked.why}. Run node ci/dev.mjs land without --checked.`)
    io.out(`check   run ${values.checked} already passed on these files`)
  } else {
    io.out('check   node ci/run.mjs quick')
    const problem = await runQuick(io, root)
    if (problem) throw new Stop(1, `node ci/run.mjs quick ${problem}, so nothing was pushed. Fix it and run land again.`)
  }
  const now = git('rev-parse', 'HEAD').stdout.trim()
  const tip = git('rev-parse', '--verify', '-q', `refs/heads/${branch}`).stdout.trim()
  if (now !== checked || tip !== checked) throw new Stop(1, `HEAD moved from ${checked.slice(0, 7)} to ${now.slice(0, 7)}${tip === now ? '' : ` and ${branch} to ${tip.slice(0, 7) || 'nothing'}`} while land checked it, so nothing was pushed. Run land again.`)
  const pushed = git('push', 'origin', `${checked}:refs/heads/${branch}`)
  if (!pushed.ok) {
    const behind = /rejected|non-fast-forward|fetch first/.test(pushed.stderr)
    throw new Stop(1, behind
      ? `Push refused: origin/${branch} has commits this branch lacks. If land updated the branch on GitHub, run git pull --no-rebase origin ${branch}; otherwise rebase and push with git push --force-with-lease yourself. land never force-pushes.`
      : `Push failed: ${firstLine(pushed.stderr)}`)
  }
  const untracked = [['remote', 'origin'], ['merge', `refs/heads/${branch}`]].map(([key, value]) => git('config', `branch.${branch}.${key}`, value)).find(r => !r.ok)
  io.out(`push    ${/Everything up-to-date/.test(pushed.stderr) ? 'origin already had this commit' : `pushed ${checked.slice(0, 7)}`}`)
  if (untracked) io.out(`track   ${checked.slice(0, 7)} is published on origin/${branch}, but local tracking of it may be incomplete: ${firstLine(untracked.stderr) || 'git config failed'}`)
  const mayBeOn = number => `Auto-merge may still be on for #${number}: check it with gh pr view ${number} --json state,headRefOid,autoMergeRequest before acting, and if it is on, turn it off with gh pr merge ${number} --disable-auto.`
  const target = pull ?? await createPull(hub, { branch, title, bodyFile, pushed: checked.slice(0, 7) })
  if (!pull) io.out(`pr      opened #${target.number} through ${target.via}`)
  else if (title || bodyFile) {
    const what = [title && 'title', bodyFile && 'body'].filter(Boolean).join(' and ')
    const edit = await hub.change(pull.number, { title, bodyFile })
    if (edit.limited) throw new Stop(2, limitedLine(edit, `Pushed ${checked.slice(0, 7)} to #${pull.number}.${pull.autoMergeRequest ? ` ${mayBeOn(pull.number)}` : ''}`, `The edit of its ${what} met GitHub's API limit, so whether it applied is unknown.`))
    if (!edit.ok) throw new Stop(1, `Pushed, but the ${what} did not update: ${firstLine(edit.stderr)}`)
    io.out(`pr      updated the ${what} of #${pull.number}`)
  }
  if (pull?.autoMergeRequest) {
    const off = await turnAutoMergeOff(gh, hub, target.number).catch(error => {
      if (!(error instanceof LimitStop)) throw error
      throw new LimitStop(2, `Pushed ${checked.slice(0, 7)} to #${target.number}. Turning auto-merge off met GitHub's API limit. ${mayBeOn(target.number)} ${error.message}`)
    })
    if (!off.ok) throw new Stop(1, `Could not turn GitHub auto-merge off: ${firstLine(off.stderr)}. ${target.url}`)
    io.out('merge   turned GitHub auto-merge off: land merges only after CI is green and, at most once, after updating for a newer main commit that touches the same files')
  }
  if (values['no-wait']) return { code: 0, line: `${pull ? 'Updated' : 'Opened'} ${target.url}. Follow it to the merge in the background: node ci/dev.mjs land --follow` }
  return follow(io, { root, git, gh, hub }, target.number, checked)
}

async function followOnly(values, io) {
  const { root, git, gh, hub } = tools(io)
  const target = values.pr ?? branchOf(git)
  const pull = await hub.find(target)
  if (!pull) throw new Stop(1, `No pull request for ${target}. Open one: node ci/dev.mjs land --no-wait`)
  if (!SHA.test(pull.headRefOid ?? '')) throw new Stop(1, `GitHub gave no head commit for #${pull.number}, so land has none to trust and does not merge it. Run node ci/dev.mjs land --follow --pr ${pull.number} again.`)
  io.out(`pr      following #${pull.number}: ${pull.url}`)
  return follow(io, { root, git, gh, hub }, pull.number, pull.headRefOid)
}

const stackedLine = pull => `#${pull.number} is stacked on ${pull.baseRefName}, not main, so land does not merge it: that would squash it into ${pull.baseRefName}. Land ${pull.baseRefName} first, then point #${pull.number} at main with gh api -X PATCH "repos/{owner}/{repo}/pulls/${pull.number}" -f base=main and land again.`

export async function queueOn(gh, base) {
  const r = await gh('api', `repos/{owner}/{repo}/rules/branches/${encodeURIComponent(base)}`, '-i')
  if (!r.ok) throw new Stop(2, `Could not read the rules of ${base}: ${firstLine(r.stderr)}`)
  let rules = null
  try {
    rules = JSON.parse(splitResponse(r.stdout).body)
  } catch {}
  if (!Array.isArray(rules) || !rules.every(rule => rule && typeof rule.type === 'string')) throw new Stop(2, `Could not read the rules of ${base}: GitHub's answer was not a list of rules (${firstLine(splitResponse(r.stdout).body).slice(0, 80) || 'empty'}).`)
  return rules.some(rule => rule.type === 'merge_queue')
}

const QUEUE_STATE = 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { state mergeCommit { oid } mergeQueueEntry { state position enqueuedAt } timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes { ... on RemovedFromMergeQueueEvent { createdAt reason } } } } } }'
const ENQUEUE = 'mutation($id: ID!, $head: GitObjectID) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { mergeQueueEntry { state position enqueuedAt } } }'
const QUEUE_WORDS = {
  QUEUED: 'waiting for its turn',
  AWAITING_CHECKS: 'ci is running on its merge group',
  MERGEABLE: 'its merge group is green; GitHub is merging it',
  UNMERGEABLE: 'its merge group failed; GitHub is taking it out',
  LOCKED: 'GitHub is merging its group',
}

const queueState = async (gh, number) => {
  const r = await gh('api', 'graphql', '-F', `number=${number}`, '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUEUE_STATE}`)
  if (!r.ok) throw new Stop(2, `Could not read the merge queue: ${firstLine(r.stderr)}`)
  const pull = JSON.parse(r.stdout).data.repository.pullRequest
  return { state: pull.state, sha: pull.mergeCommit?.oid, entry: pull.mergeQueueEntry, removed: pull.timelineItems.nodes[0] ?? null }
}

const took = (from, to) => {
  const seconds = Math.max(0, Math.round((to - from) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`
}

export async function groupFailures(gh, base, number) {
  const runs = await gh('api', 'repos/{owner}/{repo}/actions/runs?event=merge_group&per_page=50', '--jq', `[.workflow_runs[] | select(.name == "ci" and (.head_branch | startswith("gh-readonly-queue/${base}/pr-${number}-")))] | first | {id, url: .html_url}`)
  const run = runs.ok && runs.stdout.trim() !== 'null' ? JSON.parse(runs.stdout) : null
  if (!run?.id) return { run: null, failures: [] }
  const jobs = await gh('api', `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`, '--jq', '[.jobs[] | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out") | {name, url: .html_url}]')
  const red = jobs.ok ? JSON.parse(jobs.stdout || '[]').map(job => ({ ...job, state: 'fail' })) : []
  return { run, failures: await failuresOf(gh, red) }
}

async function queued(io, gh, pull, head, { waits, release }) {
  const { number } = pull
  const base = pull.baseRefName
  let state = await queueState(gh, number)
  let since = state.entry?.enqueuedAt
  if (state.state === 'OPEN' && !state.entry) {
    if (gh.waits() !== waits) return { again: true }
    release?.refresh()
    const r = await gh.once('api', 'graphql', '-f', `id=${pull.id}`, '-f', `head=${head}`, '-f', `query=${ENQUEUE}`)
    if (r.limited) return { again: true }
    if (!r.ok) throw new Stop(1, `GitHub would not queue #${number}: ${firstLine(r.stderr)}. Run node ci/dev.mjs land --follow again.`)
    const entry = JSON.parse(r.stdout).data.enqueuePullRequest.mergeQueueEntry
    since = entry?.enqueuedAt ?? new Date().toISOString()
    io.out(`queue   handed ${head.slice(0, 7)} to the merge queue of ${base} at position ${entry?.position ?? '?'}: GitHub tests it on top of ${base} and the PRs ahead of it, and merges it when that is green`)
  } else if (state.entry) io.out(`queue   #${number} is already in the merge queue of ${base}`)
  const wait = pacer({ ...QUEUE, knob: io.env.LEGAN_LAND_POLL_MS, since: Date.parse(since) || Date.now(), ...io.pace })
  let last = ''
  let missing = 0
  let merging = 0
  for (;;) {
    if (state.state === 'MERGED') {
      release?.verify(state.sha)
      return { code: 0, line: `Merged #${number} through the merge queue, ${took(Date.parse(since), Date.now())} after it was queued.` }
    }
    if (state.state === 'CLOSED') return { code: 1, line: `#${number} was closed without merging.` }
    if (state.entry) {
      missing = 0
      const line = `queue   ${QUEUE_WORDS[state.entry.state] ?? state.entry.state.toLowerCase()}`
      if (line !== last) io.out(line)
      last = line
    } else if (state.removed && Date.parse(state.removed.createdAt) >= Date.parse(since)) {
      const reason = String(state.removed.reason ?? '').toLowerCase()
      const said = reason.replaceAll('_', ' ') || 'no reason given'
      if (reason === 'merged') {
        if (++merging >= 6) return { code: 1, line: `GitHub says #${number} left the merge queue by merging, but the PR still reads ${state.state.toLowerCase()}. Check it: gh pr view ${number}` }
      } else if (reason === 'manual') {
        return { code: 1, line: `#${number} was taken out of the merge queue by hand. When it should merge, queue it again: node ci/dev.mjs land --follow --pr ${number}` }
      } else if (/conflict/.test(reason)) {
        return { code: 1, line: `Removed #${number} from the merge queue: ${said}. It conflicts with ${base} and the PRs queued ahead of it. Run git fetch origin && git rebase origin/${base}, resolve, then git push --force-with-lease and land again.` }
      } else if (/clear/.test(reason)) {
        return { code: 1, line: `Removed #${number} from the merge queue: ${said}, so nothing in it failed. Queue it again: node ci/dev.mjs land --follow --pr ${number}` }
      } else {
        let found = await groupFailures(gh, base, number)
        for (let tries = 1; tries < 4 && !found.failures.length; tries++) {
          await wait()
          found = await groupFailures(gh, base, number)
        }
        const { run, failures } = found
        if (run) io.out(`group   ${run.url}`)
        for (const f of failures) {
          io.out(`--- ${f.name}`)
          for (const line of f.lines) io.out(`    ${line}`)
        }
        const next = failures.length ? `It fails on top of ${base} and the PRs queued ahead of it. Fix it on a fresh origin/${base}` : `GitHub names no failing line${run ? '; read the group run above' : ''}. Fix what the reason names`
        return { code: 1, line: `Removed #${number} from the merge queue: ${said}. ${next}, commit, and run node ci/dev.mjs land again.` }
      }
    } else if (++missing >= 3) return { code: 1, line: `#${number} left the merge queue and GitHub gives no reason. Run node ci/dev.mjs land --follow again.` }
    await wait()
    state = await queueState(gh, number)
  }
}

async function mainGreen(gh, { pause, limit, clock = Date.now }) {
  const read = conditionalReader((...args) => gh('api', ...args))
  const started = clock()
  for (;;) {
    const r = await read(MAIN_RUNS)
    const run = r.ok ? JSON.parse(r.stdout).workflow_runs.find(x => ['success', 'failure', 'timed_out'].includes(x.conclusion)) : null
    if (run?.conclusion === 'success') return run
    if (clock() - started >= limit) return null
    await pause()
  }
}

async function untilVerdict(hub, head, known, wait) {
  for (let look = 1; look < LOOKS_PER_ROUND; look++) {
    await wait()
    if ((await hub.finished(head, REQUIRED_CHECK)).some(url => url !== known)) return
  }
  await wait()
}

function releaseGuard(git, cwd, check) {
  if (!check) return null
  const compare = main => {
    const problem = check(main)
    if (problem) throw new Stop(1, problem)
  }
  return {
    compare,
    refresh() {
      const fetched = git('fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main')
      if (!fetched.ok) throw new Stop(2, `Cannot verify the latest runner on main: ${firstLine(fetched.stderr)}`)
      const main = git('rev-parse', 'refs/remotes/origin/main').stdout.trim()
      if (!SHA.test(main)) throw new Stop(2, 'Cannot read origin/main to verify the runner release.')
      compare(main)
    },
    verify(sha) {
      if (!SHA.test(sha ?? '') || !git('fetch', '-q', 'origin', sha).ok) throw new Stop(2, `MERGED but could not verify runner release ${sha ?? ''}. Fetch main and compare the squash commit with its first parent immediately.`)
      try {
        mergedRelease(cwd, sha)
      } catch (error) {
        throw new Stop(1, `MERGED! ${error.message}`)
      }
    },
  }
}

async function follow(io, { root, git, gh, hub }, number, first) {
  const wait = pacer({ knob: io.env.LEGAN_LAND_POLL_MS, ...io.pace })
  const read = (...args) => git(...args).stdout.trim()
  let refreshes = 0
  let refusals = 0
  let fetchFailures = 0
  let last = ''
  const say = line => {
    if (line !== last) io.out(line)
    last = line
  }
  let queue = null
  let mainWaits = 0
  let rerunUntil = 0
  let unstarted = { head: null, since: 0 }
  let applying = { head: null, since: 0 }
  let running = { head: null, wait }
  const knob = io.env.LEGAN_LAND_POLL_MS
  const mainPause = pacer({ near: MAIN_POLL_MS, late: MAIN_POLL_MS, knob, ...io.pace })
  const mainLimit = Number(io.env.LEGAN_LAND_MAIN_WAIT_MS ?? MAIN_WAIT_MS)
  let pendingRelease = null
  const review = head => {
    const required = (...args) => {
      const result = git(...args)
      if (!result.ok) throw new Stop(2, `Cannot read the branch changes: ${firstLine(result.stderr)}`)
      return result.stdout.trim()
    }
    const main = required('rev-parse', 'refs/remotes/origin/main')
    const base = required('merge-base', main, head)
    const ours = changed(required, base, head)
    const release = releaseGuard(git, root, runnerChange(root, base, head, ours))
    release?.compare(main)
    return { main, base, ours, release }
  }
  let trusted = first
  let asked = null
  const ownUpdate = head => {
    const parents = read('rev-list', '--parents', '-n', '1', head).split(' ').slice(1)
    if (asked !== trusted || parents.length !== 2 || parents[0] !== trusted) return false
    if (!git('merge-base', '--is-ancestor', parents[1], 'refs/remotes/origin/main').ok) return false
    const merged = git('merge-tree', '--write-tree', parents[0], parents[1])
    return merged.ok && firstLine(merged.stdout) === read('rev-parse', `${head}^{tree}`)
  }
  for (;;) {
    const waits = gh.waits()
    const pull = await hub.pull(number)
    if (!pull) throw new Stop(1, `GitHub has no pull request #${number}.`)
    if (pull.state === 'MERGED') {
      pendingRelease?.verify(pull.mergeSha)
      return { code: 0, line: `Merged #${number}.` }
    }
    if (pull.state === 'CLOSED') return { code: 1, line: `#${number} was closed without merging.` }
    if (pull.baseRefName !== 'main') return { code: 1, line: stackedLine(pull) }
    queue ??= await queueOn(gh, pull.baseRefName)
    const fetched = git('fetch', '-q', 'origin', `+refs/heads/main:refs/remotes/origin/main`, `+refs/heads/${pull.headRefName}:refs/remotes/origin/${pull.headRefName}`)
    if (!fetched.ok) {
      fetchFailures += 1
      if (fetchFailures >= MAX_FETCH_FAILURES) throw new Stop(2, `git fetch failed ${MAX_FETCH_FAILURES} times in a row: ${firstLine(fetched.stderr)}. Run node ci/dev.mjs land --follow --pr ${number} again.`)
      io.out(`wait    git fetch failed, likely another checkout fetching at the same moment (${firstLine(fetched.stderr)}); trying again (${fetchFailures}/${MAX_FETCH_FAILURES})`)
      await wait()
      continue
    }
    fetchFailures = 0
    const head = read('rev-parse', `refs/remotes/origin/${pull.headRefName}`)
    if (head !== pull.headRefOid) {
      say(`wait    GitHub does not show ${head.slice(0, 7)} as the head yet`)
      await wait()
      continue
    }
    if (!trusted) return { code: 1, line: `land has no first head of #${number} to trust, so it does not merge ${head.slice(0, 7)}. Run node ci/dev.mjs land --follow --pr ${number} again.` }
    if (head !== trusted) {
      if (!ownUpdate(head)) return { code: 1, line: `#${number}'s head is ${head.slice(0, 7)}, not ${trusted.slice(0, 7)}, the commit land checked or made by updating the branch, so land does not merge it. Look at ${head.slice(0, 7)}; to land it as it is, run node ci/dev.mjs land --follow --pr ${number}.` }
      trusted = head
      asked = null
    }
    if (applying.head === head) {
      if (Date.now() - applying.since >= UPDATE_APPLY_MS) return { code: 1, line: `GitHub accepted the update of #${number}, but its head is still ${head.slice(0, 7)} after ${Math.round(UPDATE_APPLY_MS / 60000)} min, so land does not merge the head it updated from. Run node ci/dev.mjs land --follow --pr ${number} again.` }
      say(`wait    GitHub is still updating the branch from ${head.slice(0, 7)}`)
      await wait()
      continue
    }
    if (pull.mergeStateStatus === 'DIRTY') {
      review(head)
      return { code: 1, line: `It conflicts with ${pull.baseRefName}. Run git fetch origin && git rebase origin/${pull.baseRefName}, resolve, then git push --force-with-lease and land again.` }
    }
    const checks = checksOf(await hub.checks(head))
    if (checks.some(c => c.state === 'fail')) {
      if (Date.now() < rerunUntil) {
        say(`wait    main is green again on the commit it failed on; waiting for red-main to rerun the failed jobs of ${head.slice(0, 7)}`)
        await wait()
        continue
      }
      const note = pull.baseRefName === 'main' && mainWaits < MAX_MAIN_WAITS ? await mainNoteOf(gh, checks) : null
      if (note?.mark) {
        mainWaits += 1
        io.out(`main    not this change's failure: every failing test also fails on main at ${note.mark}. Waiting for main to turn green (${mainWaits}/${MAX_MAIN_WAITS}, up to ${Math.round(mainLimit / 60000)} min)`)
        const green = await mainGreen(gh, { pause: mainPause, limit: mainLimit })
        if (!green) {
          report(io, {}, pull, checks, null, [...await failuresOf(gh, checks), { name: 'compared with main', lines: note.lines }])
          return { code: 1, line: `main stayed red for ${Math.round(mainLimit / 60000)} min. The failure is not this change's: run node ci/dev.mjs land again once main is green.` }
        }
        if (gh.waits() !== waits) continue
        review(head).release?.refresh()
        asked = trusted
        const updated = await gh.once('api', '-X', 'PUT', `repos/{owner}/{repo}/pulls/${number}/update-branch`, '-f', `expected_head_sha=${head}`, '--silent')
        if (updated.limited) continue
        if (updated.ok) io.out(`update  main is green at ${green.head_sha.slice(0, 7)}; updating the branch so a fresh ci run tests it with main's fix`)
        else {
          rerunUntil = Date.now() + RERUN_GRACE_MS
          io.out(`main    main is green at ${green.head_sha.slice(0, 7)}, which this branch already holds; red-main reruns the failed jobs`)
        }
        await wait()
        continue
      }
      report(io, {}, pull, checks, null, await failuresOf(gh, checks))
      return { code: 1, line: `Red: ${checks.filter(c => c.state === 'fail').map(c => c.name).join(', ')}. Fix it, commit, and run node ci/dev.mjs land again.` }
    }
    if (!checks.some(ofRun)) {
      if (unstarted.head !== head) unstarted = { head, since: Date.now() }
      const limit = Number(io.env.LEGAN_LAND_CHECK_START_MS ?? CHECK_START_MS)
      if (Date.now() - unstarted.since >= limit) return { code: 1, line: `No ${REQUIRED_CHECK} run started on ${head.slice(0, 7)} within ${Math.round(limit / 60000)} min, and ${REQUIRED_CHECK} is the check that decides the merge. Check the Actions tab, then run node ci/dev.mjs land --follow --pr ${number} again.` }
      say(`wait    the ${REQUIRED_CHECK} run on ${head.slice(0, 7)} has not started yet`)
      await wait()
      continue
    }
    unstarted = { head: null, since: 0 }
    if (checks.some(c => c.state === 'wait') || !checks.some(c => c.name === REQUIRED_CHECK)) {
      say(`wait    CI is running on ${head.slice(0, 7)}`)
      const verdict = checks.find(c => c.name === REQUIRED_CHECK)
      if (running.head !== head) running = { head, wait: pacer({ ...CI, knob, ...io.pace }) }
      if (!verdict || verdict.state === 'wait') await untilVerdict(hub, head, verdict?.stale ? verdict.url : null, running.wait)
      else await wait()
      continue
    }
    const queueNow = queue || await queueOn(gh, pull.baseRefName)
    if (gh.waits() !== waits) continue
    const { main, base, ours, release } = review(head)
    if (!queueNow && refreshes < MAX_REFRESHES) {
      const newer = newerOverlapping(read, { base, main, head, ours, cwd: io.cwd, env: io.env })
      if (newer.length) {
        const [first] = newer
        io.out(`update  CI is green on ${head.slice(0, 7)}, and main gained ${first.sha.slice(0, 7)} ${first.subject}${newer.length > 1 ? ` and ${newer.length - 1} more` : ''}, which overlaps because ${first.reason}; updating the branch once so CI tests the merged result (${refreshes + 1}/${MAX_REFRESHES})`)
        release?.refresh()
        asked = trusted
        const updated = await gh.once('api', '-X', 'PUT', `repos/{owner}/{repo}/pulls/${number}/update-branch`, '-f', `expected_head_sha=${head}`, '--silent')
        if (updated.limited) continue
        if (!updated.ok) throw new Stop(1, `GitHub could not update the branch: ${firstLine(updated.stderr)}. Rebase on origin/main, push with git push --force-with-lease, and land again.`)
        refreshes += 1
        applying = { head, since: Date.now() }
        await wait()
        continue
      }
    }
    pendingRelease = release
    if (queueNow) {
      const result = await queued(io, gh, pull, head, { waits, release })
      if (!result.again) return result
      continue
    }
    const merged = await squash(gh, hub, number, head, release)
    if (merged.limited) continue
    if (merged.ok) {
      release?.verify(merged.stdout.trim())
      io.out(`merge   squashed ${head.slice(0, 7)}: green, ${refreshes ? 'after its one update onto main; land does not update again for later commits' : 'and no newer commit on main changes or imports its files'}`)
      return { code: 0, line: `Merged #${number}.` }
    }
    refusals += 1
    if (refusals >= MAX_REFUSALS) return { code: 1, line: `GitHub refused the merge ${MAX_REFUSALS} times: ${firstLine(merged.stderr)}` }
    io.out(`merge   refused (${firstLine(merged.stderr)}); checking main again`)
    await wait()
  }
}

export function checksOf(entries) {
  const latest = new Map()
  for (const check of entries) {
    const known = latest.get(check.name)
    if (!known || (check.started ?? '\uffff') >= (known.started ?? '\uffff')) latest.set(check.name, check)
  }
  const checks = [...latest.values()]
  const verdict = checks.find(c => c.name === REQUIRED_CHECK)
  const after = verdict?.started && checks.some(c => c !== verdict && c.workflow === REQUIRED_CHECK && (c.started ?? '\uffff') > verdict.started)
  return after ? checks.map(c => c === verdict ? { ...c, state: 'wait', stale: true } : c) : checks
}

const ofRun = c => c.workflow === REQUIRED_CHECK || c.name === REQUIRED_CHECK

export const downloadProblem = text => firstLine(text).replace(/https?:\/\/[^\s"'<>]+/gi, '[download URL]')

export function failuresOf(gh, checks) {
  const red = checks.filter(c => c.state === 'fail')
  const own = red.some(c => c.name !== 'ci') ? red.filter(c => c.name !== 'ci') : red
  return Promise.all(own.map(async check => {
    const job = check.url?.match(/\/job\/(\d+)/)?.[1]
    if (!job) return { name: check.name, lines: [`No job log to read. Open ${check.url ?? 'the PR checks page'}.`] }
    const route = `repos/{owner}/{repo}/actions/jobs/${job}/logs`
    const log = await gh('api', route)
    if (!log.ok) return { name: check.name, lines: [`Could not read the log (${downloadProblem(log.stderr)}). Try: gh api ${route}`] }
    const found = failingLines(log.stdout)
    const lines = found.length ? found.flatMap(f => [f.title, ...f.lines.map(l => `  ${l}`)]) : ['The log names no failing line.']
    return { name: check.name, lines: [...lines, `Whole log: gh api ${route}`] }
  }))
}

export async function shakyOf(gh, checks) {
  const ci = checks.find(c => c.name === 'ci' && c.state !== 'wait')
  const job = ci?.url?.match(/\/job\/(\d+)/)?.[1]
  if (!job) return []
  const r = await gh('api', `repos/{owner}/{repo}/check-runs/${job}/annotations`, '--jq', '.[] | select(.title == "Shaky") | .message')
  return r.ok ? [...new Set(r.stdout.split('\n').filter(Boolean))] : []
}

export async function mainNoteOf(gh, checks) {
  const job = checks.find(c => c.name === 'ci' && c.state === 'fail')?.url?.match(/\/job\/(\d+)/)?.[1]
  const log = job ? await gh('api', `repos/{owner}/{repo}/actions/jobs/${job}/logs`) : null
  return log?.ok ? noteOfLog(log.stdout) : null
}

const queueEntryOf = async (gh, pull) => {
  try {
    return await queueOn(gh, pull.baseRefName) ? (await queueState(gh, pull.number)).entry : null
  } catch (error) {
    if (error instanceof LimitStop) throw error
    return null
  }
}

function verdictOf(pull, checks, entry = null) {
  const count = state => checks.filter(c => c.state === state).length
  if (pull.state === 'MERGED') return { code: 0, done: true, line: `Merged #${pull.number}.` }
  if (pull.state === 'CLOSED') return { code: 1, done: true, line: `#${pull.number} was closed without merging.` }
  if (count('fail')) return { code: 1, done: true, line: `Red: ${checks.filter(c => c.state === 'fail').map(c => c.name).join(', ')}. Fix it, commit, and run node ci/dev.mjs land again.` }
  if (pull.mergeStateStatus === 'DIRTY') return { code: 1, done: true, line: 'It conflicts with main. Run git fetch origin && git rebase origin/main, resolve, then git push --force-with-lease.' }
  if (count('wait') || !checks.some(c => c.name === REQUIRED_CHECK)) return { code: 0, done: false, line: `Waiting on ${count('wait') || 'the'} check${count('wait') === 1 ? '' : 's'}. Follow it: node ci/dev.mjs land --status --wait` }
  if (entry) return { code: 0, done: false, line: `Every check passed, and #${pull.number} is in the merge queue at position ${entry.position}: ${QUEUE_WORDS[entry.state] ?? entry.state.toLowerCase()}. Follow it: node ci/dev.mjs land --follow` }
  if (pull.baseRefName !== 'main') return { code: 1, done: true, line: stackedLine(pull) }
  return { code: 1, done: true, line: 'Every check passed. Run node ci/dev.mjs land --follow to merge it, after one update if main gained a commit that touches its files.' }
}

function report(io, values, pull, checks, verdict, failures, shaky = []) {
  if (values.json) {
    io.out(JSON.stringify({ number: pull.number, url: pull.url, state: pull.state, checks: checks.map(({ name, state }) => ({ name, state })), failures, shaky, verdict: verdict.line }))
    return
  }
  io.out(`#${pull.number} ${pull.title}`)
  io.out(pull.url)
  for (const c of checks.filter(c => c.state !== 'skip')) io.out(`${c.state.padEnd(4)}  ${c.name}`)
  const skipped = checks.filter(c => c.state === 'skip').map(c => c.name)
  if (skipped.length) io.out(`skip  ${skipped.join(', ')}`)
  for (const mark of shaky) io.out(`SHAKY ${mark}`)
  for (const f of failures) {
    io.out(`--- ${f.name}`)
    for (const line of f.lines) io.out(`    ${line}`)
  }
}

async function status(values, io) {
  const { git, gh, hub } = tools(io)
  const target = values.pr ?? branchOf(git)
  const wait = pacer({ knob: io.env.LEGAN_LAND_POLL_MS, ...io.pace })
  let last = ''
  for (;;) {
    const pull = await hub.find(target)
    if (!pull) throw new Stop(1, `No pull request for ${target}. Open one: node ci/dev.mjs land`)
    const checks = checksOf(await hub.checks(pull.headRefOid))
    const passed = pull.state === 'OPEN' && pull.mergeStateStatus !== 'DIRTY' && checks.length > 0 && checks.every(c => c.state === 'pass' || c.state === 'skip')
    const verdict = verdictOf(pull, checks, passed ? await queueEntryOf(gh, pull) : null)
    if (!values.wait || verdict.done) {
      const note = checks.some(c => c.state === 'fail') ? await mainNoteOf(gh, checks) : null
      const told = note?.mark ? { ...verdict, line: `Red, and not this change's failure: every failing test also fails on main at ${note.mark}. node ci/dev.mjs land --follow waits for main to turn green and updates the branch.` } : verdict
      const failures = verdict.code === 1 ? await failuresOf(gh, checks) : []
      report(io, values, pull, checks, told, note ? [...failures, { name: 'compared with main', lines: note.lines }] : failures, await shakyOf(gh, checks))
      return told
    }
    const now = `${checks.filter(c => c.state === 'pass').length} passed, ${checks.filter(c => c.state === 'wait').length} running: ${verdict.line}`
    if (now !== last) io.out(now)
    last = now
    await wait()
  }
}

export async function run(argv, io) {
  let values
  try {
    values = parseArgs({
      args: argv,
      options: { title: { type: 'string' }, 'body-file': { type: 'string' }, checked: { type: 'string' }, 'no-wait': { type: 'boolean' }, follow: { type: 'boolean' }, status: { type: 'boolean' }, wait: { type: 'boolean' }, pr: { type: 'string' }, json: { type: 'boolean' } },
    }).values
  } catch (e) {
    io.err(`${e.message}\n${USAGE}`)
    return 2
  }
  if ((values.wait && !values.status) || (values.pr && !values.status && !values.follow) || (values.follow && (values.status || values.title || values['body-file'] || values.checked || values['no-wait']))) {
    io.err(`--wait goes with --status, --pr with --status or --follow, and --follow takes only --pr.\n${USAGE}`)
    return 2
  }
  try {
    const { code, line } = values.status ? await status(values, io) : values.follow ? await followOnly(values, io) : await land(values, io)
    if (!values.json) io.out(line)
    return code
  } catch (e) {
    if (!(e instanceof Stop)) throw e
    if (values.json) io.out(JSON.stringify({ error: e.message, code: e.code }))
    else (e.code === 0 ? io.out : io.err)(e.message)
    return e.code
  }
}
