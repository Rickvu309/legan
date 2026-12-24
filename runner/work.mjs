import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { devNull, homedir } from 'node:os'
import { basename, join } from 'node:path'
import { AGENTS, questionOf, quiet } from './agents.mjs'
import { capture, runCheck } from './checks.mjs'
import { validFolder } from './files.mjs'
import { branchOf, builtHere, git, gitSaid, isBuildBranch, keepBuilt, lastLine, settingsInEnv } from './git.mjs'
import { createEnding, limitFields } from './limits.mjs'
import { real, toolFolders } from './reach.mjs'
import { redact } from './redact.mjs'
import { allowOnline, unsupported } from './repos.mjs'
import { uncontained } from './sandbox.mjs'
import { ANYWHERE } from './command.mjs'

const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const KEY = /^[a-z][a-z0-9]{0,15}-\d{1,9}$/i
const FETCH_MS = 5 * 60 * 1000
const MAX_PATCH = 5 * 1024 * 1024
const MAX_LISTED = 120 * 1024
const MAX_COPIES = 50
const MAX_NOTE = 2000
const MAX_RESTARTS = 3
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

export const canCheckAgain = built =>
  !!built?.job && !invalidJob(built.job) && HASH.test(built.base) && HASH.test(built.head) && isBuildBranch(built.branch)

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
  throw new Error(`${what}: ${timedOut ? 'it took too long' : redact(gitSaid(stderr)) || 'Git gave no reason'}`)
}

async function fetchBase(repo, signal, log) {
  const tracking = `refs/remotes/${repo.remote}/${repo.defaultBranch}`
  const { ok, timedOut, stderr } = await git(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, `+refs/heads/${repo.defaultBranch}:${tracking}`], { cwd: repo.path, timeout: FETCH_MS, signal })
  signal.throwIfAborted()
  if (!ok) {
    log(`couldn't fetch ${repo.key}: ${timedOut ? 'it took too long' : redact(stderr.trim())}`)
    throw new WorkError('fetch_failed', /couldn't find remote ref/.test(stderr)
      ? `${repo.key} no longer has a branch named ${repo.defaultBranch}. In its folder on that computer, run: ${ANYWHERE} repo add .`
      : `This computer couldn't get the latest ${repo.defaultBranch} branch of ${repo.key}. Its remote can't be reached, or Git here isn't signed in to an account that can read it. Check that git fetch works in its folder, then try again.`)
  }
  return must(['rev-parse', '--verify', `${tracking}^{commit}`], { cwd: repo.path, signal }, `Couldn't read the ${repo.defaultBranch} branch`)
}

async function startingPoint(repo, from, signal, log) {
  const tip = await alone(repo.path, () => fetchBase(repo, signal, log))
  if (!from) return { base: tip, start: tip }
  if (!await builtHere(repo.path, from)) throw new WorkError('commit_missing', `The earlier attempt this one builds on is not in ${repo.key} on this computer.`)
  const base = await must(['rev-parse', '--verify', `${from}^1^{commit}`], { cwd: repo.path, signal }, 'Couldn’t find where the earlier attempt started')
  return { base, start: from }
}

const SHOW = `rm -rf .git && git init -q --template= --object-format="$FORMAT" . && printf '%s\\n' "$OBJECTS" > .git/objects/info/alternates && { [ ! -f "$OWN/shallow" ] || cp "$OWN/shallow" .git/shallow; } &&
git symbolic-ref HEAD "refs/heads/$BRANCH" && git update-ref "refs/heads/$BRANCH" "$AT" && git read-tree "$AT" && { git update-index -q --refresh || :; }`
const PUT_BACK = 'git read-tree "$AT" && { git update-index -q --refresh || :; } && git clean -ffdq $CLEAN && git checkout-index -a -f'

async function checkout(repo, dir, start, branch, { signal, contain, reads }) {
  const ask = (...args) => must(['rev-parse', '--path-format=absolute', ...args], { cwd: repo.path, signal }, 'Couldn’t read the repository')
  const [common, objects, format] = await Promise.all([ask('--git-common-dir'), ask('--git-path', 'objects'), ask('--show-object-format')])
  const [code, own, temp, ownHome] = ['code', 'git', 'tmp', 'home'].map(name => join(dir, name))
  for (const folder of [code, temp, ownHome, join(dir, 'out')]) mkdirSync(folder)
  await must(['init', '-q', '--bare', '--template=', `--object-format=${format}`, own], { env: PRIVATE, signal }, 'Couldn’t prepare the build folder')
  writeFileSync(join(own, 'objects/info/alternates'), `${objects}\n`)
  const shallow = join(common, 'shallow')
  if (existsSync(shallow)) copyFileSync(shallow, join(own, 'shallow'))
  mkdirSync(join(own, 'info'), { recursive: true })
  writeFileSync(join(own, 'info/attributes'), '* !diff\n')
  const env = { ...PRIVATE, GIT_DIR: own, GIT_WORK_TREE: code }
  const mine = (args, what = 'Couldn’t prepare the build folder', more = {}) => must(args, { cwd: own, env: { ...env, ...more.env }, timeout: FETCH_MS, signal }, what)

  async function inside(script, given, what = 'Couldn’t prepare the build folder') {
    const place = { folder: code, temp, ownHome, reads: [objects, ...reads], writes: [own], env: { ...settingsInEnv, ...PRIVATE, LC_ALL: 'C', ...given } }
    const { ok, stdout, stderr, timedOut } = await capture(contain(script, place), { timeout: FETCH_MS, signal })
    signal.throwIfAborted()
    if (ok) return stdout.trim()
    throw new Error(`${what}: ${timedOut ? 'it took too long' : redact(gitSaid(stderr)).replaceAll(dir, '') || 'Git gave no reason'}`)
  }
  const showCommit = at => inside(SHOW, { FORMAT: format, OBJECTS: objects, OWN: own, BRANCH: branch, AT: at })
  const putBack = (at, { ignored }) => inside(PUT_BACK, { ...env, AT: at, CLEAN: ignored ? '-x' : '' })
  const saveFiles = async () => {
    await inside('git add -A', env, 'Couldn’t save the changes')
    return mine(['write-tree'], 'Couldn’t save the changes')
  }

  await putBack(start, { ignored: true })
  await showCommit(start)
  return { dir, code, own, temp, ownHome, env, mine, reads: [objects, ...reads], showCommit, putBack, saveFiles }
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
    if (ok) {
      await alone(repo.path, () => keepBuilt(repo.path, name, head))
      return name
    }
    if (!/already exists/.test(stderr)) throw new Error(`Couldn't make the branch ${name}: ${gitSaid(stderr)}`)
  }
  throw new Error(`Couldn't make the branch ${branch}: too many copies of it exist.`)
}

async function commit(repo, job, { mine, own, saveFiles }, { base, start }, branch) {
  const tree = await saveFiles()
  const staged = await mine(['ls-files', '-s'])
  const nested = staged.split('\n').find(line => line.startsWith('160000 '))
  if (nested) throw new WorkError('patch_refused', `The agent left another Git repository inside the work, in ${nested.split('\t')[1]}, so Legan can’t save it as a commit.`)
  const treeOf = commit => mine(['rev-parse', `${commit}^{tree}`])
  const unchanged = tree === await treeOf(start)
  if (tree === await treeOf(base) || (unchanged && !(job.from && job.acceptUnchanged === true))) return null
  const place = `${job.key}, attempt ${job.attempt}`
  const subject = typeof job.title === 'string' && job.title.replace(/\s+/g, ' ').trim()
  const head = await mine(['commit-tree', tree, '-p', base, ...(subject ? ['-m', subject] : []), '-m', place], 'Couldn’t save the changes', { env: await identity(repo) })
  await mine(['update-ref', 'refs/heads/out', head], 'Couldn’t save the changes')
  await must(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', own, 'refs/heads/out'], { cwd: repo.path, timeout: FETCH_MS }, 'Couldn’t save the changes')
  return { head, branch: await newBranch(repo, branch, head), ...(unchanged && { unchanged }) }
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
    const [, added, removed, path] = /^([^\t]*)\t([^\t]*)\t([\s\S]*)$/.exec(parts[i]) ?? []
    const file = byPath.get(path || parts[i += 2])
    if (file && added !== '-') Object.assign(file, { added: Number(added), removed: Number(removed) })
  }
  return files
}

async function evidenceOf({ mine, env, own, dir }, base, head, secrets) {
  const range = ['diff-tree', '-r', '-M', '--no-ext-diff', '--no-textconv']
  const [statuses, counts] = await Promise.all([mine([...range, '-z', '--name-status', base, head]), mine([...range, '-z', '--numstat', base, head])])
  const all = parseChanges(statuses, counts)
  const files = []
  let room = MAX_LISTED
  for (const file of all) if ((room -= Buffer.byteLength(JSON.stringify(file)) + 1) > 0) files.push(file)
  const { ok, tooLong, stdout, stderr } = await git([...range, '-p', '--no-color', '--full-index', base, head], { cwd: own, env, timeout: FETCH_MS })
  if (!ok && !tooLong) throw new Error(`Couldn’t show the changes: ${redact(gitSaid(stderr)) || 'Git gave no reason'}`)
  const shown = redact(stdout, secrets)
  const patchTruncated = tooLong || stdout.length > MAX_PATCH || files.length < all.length
  const patch = join(dir, 'out/changes.patch')
  writeFileSync(patch, redact(stdout.length > MAX_PATCH ? stdout.slice(0, stdout.lastIndexOf('\n', MAX_PATCH) + 1) : stdout, secrets), { mode: 0o600 })
  return { files, patch, patchTruncated, redacted: shown !== stdout }
}

const SCRIPTS = /\b(?:npm|npx|pnpm|pnpx|yarn|bun|bunx)\b/

function changedBy(command, files) {
  const scripts = SCRIPTS.test(command)
  return files.map(({ path }) => path).filter(path => command.includes(path) || (scripts && basename(path) === 'package.json'))
}

const fits = note => note.length <= MAX_NOTE
const shortened = note => fits(note) ? note : `${note.slice(0, MAX_NOTE - 1).replace(/[\uD800-\uDBFF]$/, '')}…`

function onlineNote(repo, command) {
  const note = `This check needs the internet, and checks run without it. To allow it, run on that computer: ${allowOnline(repo, command)}`
  return fits(note) ? note : `This check needs the internet, and checks run without it. To allow it, add ${repo.key} again on that computer, with --online-check in front of this check. To see the checks it has now, run there: ${ANYWHERE} repo list`
}

async function talk({ agent, model, prompt, place, base, reads, signal, runAgent, agentEnded, limited, emit, limitMs }) {
  const { name, parser } = AGENTS[agent]
  const parse = parser({ cwd: place.code, streams: [] })
  const limit = AbortSignal.timeout(limitMs)
  const ending = createEnding()
  const onLine = line => {
    for (const event of parse(line)) {
      if (!ending.take(event)) emit(event.type === 'started' && !event.model && model ? { ...event, model } : event)
    }
  }
  const tooLong = () => new WorkError('timed_out', `${name} was still working after ${Math.round(limitMs / 60000)} minutes, so Legan stopped it. What it wrote is kept on this computer.`)
  let ended
  try {
    ended = await runAgent({ agent, model, prompt, cwd: place.code, base, reads, temp: place.temp, signal: AbortSignal.any([signal, limit]), onLine, onStderr: () => {} })
  } catch (error) {
    signal.throwIfAborted()
    if (limit.aborted) throw tooLong()
    throw error
  }
  signal.throwIfAborted()
  const { outcome } = ending
  const cost = outcome?.costUsd === undefined ? {} : { costUsd: outcome.costUsd }
  if (outcome?.type === 'done') {
    agentEnded(null)
    return { ...outcome, ...cost }
  }
  if (limit.aborted) throw tooLong()
  if (/sandbox (?:is )?required|sandbox required but unavailable/i.test(ended.stderr)) throw new WorkError('sandbox_unavailable', `${name}'s safety sandbox can't start on this computer, so it did not run. ${lastLine(ended.stderr)}`)
  const error = outcome?.error ?? (lastLine(ended.stderr) || `${name} exited with code ${ended.code} before it finished.`)
  const refused = agentEnded(error)
  const reason = refused?.reason ?? outcome?.reason ?? null
  const { reason: atLimit = null, ...more } = reason ? {} : limitFields(ending.limit ?? await limited(ended))
  signal.throwIfAborted()
  throw new WorkError(reason ?? atLimit, refused?.error ?? error, { ...cost, ...more })
}

function mayBuild(job, repo) {
  if (!repo) throw new WorkError('repo_missing', `Legan may not build in ${job.repository} on this computer. To allow it, run this in its folder there: ${ANYWHERE} repo add .`)
  if (!existsSync(repo.path)) throw new WorkError('repo_missing', `The folder of ${repo.key} is gone from this computer. In its new folder there, run: ${ANYWHERE} repo add .`)
}

async function step({ emit }, id, label, work) {
  const shown = { id: `legan-${id}`, label, detail: '' }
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

const buildFolder = ({ home, id }) => freshFolder(home.work, validFolder(id) ? id : 'run')
const costOf = ({ costUsd }) => costUsd === undefined ? {} : { costUsd }

export async function build(job, context) {
  const { agent, model, prompt, repo, blocked, signal, runAgent, agentEnded, limited, emit, onAgent, onDone, onBuilt, log, limitMs, contained } = context
  mayBuild(job, repo)
  const wanted = branchOf(job)
  const dir = buildFolder(context)
  log(`builds ${job.key}, attempt ${job.attempt}, in ${dir}`)
  const tools = toolFolders(repo.tools)
  const contain = blocked ? uncontained : contained
  const { base, start, place } = await step(context, 'ready', `Getting ${repo.key} ready`, async () => {
    const { base, start } = await startingPoint(repo, job.from, signal, log)
    const problem = await unsupported(repo.path, start)
    if (problem) throw new WorkError('repo_unsupported', problem)
    return { base, start, place: await checkout(repo, dir, start, wanted, { signal, contain, reads: tools }) }
  })

  onAgent()
  const outcome = await talk({ agent, model, prompt, place, base: start, reads: place.reads, signal, runAgent, agentEnded, limited, emit, limitMs })
  const cost = costOf(outcome)
  const question = questionOf(outcome.text)
  if (question) return { type: 'question', text: question, ...cost }

  onDone()
  const saved = await step(context, 'save', 'Saving the changes', () => commit(repo, job, place, { base, start }, wanted))
  if (!saved) throw new WorkError('no_changes', `${AGENTS[agent].name} finished without changing a file.${outcome.text ? ` It said: ${outcome.text.slice(0, 1000)}` : ''}`, cost)
  log(`saved ${job.key}, attempt ${job.attempt}, as ${saved.branch} (${saved.head.slice(0, 10)})`)
  const { action, key, attempt, repository } = job
  const built = { job: { action, key, attempt, repository }, base, ...saved, text: outcome.text, ...cost }
  onBuilt(built)
  return checked(built, place, context)
}

export async function checkAgain(built, context) {
  const { repo, blocked, signal, contained, log } = context
  mayBuild(built.job, repo)
  if (!await builtHere(repo.path, built.head)) throw new WorkError('commit_missing', `The commit of this build is no longer in ${repo.key} on this computer, so its checks can’t run.`, costOf(built))
  const dir = buildFolder(context)
  log(`checks ${built.job.key}, attempt ${built.job.attempt}, again in ${dir}`)
  const place = await step(context, 'again', 'Starting the checks again after a restart', () => checkout(repo, dir, built.head, built.branch, { signal, contain: blocked ? uncontained : contained, reads: toolFolders(repo.tools) }))
  return checked(built, place, context)
}

function whyNoChecks(blocked, restarts) {
  if (blocked) return `This computer can edit but can't run your checks. ${blocked}`
  return restarts > MAX_RESTARTS ? `Legan stopped or the computer restarted ${restarts} times before the checks were done, so Legan did not start them again.` : null
}

async function checked({ job: _job, text, costUsd, restarts = 0, ...saved }, place, { home, repo, blocked, signal, send, secrets = [], checkMs, contained, emit }) {
  const { dir } = place
  const skipped = whyNoChecks(blocked, restarts)
  const plainPaths = [[place.code, '.'], [join(dir, 'home'), '~'], [dir, '..'], [homedir(), '~']].flatMap(([path, short]) => [[path, short], [real(path), short]]).filter(([path]) => path).sort(([a], [b]) => b.length - a.length)
  const withoutPaths = text => plainPaths.reduce((clean, [path, short]) => clean.replaceAll(path, short), text)
  const checks = []
  if (!skipped && repo.checks.length) await place.showCommit(saved.head)
  for (const [index, { name, command, online = false }] of repo.checks.entries()) {
    if (skipped) {
      checks.push({ name, command, status: 'not_run', exitCode: null, durationMs: null, log: null, reason: skipped })
      continue
    }
    const file = join(dir, `out/check-${index + 1}.log`)
    await place.putBack(saved.head, { ignored: index === 0 })
    const sandbox = { folder: place.code, temp: place.temp, ownHome: place.ownHome, reads: place.reads, hidden: [home.home], online }
    const result = await step({ emit }, `check-${index + 1}`, `Running ${name}`, () => runCheck(contained(command, sandbox), { log: file, timeout: checkMs, signal, clean: text => withoutPaths(redact(text, secrets)) }))
    signal.throwIfAborted()
    const { needs, ...outcome } = result
    if (needs && !online) outcome.reason = onlineNote(repo, command)
    checks.push({ name, command, ...outcome, log: file })
  }
  const { files, patch, patchTruncated, redacted } = await evidenceOf(place, saved.base, saved.head, secrets)
  for (const check of checks) {
    const own = changedBy(check.command, files)
    if (own.length && !check.reason) check.reason = `The agent changed ${own.join(', ')}, which this check runs.`
    if (check.reason) check.reason = shortened(check.reason)
  }
  const sent = async path => path && (await send(basename(path), path)).fileId
  const evidence = { repository: repo.key, ...saved, files, patch: await sent(patch), patchTruncated, redacted, checks: [] }
  for (const check of checks) evidence.checks.push({ ...check, log: await sent(check.log) })
  return { type: 'done', text, files: [], evidence, ...costOf({ costUsd }) }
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
