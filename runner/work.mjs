import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { devNull } from 'node:os'
import { basename, join } from 'node:path'
import { AGENTS, questionOf, quiet } from './agents.mjs'
import { runCheck } from './checks.mjs'
import { validFolder } from './files.mjs'
import { git, lastLine } from './git.mjs'
import { redact } from './redact.mjs'
import { unsupported } from './repos.mjs'

const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const KEY = /^[a-z][a-z0-9]{0,15}-\d{1,9}$/i
const FETCH_MS = 5 * 60 * 1000
const MAX_PATCH = 5 * 1024 * 1024
const MAX_LISTED = 120 * 1024
const MAX_COPIES = 50
const CHANGES = { A: 'added', D: 'deleted', R: 'renamed' }

export class WorkError extends Error {
  constructor(reason, message, extra = {}) {
    super(message)
    this.reason = reason
    this.extra = extra
  }
}

export function invalidJob(job) {
  if (job.action !== 'build') return null
  const sound = KEY.test(job.key) && Number.isInteger(job.attempt) && job.attempt > 0 && typeof job.repository === 'string' && (job.from == null || HASH.test(job.from))
  return sound ? null : 'The work order names something the runner cannot use.'
}

const locks = new Map()
function alone(key, work) {
  const next = (locks.get(key) ?? Promise.resolve()).then(work, work)
  locks.set(key, next.catch(() => {}))
  return next
}

function freshFolder(root, id) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (let copy = 1; copy <= MAX_COPIES; copy++) {
    const folder = join(root, copy === 1 ? id : `${id}-${copy}`)
    try {
      mkdirSync(folder, { mode: 0o700 })
      return folder
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('This run was given out too many times.')
}

const PRIVATE = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' }

async function must(args, options, what) {
  const { ok, timedOut, stdout, stderr } = await git(args, options)
  options.signal?.throwIfAborted()
  if (ok) return stdout.trim()
  throw new Error(`${what}: ${timedOut ? 'it took too long' : redact(lastLine(stderr)) || 'Git gave no reason'}`)
}

async function fetchBase(repo, signal) {
  const tracking = `refs/remotes/${repo.remote}/${repo.defaultBranch}`
  try {
    await must(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, `+refs/heads/${repo.defaultBranch}:${tracking}`], { cwd: repo.path, timeout: FETCH_MS, signal }, `Couldn't get the latest ${repo.defaultBranch} branch of ${repo.key}`)
  } catch (error) {
    if (signal.aborted) throw error
    throw new WorkError('fetch_failed', error.message)
  }
  return must(['rev-parse', '--verify', `${tracking}^{commit}`], { cwd: repo.path, signal }, `Couldn't read the ${repo.defaultBranch} branch`)
}

async function startingPoint(repo, from, signal) {
  const tip = await alone(repo.path, () => fetchBase(repo, signal))
  if (!from) return { base: tip, start: tip }
  if (!(await git(['cat-file', '-e', `${from}^{commit}`], { cwd: repo.path })).ok) throw new WorkError('commit_missing', `The earlier attempt this one builds on is not in ${repo.key} on this computer.`)
  const base = await must(['merge-base', from, tip], { cwd: repo.path, signal }, 'Couldn’t find where the earlier attempt started')
  return { base, start: from }
}

async function checkout(repo, dir, start, branch, signal) {
  const ask = (...args) => must(['rev-parse', '--path-format=absolute', ...args], { cwd: repo.path, signal }, 'Couldn’t read the repository')
  const [common, objects, format] = await Promise.all([ask('--git-common-dir'), ask('--git-path', 'objects'), ask('--show-object-format')])
  const [code, own] = [join(dir, 'code'), join(dir, 'git')]
  for (const folder of [code, join(dir, 'tmp'), join(dir, 'out')]) mkdirSync(folder)
  const shallow = join(common, 'shallow')
  const init = (args, at) => must(['init', '-q', '--template=', `--object-format=${format}`, ...args, at], { env: PRIVATE, signal }, 'Couldn’t prepare the build folder')
  await init(['--bare'], own)
  await init([], code)
  for (const at of [own, join(code, '.git')]) {
    writeFileSync(join(at, 'objects/info/alternates'), `${objects}\n`)
    if (existsSync(shallow)) copyFileSync(shallow, join(at, 'shallow'))
  }
  const env = { ...PRIVATE, GIT_DIR: own, GIT_WORK_TREE: code, GIT_OBJECT_DIRECTORY: objects }
  const mine = (args, what = 'Couldn’t prepare the build folder', more = {}) => must(args, { cwd: code, env: { ...env, ...more.env }, timeout: FETCH_MS, signal }, what)
  await mine(['read-tree', start])
  await mine(['checkout-index', '-a', '-f'])
  const agents = args => must(args, { cwd: code, env: PRIVATE, timeout: FETCH_MS, signal }, 'Couldn’t prepare the build folder')
  await agents(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
  await agents(['update-ref', `refs/heads/${branch}`, start])
  await agents(['read-tree', start])
  await git(['update-index', '-q', '--refresh'], { cwd: code, env: PRIVATE, signal })
  return { dir, code, objects, env, mine }
}

async function identity(repo) {
  const [name, email] = await Promise.all(['user.name', 'user.email'].map(key => must(['config', '--get', key], { cwd: repo.path }, 'Git has no name and email for this repository')))
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }
}

async function newBranch(repo, branch, head) {
  const none = '0'.repeat(head.length)
  for (let copy = 1; copy <= MAX_COPIES; copy++) {
    const name = copy === 1 ? branch : `${branch}-${copy}`
    const { ok, stderr } = await git(['update-ref', `refs/heads/${name}`, head, none], { cwd: repo.path })
    if (ok) return name
    if (!/already exists/.test(stderr)) throw new Error(`Couldn't make the branch ${name}: ${lastLine(stderr)}`)
  }
  throw new Error(`Couldn't make the branch ${branch}: too many copies of it exist.`)
}

async function commit(repo, job, { mine }, start, branch) {
  await mine(['add', '-A'], 'Couldn’t save the changes')
  const staged = await mine(['ls-files', '-s'])
  const nested = staged.split('\n').find(line => line.startsWith('160000 '))
  if (nested) throw new WorkError('patch_refused', `The agent left another Git repository inside the work, in ${nested.split('\t')[1]}, so Legan can’t save it as a commit.`)
  const tree = await mine(['write-tree'], 'Couldn’t save the changes')
  if (tree === await mine(['rev-parse', `${start}^{tree}`])) return job.from && job.acceptUnchanged === true ? { head: start, branch: await newBranch(repo, branch, start) } : null
  const place = `${job.key}, attempt ${job.attempt}`
  const subject = typeof job.title === 'string' && job.title.replace(/\s+/g, ' ').trim()
  const head = await mine(['commit-tree', tree, '-p', start, ...(subject ? ['-m', subject] : []), '-m', place], 'Couldn’t save the changes', { env: await identity(repo) })
  return { head, branch: await newBranch(repo, branch, head) }
}

export function parseChanges(statuses, counts) {
  const files = []
  const names = statuses.split('\0')
  for (let i = 0; i < names.length - 1;) {
    const letter = names[i++][0]
    const from = letter === 'R' ? names[i++] : undefined
    files.push({ path: names[i++], ...(from && { from }), change: CHANGES[letter] ?? 'modified', added: null, removed: null })
  }
  const byPath = new Map(files.map(file => [file.path, file]))
  const parts = counts.split('\0')
  for (let i = 0; i < parts.length - 1; i++) {
    const [added, removed, path] = parts[i].split('\t')
    const file = byPath.get(path || parts[i += 2])
    if (file && added !== '-') Object.assign(file, { added: Number(added), removed: Number(removed) })
  }
  return files
}

async function evidenceOf({ mine, env, code, dir }, base, head, secrets) {
  const range = ['diff-tree', '-r', '-M', '--no-ext-diff', '--no-textconv']
  const [statuses, counts] = await Promise.all([mine([...range, '-z', '--name-status', base, head]), mine([...range, '-z', '--numstat', base, head])])
  const all = parseChanges(statuses, counts)
  const files = []
  let room = MAX_LISTED
  for (const file of all) if ((room -= Buffer.byteLength(JSON.stringify(file)) + 1) > 0) files.push(file)
  const { ok, stdout } = await git([...range, '-p', '--no-color', '--full-index', base, head], { cwd: code, env, timeout: FETCH_MS })
  const patchTruncated = !ok || stdout.length > MAX_PATCH || files.length < all.length
  const patch = join(dir, 'out/changes.patch')
  writeFileSync(patch, redact(stdout.length > MAX_PATCH ? stdout.slice(0, stdout.lastIndexOf('\n', MAX_PATCH) + 1) : stdout, secrets), { mode: 0o600 })
  return { files, patch, patchTruncated }
}

async function talk({ agent, model, prompt, place, base, signal, runAgent, emit, limitMs }) {
  const { name, parser } = AGENTS[agent]
  const parse = parser({ cwd: place.code, streams: [] })
  const limit = AbortSignal.timeout(limitMs)
  let outcome = null
  const onLine = line => {
    for (const event of parse(line)) {
      if (event.type === 'done' || event.type === 'failed') outcome ??= event
      else emit(event.type === 'started' && !event.model && model ? { ...event, model } : event)
    }
  }
  const tooLong = () => new WorkError('timed_out', `${name} was still working after ${Math.round(limitMs / 60000)} minutes, so Legan stopped it. What it wrote is kept on this computer.`)
  let ended
  try {
    ended = await runAgent({ agent, model, prompt, cwd: place.code, base, signal: AbortSignal.any([signal, limit]), onLine, onStderr: () => {} })
  } catch (error) {
    signal.throwIfAborted()
    if (limit.aborted) throw tooLong()
    throw error
  }
  signal.throwIfAborted()
  const cost = outcome?.costUsd === undefined ? {} : { costUsd: outcome.costUsd }
  if (outcome?.type === 'done') return { ...outcome, ...cost }
  if (limit.aborted) throw tooLong()
  if (/sandbox (?:is )?required|sandbox required but unavailable/i.test(ended.stderr)) throw new WorkError('sandbox_unavailable', `${name}'s safety sandbox can't start on this computer, so it did not run. ${lastLine(ended.stderr)}`)
  throw new WorkError(outcome?.reason ?? null, outcome?.error ?? (lastLine(ended.stderr) || `${name} exited with code ${ended.code} before it finished.`), cost)
}

export async function build(job, { id, agent, model, prompt, home, repo, blocked, signal, runAgent, emit, onAgent, onDone, send, log, secrets = [], limitMs, checkMs, contained }) {
  if (!repo) throw new WorkError('repo_missing', `Legan may not build in ${job.repository} on this computer. To allow it, run there: legan repo add <folder>`)
  if (!existsSync(repo.path)) throw new WorkError('repo_missing', `The folder of ${repo.key} is gone from this computer. Add it again there with: legan repo add <folder>`)
  let steps = 0
  async function step(label, work) {
    const shown = { id: `legan-${++steps}`, label, detail: '' }
    emit({ type: 'step', tool: 'Legan', ...shown })
    try {
      const result = await work()
      emit({ type: 'stepDone', ok: result?.status ? result.status === 'passed' : true, ...shown })
      return result
    } catch (error) {
      emit({ type: 'stepDone', ok: false, ...shown })
      throw error
    }
  }
  const wanted = `legan/${job.key.toLowerCase()}-attempt-${job.attempt}`
  const dir = freshFolder(home.work, validFolder(id) ? id : 'run')
  log(`builds ${job.key}, attempt ${job.attempt}, in ${dir}`)
  const { base, start, place } = await step(`Getting ${repo.key} ready`, async () => {
    const { base, start } = await startingPoint(repo, job.from, signal)
    const problem = await unsupported(repo.path, start)
    if (problem) throw new WorkError('repo_unsupported', problem)
    return { base, start, place: await checkout(repo, dir, start, wanted, signal) }
  })

  onAgent()
  const outcome = await talk({ agent, model, prompt, place, base: start, signal, runAgent, emit, limitMs })
  const cost = outcome.costUsd === undefined ? {} : { costUsd: outcome.costUsd }
  const question = questionOf(outcome.text)
  if (question) return { type: 'question', text: question, ...cost }

  onDone()
  const saved = await step('Saving the changes', () => commit(repo, job, place, start, wanted))
  if (!saved) throw new WorkError('no_changes', `${AGENTS[agent].name} finished without changing a file.${outcome.text ? ` It said: ${outcome.text.slice(0, 1000)}` : ''}`, cost)
  log(`saved ${job.key}, attempt ${job.attempt}, as ${saved.branch} (${saved.head.slice(0, 10)})`)

  const checks = []
  for (const [index, { name, command }] of repo.checks.entries()) {
    if (blocked) {
      checks.push({ name, command, status: 'not_run', exitCode: null, durationMs: null, log: null, reason: `This computer can edit but can't run your checks. ${blocked}` })
      continue
    }
    const file = join(dir, `out/check-${index + 1}.log`)
    const sandbox = { folder: place.code, temp: join(dir, 'tmp'), reads: [place.objects], hidden: [join(home.home, 'runner.json'), join(home.home, 'runner-runs'), home.tasks] }
    const result = await step(`Running ${name}`, () => runCheck(contained(command, sandbox), { log: file, timeout: checkMs, signal, secrets }))
    signal.throwIfAborted()
    checks.push({ name, command, ...result, log: file })
  }
  const { files, patch, patchTruncated } = await evidenceOf(place, base, saved.head, secrets)
  for (const check of checks) {
    const own = files.filter(({ path }) => check.command.includes(path)).map(({ path }) => path)
    if (own.length && !check.reason) check.reason = `The agent changed ${own.join(', ')}, which this check runs.`
  }
  const sent = async path => path && (await send(basename(path), path)).fileId
  const evidence = { repository: repo.key, base, ...saved, files, patch: await sent(patch), patchTruncated, checks: [] }
  for (const check of checks) evidence.checks.push({ ...check, log: await sent(check.log) })
  return { type: 'done', text: outcome.text, files: [], evidence, ...cost }
}

export async function forgetOld(root, active, { olderThanMs, now = Date.now(), log }) {
  const names = existsSync(root) ? readdirSync(root) : []
  for (const name of names) {
    const dir = join(root, name)
    if (active.some(id => name === id || name.startsWith(`${id}-`)) || now - statSync(dir).mtimeMs < olderThanMs) continue
    try {
      await quiet('chmod', ['-R', 'u+rwX', dir], undefined, 60000)
      await rm(dir, { recursive: true, force: true })
      log(`Removed the old build folder ${name}.`)
    } catch (error) {
      log(`Couldn't remove the old build folder ${name}: ${error.message}`)
    }
  }
}
