import { AGENTS } from './agents.mjs'
import { builtHere } from './git.mjs'
import { claimFolder, freshTestFolder, removeTree } from './place.mjs'
import { redact } from './redact.mjs'
import { unsupported } from './repos.mjs'
import { splitReport } from './said.mjs'
import { spentOf } from './tokens.mjs'
import { HASH, KEY, WorkError, checkout, commandRun, mayBuild, must, notSaved, openedTools, packagesFor, shortened, step, talk } from './work.mjs'

const MAX_CASES = 20
const MAX_COMMAND = 2000
const MAX_EXPECTED = 1000
const MAX_WHY = 600
const HIDDEN = /[\p{Cc}\p{Cf}]/u
const UNSEEN = /[\p{Cc}\p{Cf}\s]+/gu
const PLAIN_WORDS = /^[\w@%+=:,./ "'-]+$/
const SET_FIRST = /^(?:[A-Za-z_]\w*=\S* +)*/
const NEVER_STARTED = new Set([126, 127])

const NO_COMMAND = 'The agent chose no command.'
const HOLDS_KEY = 'The command holds what looks like a key, so Legan didn’t run it.'
const NEEDS_ONLINE = 'This check needs the internet, and the agent’s commands run without it.'
const TRIED_ONLINE = 'The command needs the internet, and the agent’s commands run without it.'
const NOT_FOUND = 'The command, or a program it needs, couldn’t be started on this computer, so this says nothing about the code.'

const minutes = ms => `${Math.max(1, Math.round(ms / 60000))} ${Math.round(ms / 60000) > 1 ? 'minutes' : 'minute'}`

export function invalidTest({ job, agent }) {
  if (agent !== 'claude') return `${AGENTS[agent].name} can’t test an attempt yet. Only Claude Code can.`
  const { key, attempt, repository, commit, cases } = job
  const sound = KEY.test(key) && Number.isInteger(attempt) && attempt > 0 && typeof repository === 'string' && HASH.test(commit)
    && Array.isArray(cases) && cases.length > 0 && cases.length <= MAX_CASES && cases.every(id => typeof id === 'string' && id !== '') && new Set(cases).size === cases.length
  return sound ? null : 'The test names something the runner cannot use.'
}

const plain = (value, max, secrets) => {
  const text = typeof value === 'string' ? redact(value, secrets).replace(UNSEEN, ' ').trim().toWellFormed() : ''
  return text.length <= max ? text : `${text.slice(0, max - 1).toWellFormed().replace(/\uFFFD$/, '')}…`
}

function planned(id, given, online, secrets) {
  const why = plain(given?.why, MAX_WHY, secrets)
  const expected = plain(given?.expected, MAX_EXPECTED, secrets)
  const asked = typeof given?.command === 'string' ? given.command.trim() : ''
  const none = (reason, said = reason) => ({ item: { case: id, command: '', expected, why: said }, blocked: reason })
  if (!asked) return none(why ? `${NO_COMMAND} ${why}` : NO_COMMAND, why)
  if (asked.length > MAX_COMMAND) return none(`Its command was longer than ${MAX_COMMAND.toLocaleString('en-US')} characters.`)
  if (HIDDEN.test(asked) || !asked.isWellFormed()) return none('Its command wasn’t one plain line.')
  const command = redact(asked, secrets)
  const blocked = command !== asked ? HOLDS_KEY : online.has(asked) ? NEEDS_ONLINE : null
  return { item: { case: id, command: command.slice(0, MAX_COMMAND), expected, ...(why && { why }) }, blocked }
}

export function readPlan(text, cases, { online = new Set(), secrets = [] } = {}) {
  const { list } = splitReport(text)
  let given
  try {
    given = JSON.parse(list ?? '')?.commands
  } catch {
    given = null
  }
  if (!Array.isArray(given)) throw new WorkError('report_unreadable', 'The agent gave no list of commands that Legan can read, so nothing ran. Try again.')
  return cases.map((id, i) => planned(id, given.find(one => Number(one?.n) === i + 1), online, secrets))
}

async function freshCopy(commit, place, packages) {
  await removeTree(place.setAside([place.code, place.temp, place.ownHome])).catch(() => {})
  if (packages) await place.givePackages(packages)
  await place.putBack(commit, { ignored: !packages })
  await place.showCommit(commit)
}

async function testCommand(command, log, place, context, timeout) {
  try {
    return await commandRun(command, log, place, false, context, timeout)
  } catch (error) {
    place.canRelease = false
    throw error
  }
}

async function startedItself(command, place, context) {
  const [word] = command.replace(SET_FIRST, '').split(' ')
  if (!PLAIN_WORDS.test(command) || /["']/.test(word)) return false
  const found = word.includes('/') ? `test -f ${word} && test -x ${word}` : `command -v ${word}`
  const { status } = await testCommand(found, null, place, context, context.checkMs)
  return status === 'passed'
}

async function whyBlocked({ status, exitCode, reason, needs, noSandbox }, { command, timeout }, place, context) {
  if (status === 'passed') return null
  const problem = noSandbox && await context.sandboxProblem()
  if (problem) {
    if (!context.repo.install && !place.gone) context.log('kept the test folder because the sandbox stopped working.')
    return place.gone = `The safety sandbox stopped working on this computer. ${problem}`
  }
  if (status === 'timed_out') return `The command was still running after ${minutes(timeout)}, so Legan stopped it.`
  if (status !== 'failed') return reason ?? 'The command couldn’t start.'
  if (needs) return TRIED_ONLINE
  return NEVER_STARTED.has(exitCode) && !await startedItself(command, place, context) ? NOT_FOUND : null
}

async function ranOne({ command }, n, commit, place, packages, context, deadline) {
  const { signal, checkMs, send, secrets } = context
  const nothing = blocked => ({ exitCode: null, durationMs: null, log: null, blocked: shortened(blocked, secrets) })
  if (place.gone) return nothing(place.gone)
  if (performance.now() >= deadline) return nothing('The time for one job was over before this command could start. Run the agent again.')
  try {
    await freshCopy(commit, place, packages)
  } catch (error) {
    place.canRelease = false
    signal.throwIfAborted()
    return nothing(`Legan couldn’t prepare a fresh copy for this command. ${error.message}`)
  }
  const timeout = Math.min(checkMs, Math.max(1000, Math.ceil(deadline - performance.now())))
  let output
  const ran = await testCommand(command, text => { output = new Blob([text]) }, place, context, timeout)
  signal.throwIfAborted()
  const blocked = await whyBlocked(ran, { command, timeout }, place, context)
  signal.throwIfAborted()
  const kept = ran.unsaved ? null : (await send(`test-${n}.log`, output)).fileId
  const why = blocked ?? (ran.unsaved ? notSaved(ran.unsaved) : null)
  return { exitCode: ran.exitCode, durationMs: ran.durationMs, log: kept, blocked: why && shortened(why, secrets) }
}

export async function testAttempt(job, context) {
  const { agent, model, prompt, repo, blocked, signal, runAgent, agentEnded, limited, onLimits, emit, onSpent, saved, onAgent, onDone, log, limitMs, contained, secrets = [] } = context
  const deadline = performance.now() + limitMs
  await mayBuild(job, context)
  if (blocked) throw new WorkError('sandbox_unavailable', `This computer can’t run commands safely, so the agent can’t test here. ${blocked}`)
  if (!await builtHere(repo.path, job.commit)) throw new WorkError('commit_missing', `The commit of attempt ${job.attempt} is no longer in ${repo.key} on this computer, so it can’t be tested.`)
  const { dir, kept, release } = repo.install
    ? await claimFolder({ repository: job.repository, order: `test-${job.order}` }, context)
    : freshTestFolder(context)
  let place
  try {
    log(`tests ${job.key}, attempt ${job.attempt}, in ${dir}`)
    const base = await step(context, 'ready', `Getting ${repo.key} ready`, async () => {
      const problem = await unsupported(repo.path, job.commit)
      if (problem) throw new WorkError('repo_unsupported', problem)
      const base = await must(['rev-parse', '--verify', `${job.commit}^1^{commit}`], { cwd: repo.path, signal }, 'Couldn’t find where the attempt started')
      place = await checkout(repo, dir, { base, start: job.commit }, repo.defaultBranch, { signal, contain: contained, reads: openedTools(repo, log) })
      return base
    })
    const packages = await packagesFor({ from: null }, base, place, kept, context)
    await freshCopy(job.commit, place, packages)
    onAgent()
    const outcome = await talk({ agent, model, prompt, place, base: job.commit, reads: place.reads, names: [], packages: null, signal, secrets, runAgent, agentEnded, limited, onLimits, emit, onSpent, limitMs: Math.max(1000, Math.ceil(deadline - performance.now())), log })
    place.canRelease = true
    const plan = readPlan(outcome.text, job.cases, { online: new Set(repo.checks.filter(check => check.online).map(check => check.command.trim())), secrets })
    onDone()
    await saved({ type: 'testPlan', plan: plan.map(({ item }) => item) })
    signal.throwIfAborted()
    for (const [index, { item, blocked: refused }] of plan.entries()) {
      const { case: id, command } = item
      const run = () => refused ? { exitCode: null, durationMs: null, log: null, blocked: refused } : ranOne(item, index + 1, job.commit, place, packages, context, deadline)
      const result = await step(context, `test-${index + 1}`, `Test ${index + 1} of ${plan.length}`, run, one => one.blocked === null && one.exitCode === 0)
      signal.throwIfAborted()
      emit({ type: 'testResult', result: { case: id, command, ...result } })
    }
    return { type: 'done', text: '', files: [], ...spentOf(outcome) }
  } finally {
    if (repo.install || (place?.canRelease && !place.gone)) await release(true)
    else if (!place?.gone) log('kept the test folder because a step did not finish normally.')
  }
}
