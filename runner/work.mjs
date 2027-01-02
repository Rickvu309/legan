import { validIssueQuery } from './issues.mjs'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism, devNull, homedir } from 'node:os'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { AGENTS, questionOf } from './agents.mjs'
import { firstPart, lastPart } from './cut.mjs'
import { holds, namesOf, newTests, rulesOf, touchedBy } from './facts.mjs'
import { checkPullTarget, lookAtPull } from './deliver.mjs'
import { conflictTree, checkResolution, resolutionPrompt } from './conflicts.mjs'
import { trialMerges } from './fits.mjs'
import { findCode, startAsked } from './code-start.mjs'
import { dropUnfinished, keepUnfinished, unfinishedHere } from './unfinished.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { capture, runCheck, saveLog } from './checks.mjs'
import { branchOf, builtHere, fileReader, git, gitSaid, isBuildBranch, isWhole, keepBuilt, lastLine, settingsInEnv } from './git.mjs'
import { inOrder } from './files.mjs'
import { createEnding, limitFields } from './limits.mjs'
import { fetchRemoteRef, newestOnRemote } from './newest.mjs'
import { AGENT_HOME, TIDYING_MARK, TIDY_ENTRY, claimFolder, isFolder, isHeld, keepPackages, keptFor, noteKept, packageLists, removeTree, sweepAside } from './place.mjs'
import { EARLIER, discard, earlierPackages, versionsScript } from './earlier.mjs'
import { installOf, mayOpen, programFile, real, toolFolders } from './reach.mjs'
import { redact, shownError } from './redact.mjs'
import { allowOnline, defaultBranchOf, placeProblem, sharedRepoTools, unsupported } from './repos.mjs'
import { readSaid, splitReport, withPlaces } from './said.mjs'
import { NotArranged, uncontained } from './sandbox.mjs'
import { listsWithin } from './smallest.mjs'
import { forgetTried, keepOrder, keepPassed, needsOrder, triedOn } from './tried.mjs'
import { spentOf } from './tokens.mjs'
import { validTarget } from './pull-options.mjs'
import { ANYWHERE } from './command.mjs'
import { sharedInstallDoor } from './shared-network.mjs'

export const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
export const KEY = /^[a-z][a-z0-9]{0,15}-\d{1,9}$/i
const FETCH_MS = 5 * 60 * 1000
const READ_MS = 60 * 1000
const COMPARE_FETCH_MS = 30_000
const COMPARE_MS = 30_000
const MAX_COMPARED = 20
const MAX_PATCH = 5 * 1024 * 1024
const MAX_COPIES = 50
const MAX_NOTE = 2000
const MAX_SHOWN = 1200
const MAX_UNREAD = 50
const MAX_PATHS = 200
const MAX_LOG = 100 * 1024
const MAX_UPLOADS = 4
const CLAIM_STEP_MS = 250
export const LEGAN = { GIT_AUTHOR_NAME: 'Legan', GIT_AUTHOR_EMAIL: 'legan@localhost', GIT_COMMITTER_NAME: 'Legan', GIT_COMMITTER_EMAIL: 'legan@localhost' }
const MAX_RESTARTS = 3
const AHEAD_MS = 10_000
const CHANGES = { A: 'added', D: 'deleted', R: 'renamed' }

export class WorkError extends Error {
  constructor(reason, message, extra = {}) {
    super(message)
    this.reason = reason
    this.extra = extra
  }
}

const isShown = ({ install, shown }) =>
  Array.isArray(shown?.checks) && shown.checks.every(check => typeof check?.command === 'string' && typeof check.online === 'boolean')
  && (install ? shown.checks.length > 0 && typeof shown.install === 'string' : shown.checks.some(({ online }) => online))

const WITH_AGENT = new Set(['build', 'test'])
const ONTO_HEAD = /^[0-9a-f]{40}$/

export const hasAgent = job => WITH_AGENT.has(job.action)

const ontoProblem = job => {
  if (!Object.hasOwn(job, 'onto')) return false
  const { onto } = job
  return !onto || typeof onto !== 'object' || !Number.isSafeInteger(onto.number) || onto.number < 1 || !ONTO_HEAD.test(onto.head) || (onto.target !== undefined && !validTarget(onto.target)) || (onto.resolve !== undefined && onto.resolve !== true)
}

export function invalidJob(job) {
  if (job.action === 'issues') return validIssueQuery(job) ? null : 'Choose a GitHub repository and enter an issue number or words.'
  if (job.action === 'checks') {
    if (job.shared && job.online === false && job.install === false) {
      const valid = KEY.test(job.key) && typeof job.order === 'string' && Number.isInteger(job.attempt) && job.attempt > 0 && HASH.test(job.commit)
      return valid && typeof job.repository === 'string' && Array.isArray(job.shown?.checks) && job.shown.checks.every(check => typeof check?.command === 'string' && check.online === false) ? null : 'The work order names a check the runner cannot use.'
    }
    const forAttempt = KEY.test(job.key) && typeof job.order === 'string' && Number.isInteger(job.attempt) && job.attempt > 0 && HASH.test(job.commit) && typeof job.install === 'boolean' && isShown(job)
    const forTry = !job.order && !job.commit && job.install === true
    return typeof job.repository === 'string' && job.online === true && (forAttempt || forTry) ? null : 'This computer’s Legan runner doesn’t know this kind of check. It updates itself when it is idle, so try again later.'
  }
  if (job.action === 'compare') {
    const isOther = (key, one) => key !== one.key && job.results.some(other => other?.key === key)
    const namesOthers = one => one.with === undefined || (Array.isArray(one.with) && one.with.length < MAX_COMPARED && one.with.every(key => isOther(key, one)))
    const isAsked = one => KEY.test(one?.key) && Number.isInteger(one.attempt) && one.attempt > 0 && HASH.test(one.commit) && namesOthers(one)
    const sound = typeof job.repository === 'string' && Array.isArray(job.results) && job.results.length > 0 && job.results.length <= MAX_COMPARED && job.results.every(isAsked)
    return sound ? null : 'The comparison names something the runner cannot use.'
  }
  if (job.action === 'feedback') {
    const sound = KEY.test(job.key) && typeof job.order === 'string' && Number.isInteger(job.attempt) && job.attempt > 0 && typeof job.repository === 'string' && Number.isSafeInteger(job.pullRequest) && job.pullRequest >= 1
    return sound ? null : 'The work order names something the runner cannot use.'
  }
  if (ontoProblem(job)) return 'The work order names something the runner cannot use.'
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

const PRIVATE = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' }

export async function must(args, options, what) {
  const { ok, timedOut, stdout, stderr } = await git(args, options)
  options.signal?.throwIfAborted()
  if (ok) return options.raw ? stdout : stdout.trim()
  throw new Error(`${what}: ${timedOut ? 'it took too long' : redact(gitSaid(stderr)) || 'Git gave no reason'}`)
}

async function fetchBase(repo, signal, log, target) {
  const failed = branch => new WorkError('fetch_failed', `This computer couldn't get the latest ${branch} branch of ${repo.key}. Its remote can't be reached, or Git here isn't signed in to an account that can read it. Check that git fetch works in its folder, then try again.`)
  const noDefault = () => new WorkError('fetch_failed', `The remote ${repo.remote} of ${repo.key} has no default branch now. Set one on its Git server, then build again.`)
  const report = detail => log(`couldn't fetch ${repo.key}: ${detail}`)
  if (target) {
    const tracking = `refs/remotes/${repo.remote}/${target}`
    const { ok, timedOut, stderr } = await git(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, `+refs/heads/${target}:${tracking}`], { cwd: repo.path, timeout: FETCH_MS, signal })
    signal.throwIfAborted()
    if (!ok) {
      report(timedOut ? 'it took too long' : redact(stderr.trim()))
      throw failed(target)
    }
    const base = await must(['rev-parse', '--verify', `${tracking}^{commit}`], { cwd: repo.path, signal }, `Couldn't read the ${target} branch`)
    return { base, start: base, defaultBranch: target }
  }
  const fetched = await fetchRemoteRef(repo, 'HEAD', { signal, ms: FETCH_MS })
  if (!fetched.ok) {
    if (!fetched.timedOut && fetched.hasPackets && /couldn't find remote ref HEAD/i.test(fetched.stderr)) {
      report(`The remote ${repo.remote} has no default branch yet. Push a first commit to it.`)
      throw noDefault()
    }
    report(fetched.timedOut ? 'it took too long' : redact(fetched.stderr.trim()))
    throw failed(repo.defaultBranch)
  }
  if (!fetched.hasPackets) {
    const defaultBranch = await defaultBranchOf(repo.path, repo.remote, signal).catch(error => {
      signal.throwIfAborted()
      report(error.detail || error.message)
      if (error.detail !== undefined) throw failed(repo.defaultBranch)
      throw noDefault()
    })
    return fetchBase(repo, signal, log, defaultBranch)
  }
  const { commit, defaultBranch } = fetched
  if (!defaultBranch || !commit) {
    report(`The remote ${repo.remote} has no default branch yet. Push a first commit to it.`)
    throw noDefault()
  }
  const base = await must(['rev-parse', '--verify', `${commit}^{commit}`], { cwd: repo.path, signal }, `Couldn't read the ${defaultBranch} branch`)
  await git(['update-ref', `refs/remotes/${repo.remote}/${defaultBranch}`, base], { cwd: repo.path, signal })
  signal.throwIfAborted()
  return { base, start: base, defaultBranch }
}

const newestTip = (repo, signal, log) => alone(repo.path, () => fetchBase(repo, signal, log))

export function fetchAhead(repo, signal, log) {
  const tip = newestTip(repo, signal, log)
  tip.catch(() => {})
  return { tip, from: performance.now() }
}

async function pulledStart(repo, onto, tip, signal, log, from) {
  const seen = `refs/legan-pull/${onto.number}`
  const fetched = await git(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, `+refs/pull/${onto.number}/head:${seen}`], { cwd: repo.path, timeout: FETCH_MS, signal })
  signal.throwIfAborted()
  if (!fetched.ok) {
    log(`couldn't fetch pull request #${onto.number} of ${repo.key}: ${fetched.timedOut ? 'it took too long' : redact(fetched.stderr.trim())}`)
    throw new WorkError('fetch_failed', `This computer couldn't get pull request #${onto.number} of ${repo.key}. Its remote can't be reached, or Git here isn't signed in to an account that can read it. Check that git fetch works in its folder, then try again.`)
  }
  try {
    const head = (await must(['rev-parse', '--verify', `${seen}^{commit}`], { cwd: repo.path, signal }, `Couldn't read pull request #${onto.number}`)).toLowerCase()
    if (head !== onto.head) throw new WorkError('pull_request_moved', `Pull request #${onto.number} got new commits. Check GitHub and build again.`)
    const resolution = onto.resolve && await conflictTree(repo.path, head, tip.base, signal)
    const base = resolution ? tip.base : await must(['merge-base', head, tip.base], { cwd: repo.path, signal }, `Couldn't find where pull request #${onto.number} meets ${tip.defaultBranch}`)
    const tree = resolution ? resolution.tree : await must(['rev-parse', '--verify', `${head}^{tree}`], { cwd: repo.path, signal }, `Couldn't read pull request #${onto.number}`)
    const start = await must(['commit-tree', tree, '-p', base, '-m', `Pull request #${onto.number}`], { cwd: repo.path, signal, env: LEGAN }, `Couldn't start from pull request #${onto.number}`)
    if (!from) await keepUnfinished(repo.path, `legan/${String(onto.key).toLowerCase()}-onto-${onto.attempt}`, start)
    return { base, start: from || start, defaultBranch: tip.defaultBranch, resolution, merged: resolution && start }
  } finally {
    await git(['update-ref', '-d', seen], { cwd: repo.path })
  }
}

async function startingPoint(repo, from, signal, log, unfinished = false, onto = null, context, knownTip = null) {
  return alone(repo.path, async () => {
    const tip = knownTip ?? await fetchBase(repo, signal, log)
    if (onto?.resolve) await checkPullTarget(onto, tip.defaultBranch, context)
    if (onto && !from) {
      const target = onto.target && onto.target !== tip.defaultBranch ? await fetchBase(repo, signal, log, onto.target) : tip
      return { ...await pulledStart(repo, onto, target, signal, log), defaultBranch: tip.defaultBranch }
    }
    if (!from) return tip
    if (!await builtHere(repo.path, from) && !(unfinished && await unfinishedHere(repo.path, from))) throw new WorkError('commit_missing', `The earlier attempt this one builds on is not in ${repo.key} on this computer.`)
    const base = await must(['rev-parse', '--verify', `${from}^1^{commit}`], { cwd: repo.path, signal }, 'Couldn’t find where the earlier attempt started')
    if (onto?.resolve) return pulledStart(repo, onto, { ...tip, base }, signal, log, from)
    return { base, start: from, defaultBranch: tip.defaultBranch }
  })
}

const SHOW = `rm -rf .git && git init -q --template= --object-format="$FORMAT" . && printf '%s\\n' "$OWN/objects" > .git/objects/info/alternates && cp "$OWN/shallow" .git/shallow &&
git symbolic-ref HEAD "refs/heads/$BRANCH" && git update-ref "refs/heads/$BRANCH" "$AT" && git read-tree "$AT" && { git update-index -q --refresh || :; }`
const PUT_BACK = 'git read-tree "$AT" && git checkout-index -a -f && { git update-index -q --refresh || :; } && git clean -ffdq $CLEAN && git checkout-index -a -f'
const COPY = process.platform === 'darwin' ? 'cp -Rpc' : 'cp -a --reflink=auto'
const KEEP = `rm -rf .git && ${COPY} ./. "$TO/code" && ${COPY} "$FROM_HOME/." "$TO/home" && cd "$TO/code" && GIT_WORK_TREE="$TO/code" git ls-files -z | xargs -0 rm -f --`
const GIVE = `${COPY} "$FROM/code/." . && ${COPY} "$FROM/home/." "$TO_HOME"`
const SEED = `{ [ -z "$PACKAGES" ] || ${COPY} "$FROM/code/." .; } && ${COPY} "$FROM/home/." "$TO_HOME" && { [ ! -d "$FROM/temp" ] || ${COPY} "$FROM/temp/." "$TO_TEMP"; }`
const GIVE_AGENT = `mkdir -p "$INTO/.cache" && ${COPY} "$FROM/home/." "$INTO"`
const ASIDE = `${COPY} ./. "$TO_CODE" && ${COPY} "$FROM_HOME/." "$TO_HOME"`
const MOST_COPIED = 1024 ** 3

async function copyCommits(objects, own, commits, signal) {
  const only = [...new Set(commits)]
  const input = [...only.map(commit => `--shallow ${commit}`), ...only, ''].join('\n')
  const env = { ...PRIVATE, GIT_DIR: own, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) }
  await must(['pack-objects', '-q', '--revs', join(own, 'objects/pack/pack')], { cwd: own, env, input, timeout: FETCH_MS, signal }, 'Couldn’t copy the repository')
  writeFileSync(join(own, 'shallow'), `${only.toSorted().join('\n')}\n`)
}

export async function openPlace(repo, dir, branch, { signal, contain, reads: tools = [] }) {
  const ask = (...args) => must(['rev-parse', '--path-format=absolute', ...args], { cwd: repo.path, signal }, 'Couldn’t read the repository')
  const [objects, format] = await Promise.all([ask('--git-path', 'objects'), ask('--show-object-format')])
  const [code, own, temp, ownHome] = ['code', 'git', 'tmp', 'home'].map(name => join(dir, name))
  const reads = [join(own, 'objects'), ...tools]
  const env = { ...PRIVATE, GIT_DIR: own, GIT_WORK_TREE: code }
  const mine = (args, what = 'Couldn’t prepare the build folder', more = {}) => must(args, { cwd: own, raw: more.raw, env: { ...env, ...more.env }, timeout: FETCH_MS, signal, ...(more.input !== undefined && { input: more.input }) }, what)

  async function inside(script, given, what = 'Couldn’t prepare the build folder', { alsoReads = [], alsoWrites = [] } = {}) {
    if (![code, temp, ownHome].every(isFolder)) throw new Error(`${what}: a command replaced the build folder`)
    const place = { folder: code, temp, ownHome, reads: [...reads, ...alsoReads], writes: [own, ...alsoWrites], env: { ...settingsInEnv, ...PRIVATE, LC_ALL: 'C', ...given } }
    const { ok, stdout, stderr, timedOut } = await capture(contain(script, place), { timeout: FETCH_MS, signal })
    signal.throwIfAborted()
    if (ok) return stdout.trim()
    throw new Error(`${what}: ${timedOut ? 'it took too long' : redact(gitSaid(stderr)).replaceAll(dir, '') || 'Git gave no reason'}`)
  }
  const shown = at => ({ FORMAT: format, OWN: own, BRANCH: branch, AT: at })
  const showCommit = at => inside(SHOW, shown(at))
  const putBack = (at, { ignored }) => inside(PUT_BACK, { ...env, AT: at, CLEAN: ignored ? '-x' : '' })
  const layOut = (at, { ignored }) => inside(`${PUT_BACK} && unset GIT_DIR GIT_WORK_TREE && ${SHOW}`, { ...env, ...shown(at), CLEAN: ignored ? '-x' : '' })
  const saveFiles = async () => {
    await inside('git add -A', env, 'Couldn’t save the changes')
    return mine(['write-tree'], 'Couldn’t save the changes')
  }

  const keepInstalled = to => inside(KEEP, { ...env, TO: to, FROM_HOME: ownHome }, 'Couldn’t keep the installed packages', { alsoReads: [ownHome], alsoWrites: [join(to, 'code'), join(to, 'home')] })
  const seed = (from, { packages }) => inside(SEED, { FROM: from, TO_HOME: ownHome, TO_TEMP: temp, PACKAGES: packages ? '1' : '' }, 'Couldn’t copy the packages from an earlier install', { alsoReads: [from], alsoWrites: [ownHome, temp] })
  const versions = script => inside(script, {}, 'Couldn’t see which tools are installed')
  const givePackages = from => inside(GIVE, { FROM: from, TO_HOME: ownHome }, 'Couldn’t copy the installed packages', { alsoReads: [from], alsoWrites: [ownHome] })
  const giveAgentHome = async (from, agent) => {
    const into = join(agent === 'codex' ? temp : join(code, '.git'), AGENT_HOME)
    await inside(GIVE_AGENT, { FROM: from, INTO: into }, 'Couldn’t copy the installed packages', { alsoReads: [from], alsoWrites: [temp] })
    return into
  }
  const withFiles = async (onto, of, paths) => {
    const scratch = { env: { GIT_INDEX_FILE: join(dir, 'out/index') } }
    const what = 'Couldn’t prepare the code from before'
    const entries = new Map((await mine(['ls-tree', '-r', '-z', of], what)).split('\0').filter(Boolean).map(line => {
      const [facts, path] = line.split(/\t([\s\S]*)/, 2)
      const [mode, , id] = facts.split(' ')
      return [path, `${mode},${id},${path}`]
    }))
    await mine(['read-tree', onto], what, scratch)
    const wanted = paths.map(path => entries.get(path)).filter(Boolean)
    for (let at = 0; at < wanted.length; at += MAX_PATHS) await mine(['update-index', '--add', '--replace', ...wanted.slice(at, at + MAX_PATHS).flatMap(entry => ['--cacheinfo', entry])], what, scratch)
    const tree = await mine(['write-tree'], what, scratch)
    return mine(['commit-tree', tree, '-p', onto, '-m', 'The code from before with the tests of this change'], what, { env: LEGAN })
  }
  const setAside = folders => {
    const aside = mkdtempSync(join(dir, 'aside-'))
    for (const folder of folders) {
      renameSync(folder, join(aside, basename(folder)))
      mkdirSync(folder)
    }
    return aside
  }

  return { dir, code, own, temp, ownHome, objects, format, env, mine, inside, reads, showCommit, putBack, layOut, saveFiles, keepInstalled, seed, versions, givePackages, giveAgentHome, withFiles, setAside }
}

export async function checkout(repo, dir, { base, start, earlier }, branch, options) {
  const place = await openPlace(repo, dir, branch, options)
  const { code, own, temp, ownHome, objects, format } = place
  const { signal } = options
  for (const folder of [code, temp, ownHome, join(dir, 'out')]) mkdirSync(folder)
  await must(['init', '-q', '--bare', '--template=', `--object-format=${format}`, own], { env: PRIVATE, signal }, 'Couldn’t prepare the build folder')
  await copyCommits(objects, own, [base, start, ...(earlier ? [earlier] : [])], signal)
  mkdirSync(join(own, 'info'), { recursive: true })
  writeFileSync(join(own, 'info/attributes'), '* !diff\n')
  await place.layOut(start, { ignored: true })
  return place
}

async function checkoutLastSeen(repo, dir, branch, { kept, agent, ...options }) {
  const { ok, stdout } = await git(['rev-parse', '--verify', '--quiet', `refs/remotes/${repo.remote}/${repo.defaultBranch}^{commit}`], { cwd: repo.path, signal: options.signal })
  if (!ok) return null
  const commit = stdout.trim()
  const lay = async () => {
    const place = await checkout(repo, dir, { base: commit, start: commit }, branch, options)
    if (!kept || !keptFor(kept, dir, { commit, install: repo.install })) return place
    await place.givePackages(kept)
    await place.putBack(commit, { ignored: false })
    place.laid = { kept, agentHome: await place.giveAgentHome(kept, agent) }
    return place
  }
  return { commit, place: await lay().catch(() => null) }
}

async function checkoutOr(early, repo, dir, from, branch, options) {
  if (early?.place && early.commit === from.base && early.commit === from.start) return early.place
  if (early) for (const name of ['code', 'git', 'tmp', 'home', 'out']) await removeTree(join(dir, name))
  return checkout(repo, dir, from, branch, options)
}

export async function identity(repo) {
  const [name, email] = await Promise.all(['user.name', 'user.email'].map(key => must(['config', '--get', key], { cwd: repo.path }, 'Git has no name and email for this repository')))
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }
}

async function newBranch(repo, branch, head, held = false) {
  const none = '0'.repeat(head.length)
  for (let copy = 1; copy <= MAX_COPIES; copy++) {
    const name = copy === 1 ? branch : `${branch}-${copy}`
    const { ok, stderr } = await git(['update-ref', `refs/heads/${name}`, head, none], { cwd: repo.path })
    if (ok) {
      await (held ? keepBuilt(repo.path, name, head) : alone(repo.path, () => keepBuilt(repo.path, name, head)))
      return name
    }
    if (!/already exists/.test(stderr)) throw new Error(`Couldn't make the branch ${name}: ${gitSaid(stderr)}`)
  }
  throw new Error(`Couldn't make the branch ${branch}: too many copies of it exist.`)
}

async function commit(repo, job, { mine, own, saveFiles, inside }, { base, start, resolution }, branch, code) {
  if (resolution && await inside('git ls-files -u', {})) throw new WorkError('patch_refused', 'Unmerged files remain. Resolve them before review.')
  const tree = await saveFiles()
  if (resolution) await checkResolution(resolution, tree, mine)
  const staged = await mine(['ls-files', '-s'])
  const nested = staged.split('\n').find(line => line.startsWith('160000 '))
  if (nested) throw new WorkError('patch_refused', `The agent left another Git repository inside the work, in ${nested.split('\t')[1]}, so Legan can’t save it as a commit.`)
  const treeOf = commit => mine(['rev-parse', `${commit}^{tree}`])
  const unchanged = !job.code?.unfinished && tree === await treeOf(start)
  const empty = tree === await treeOf(base)
  if (resolution) resolution.empty = empty
  if ((!resolution && empty) || (unchanged && !(job.from && job.acceptUnchanged === true))) return null
  const place = `${job.key}, attempt ${job.attempt}`
  const subject = typeof job.title === 'string' && job.title.replace(/\s+/g, ' ').trim()
  const head = await mine(['commit-tree', tree, '-p', base, ...(subject ? ['-m', subject] : []), '-m', place], 'Couldn’t save the changes', { env: code ? LEGAN : await identity(repo) })
  await mine(['update-ref', 'refs/heads/out', head], 'Couldn’t save the changes')
  await must(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', own, 'refs/heads/out'], { cwd: repo.path, timeout: FETCH_MS }, 'Couldn’t save the changes')
  const saved = await newBranch(repo, branch, head)
  code?.keep(head)
  return { head, branch: saved, ...(unchanged && { unchanged }) }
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

const textId = (mode, id) => mode.startsWith('100') ? id : null

function changesFrom(raw) {
  const parts = raw.split('\0')
  const statuses = []
  const texts = []
  for (let i = 0; i < parts.length - 1;) {
    const [, modeBefore, modeAfter, before, after, letter] = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(parts[i++])
    statuses.push(letter, ...parts.slice(i, i += letter === 'R' ? 2 : 1))
    texts.push({ before: textId(modeBefore, before), after: textId(modeAfter, after) })
  }
  return { statuses: statuses.map(part => `${part}\0`).join(''), texts }
}

async function evidenceOf({ mine, env, own, dir }, base, head, secrets, name = 'changes') {
  const range = ['diff-tree', '-r', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none']
  const [raw, counts] = await Promise.all([mine([...range, '-z', '--raw', '--no-abbrev', base, head]), mine([...range, '-z', '--numstat', base, head])])
  const { statuses, texts } = changesFrom(raw)
  const files = parseChanges(statuses, counts)
  const textsOf = new Map(files.map((file, i) => [file, texts[i]]))
  const { ok, tooLong, stdout, stderr } = await git([...range, '-p', '--no-color', '--full-index', base, head], { cwd: own, env, timeout: FETCH_MS })
  if (!ok && !tooLong) throw new Error(`Couldn’t show the changes: ${redact(gitSaid(stderr)) || 'Git gave no reason'}`)
  const shown = redact(stdout, secrets)
  const patchTruncated = tooLong || shown.length > MAX_PATCH
  const patch = join(dir, `out/${name}.patch`)
  writeFileSync(patch, tooLong || shown.length > MAX_PATCH ? shown.slice(0, shown.lastIndexOf('\n', MAX_PATCH) + 1) : shown, { mode: 0o600 })
  return { files, textsOf, patch, patchTruncated, redacted: shown !== stdout }
}

async function sinceOf({ earlier, head }, place, { secrets = [] }) {
  if (!earlier) return null
  const { files, patch, patchTruncated } = await evidenceOf(place, earlier, head, secrets, 'since')
  return { patch, files: files.length, ...(patchTruncated && { cut: true }) }
}

const SCRIPTS = /\b(?:npm|npx|pnpm|pnpx|yarn|bun|bunx)\b/

function changedBy(command, files) {
  const scripts = SCRIPTS.test(command)
  const runs = name => command.includes(name) || holds(command, name) || (scripts && basename(name) === 'package.json')
  return files.filter(file => namesOf(file).some(runs)).map(({ path, from }) => from ? `${path} (renamed from ${from})` : path)
}

const isShort = note => note.length <= MAX_NOTE
export function shortened(note, secrets) {
  const hidden = redact(note, secrets)
  return isShort(hidden) ? hidden : `${firstPart(hidden, MAX_NOTE - 1)}…`
}

function onlineNote(repo, command) {
  const note = `This check needs the internet, and checks run without it. To allow it, run on that computer: ${allowOnline(repo, command)}`
  return isShort(note) ? note : `This check needs the internet, and checks run without it. To allow it, add ${repo.key} again on that computer, with --online-check in front of this check. To see the checks it has now, run there: ${ANYWHERE} repo list`
}

const reportOf = text => splitReport(text).report

export async function talk({ agent, model, prompt, place, base, reads, names, packages, signal, secrets, runAgent, agentEnded, limited, onLimits, emit, onSpent, limitMs, log }) {
  const { name, parser, saidAtLast } = AGENTS[agent]
  const parse = parser({ cwd: place.code, streams: [], model, secrets })
  const shownWords = words => shownError(words, { secrets })
  const limit = AbortSignal.timeout(limitMs)
  const ending = createEnding(onLimits)
  const onLine = line => {
    for (const event of parse(line)) {
      if (ending.take(event)) {
        if (event === ending.outcome) onSpent(event)
        continue
      }
      if (event.type !== 'text') emit(event.type === 'started' && !event.model && model ? { ...event, model } : event)
      else if (reportOf(event.text)) emit({ ...event, text: reportOf(event.text) })
    }
  }
  const tooLong = () => new WorkError('timed_out', `${name} was still working after ${Math.round(limitMs / 60000)} minutes, so Legan stopped it. What it wrote is kept on this computer.`)
  let ended
  try {
    ended = await runAgent({ agent, model, prompt, cwd: place.code, base, reads, names, packages, temp: place.temp, signal: AbortSignal.any([signal, limit]), secrets, onLine, onStderr: () => {} })
  } catch (error) {
    signal.throwIfAborted()
    if (limit.aborted) throw tooLong()
    throw error
  }
  stillRuns(ended.left, place, { log })
  signal.throwIfAborted()
  const { outcome } = ending
  const cost = spentOf(outcome ?? {})
  if (outcome?.type === 'done') {
    agentEnded(null)
    return { ...outcome, ...cost }
  }
  if (limit.aborted) throw tooLong()
  if (/sandbox (?:is )?required|sandbox required but unavailable/i.test(ended.stderr)) throw new WorkError('sandbox_unavailable', `${name}'s safety sandbox can't start on this computer, so it did not run. ${shownWords(lastLine(ended.stderr))}`)
  const error = outcome?.error ?? (lastLine(ended.stderr) || `${name} exited with code ${ended.code} before it finished.`)
  const refused = agentEnded(error)
  const reason = refused?.reason ?? outcome?.reason ?? null
  const { reason: atLimit = null, ...more } = reason ? {} : limitFields(ending.limit ?? await limited(ended))
  signal.throwIfAborted()
  throw new WorkError(reason ?? atLimit, refused?.error ?? (saidAtLast && outcome ? error : shownWords(error)), { ...cost, ...more, ...(refused?.limit && { limit: refused.limit }) })
}

export async function mayBuild(job, { repo, repos, codex, secrets, shared, sharedProgram, blocked }, withCodex = false) {
  if (!repo) throw new WorkError('repo_missing', `Legan may not build in ${job.repository} on this computer. To allow it, run this in its folder there: ${ANYWHERE} repo add .`)
  if (!existsSync(repo.path)) throw new WorkError('repo_missing', `The folder of ${repo.key} is gone from this computer. In its new folder there, run: ${ANYWHERE} repo add .`)
  if (shared) {
    if (blocked) throw new WorkError('shared_sandbox', 'A shared computer needs a working safety sandbox.')
    return sharedRepoTools(repo, repos, sharedProgram ? [...installOf(sharedProgram), programFile(sharedProgram), process.execPath].filter(Boolean) : [])
  }
  const misplaced = await placeProblem(repo, repos, { codex: withCodex ? codex : null, secrets })
  if (misplaced) throw new WorkError('repo_unsupported', misplaced)
}

const passed = result => result.status === 'passed'

export async function step({ emit }, id, label, work, okOf = () => true) {
  const shown = { id: `legan-${id}`, label, detail: '' }
  emit({ type: 'step', tool: 'Legan', ...shown })
  try {
    const result = await work()
    emit({ type: 'stepDone', ok: okOf(result), ...shown })
    return result
  } catch (error) {
    emit({ type: 'stepDone', ok: false, ...shown })
    throw error
  }
}

function saidIn(text, { log, secrets }) {
  const { report, list } = splitReport(text)
  if (list === null) return { report }
  try {
    return { report, said: readSaid(list, secrets) }
  } catch (error) {
    log(`couldn't read the agent's list: ${error instanceof SyntaxError ? 'it is not JSON' : error.message}`)
    return { report }
  }
}

function cleaner({ dir, code }, secrets) {
  const paths = [[code, '.'], [join(dir, 'home'), '~'], [dir, '..'], [homedir(), '~']].flatMap(([path, short]) => [[path, short], [real(path), short]]).filter(([path]) => path).sort(([a], [b]) => b.length - a.length)
  return text => paths.reduce((clean, [path, short]) => clean.replaceAll(path, short), redact(text, secrets))
}

const sandboxOf = ({ code, temp, ownHome, reads }, { home, repo }, online) => ({ folder: code, temp, ownHome, reads, hidden: [home.home], names: repo.env, online })

export const notSaved = code => `Its log could not be saved on the computer (${code}).`

const shownEnd = text => text.length <= MAX_SHOWN ? text : `…${lastPart(text, MAX_SHOWN).replace(/^[^\n]*\n/, '\n')}`

const endOf = log => shownEnd(readFileSync(log, 'utf8').trim()) || 'It printed nothing.'

function stillRuns(left, place, { log }) {
  if (!left) return
  place.gone = STILL_RUNS
  log(`${left} of the processes that this build started could not be ended.`)
}

async function refusalOf(work) {
  try {
    await work()
    return null
  } catch (error) {
    if (!(error instanceof NotArranged)) throw error
    return error.message
  }
}

export async function commandRun(command, log, place, online, context, timeout = context.checkMs) {
  const { signal, contained, secrets = [], onKept, runCommand = runCheck } = context
  let start
  try {
    start = contained(command, sandboxOf(place, context, online))
  } catch (error) {
    if (!(error instanceof NotArranged)) throw error
    const message = `${error.message}\n`
    saveLog(log, typeof log === 'function' ? cleaner(place, secrets)(message) : message)
    return { status: 'not_run', exitCode: null, durationMs: null, reason: error.message, needs: false, unsaved: null, noSandbox: false }
  }
  const { left, ...ended } = await runCommand(start, { log, timeout, signal, secrets, clean: cleaner(place, secrets), onKept, receipts: context.home.ends })
  stillRuns(left, place, context)
  return ended
}

async function earlierFor(job, commit, place, context, defaultBranch = context.repo.defaultBranch) {
  const { repo, home, signal, log } = context
  try {
    const versions = await place.versions(versionsScript(repo.install))
    return await earlierPackages({ root: home.work, repo, commit, defaultBranch, starter: context.shared, lender: job.proxy ? job.account ?? 'lent' : null, versions, signal, log })
  } catch (error) {
    signal.throwIfAborted()
    log(`couldn't look for packages from an earlier install: ${error.message}`)
    return null
  }
}

async function installed(commit, place, kept, context, earlier) {
  const { repo, signal } = context
  const log = join(place.dir, 'out/install.log')
  await place.layOut(commit, { ignored: true })
  const run = async () => {
    if (!context.shared) return commandRun(repo.install, log, place, true, context)
    const door = await sharedInstallDoor(place.temp)
    try {
      const contain = (command, options) => context.contained(`${door.start}exec /bin/sh -c "$1"`, { ...options, words: [command], env: door.env })
      return await commandRun(repo.install, log, place, false, { ...context, contained: contain })
    } finally { door.close() }
  }
  let since = Date.now()
  const clean = async () => {
    since = Date.now()
    await removeTree(place.setAside([place.code, place.temp, place.ownHome]))
    await place.layOut(commit, { ignored: true })
    return run()
  }
  const onEarlier = async () => {
    let started = null
    const seeded = await earlier?.latest?.(async (from, note) => {
      started = note.since
      await place.seed(from, { packages: earlier.onTop })
      await place.putBack(commit, { ignored: false })
      return true
    })
    if (started === null) return run()
    signal.throwIfAborted()
    if (!seeded) return clean()
    since = started
    const first = await run()
    return first.status === 'failed' && !place.gone ? clean() : first
  }
  const { needs: _needs, noSandbox: _noSandbox, unsaved, ...outcome } = await step(context, 'install', 'Installing the packages', onEarlier, passed)
  signal.throwIfAborted()
  const answer = { name: 'Install', command: repo.install, ...outcome, log: unsaved ? null : log, ...(unsaved && { reason: notSaved(unsaved) }) }
  if (outcome.status !== 'passed') return answer
  await place.putBack(commit, { ignored: false })
  await step(context, 'keep', 'Keeping a copy of the packages', async () => {
    await keepPackages(place, kept, { commit, install: repo.install })
    if (!place.gone) await earlier?.keep({ kept, place: place.dir, since })
    await removeTree(join(kept, 'temp'))
  })
  await place.showCommit(commit)
  await removeTree(place.setAside([place.temp, place.ownHome]))
  return answer
}

async function install(commit, place, kept, context, without = 'no agent started', earlier = null) {
  const { repo, checkMs, secrets = [] } = context
  const answer = await installed(commit, place, kept, context, earlier)
  const { status, exitCode, log, reason } = answer
  if (status !== 'passed') {
    const how = status === 'timed_out' ? `was still running after ${Math.round(checkMs / 1000)} seconds` : status === 'not_run' ? 'could not start' : `ended with code ${exitCode}`
    throw new WorkError('install_failed', `The install command ${how}, so ${without}. The command: ${redact(repo.install, secrets)}\n\n${log ? endOf(log) : reason}`)
  }
  return answer
}

function endOnly({ log, reason, ...result }) {
  if (result.status === 'passed') return { ...result, log: null }
  if (!log) return { ...result, log, reason }
  try {
    writeFileSync(log, endOf(log))
    return { ...result, log }
  } catch (error) {
    return { ...result, log: null, reason: notSaved(error.code ?? error.name) }
  }
}

export async function packagesFor(job, base, place, kept, context, start = job.from ?? base, defaultBranch) {
  if (!kept) return null
  if (place.laid?.kept === kept) return kept
  const copy = () => step(context, 'packages', 'Copying the installed packages', async () => {
    await place.givePackages(kept)
    await place.putBack(start, { ignored: false })
  })
  const note = { commit: base, install: context.repo.install }
  if (keptFor(kept, place.dir, note)) {
    await copy()
    return kept
  }
  const earlier = await earlierFor(job, base, place, context, defaultBranch)
  if (await earlier?.same(kept)) {
    noteKept(kept, place.dir, note)
    await copy()
    return kept
  }
  await install(base, place, kept, context, undefined, earlier)
  if (start !== base) await place.layOut(start, { ignored: false })
  return kept
}

export function openedTools({ key, tools = [] }, log) {
  for (const folder of tools) if (real(folder) && !mayOpen(folder)) log(`left ${folder} closed to ${key}: it holds, or is inside, Legan's own folder or your saved sign-ins. Add the repository again with another --tools folder.`)
  return toolFolders(tools)
}

async function withStart(job, prompt, dir, context) {
  const { repo, signal, log } = context
  const { code, prompt: promptFor } = startAsked(job, prompt)
  if (context.sharedCode) {
    if (job.from) context.sharedCode.require(job.from)
    if (code) {
      context.sharedCode.require(code.commit)
      await context.checkAccess?.()
      if (!await (code.unfinished ? unfinishedHere : builtHere)(repo.path, code.commit) || !await isWhole(repo.path, code.commit)) throw new WorkError('commit_missing', 'The earlier code is no longer on this shared computer.')
      context.emit({ type: 'code', how: 'commit', from: 'here' })
      return { job: { ...job, from: code.commit }, prompt: promptFor(code.commit) }
    }
    if (job.from) await context.checkAccess?.()
  }
  if (!code) return { job, prompt }
  const branch = branchOf({ key: job.key, attempt: code.attempt, branch: code.branch })
  const keep = finish => alone(repo.path, async () => {
    signal.throwIfAborted()
    await finish()
    const name = code.unfinished ? () => keepUnfinished(repo.path, branch, code.commit) : async () => { if (!await builtHere(repo.path, code.commit)) await newBranch(repo, branch, code.commit, true) }
    await name().catch(error => { throw new ProxyFailure('code_not_kept', error.message, { cause: error }) })
  })
  let tip = null
  const from = await findCode(code, { repo, dir, tip: async () => (tip = await newestTip(repo, signal, log)).base, context, step, keep })
  if (!from && code.unfinished && job.onto) throw new WorkError('unfinished_not_here', 'The unfinished code didn’t come, so this build didn’t start.')
  if (!from && job.onto?.resolve) throw new WorkError('commit_missing', 'The earlier resolution couldn’t reach this computer. Restore it or start fresh.')
  return { job: { ...job, from }, prompt: promptFor(from), tip }
}

async function claimWithStep(asked, context, showAfterMs = CLAIM_STEP_MS) {
  let shown = false
  const shownStep = { id: 'legan-wait', label: 'Waiting for the last attempt to finish', detail: '' }
  const timer = setTimeout(() => {
    shown = true
    context.emit({ type: 'step', tool: 'Legan', ...shownStep })
  }, showAfterMs)
  timer.unref()
  try {
    const claimed = await claimFolder(asked, context)
    clearTimeout(timer)
    if (shown) context.emit({ type: 'stepDone', ok: true, ...shownStep })
    return claimed
  } catch (error) {
    clearTimeout(timer)
    if (shown) context.emit({ type: 'stepDone', ok: false, ...shownStep })
    throw error
  }
}

export async function build(asked, context) {
  const { agent, model, repo, blocked, signal, runAgent, agentEnded, limited, onLimits, emit, onAgent, onSpent, onDone, onBuilt, onEnded = left => left.release(), log, limitMs, contained, secrets = [] } = context
  const sharedTools = await mayBuild(asked, context, agent === 'codex' && !asked.proxy?.address)
  const wanted = branchOf(asked)
  const { dir, kept, leave, release } = await claimWithStep(asked, context)
  let saved = null
  let finished = false
  try {
    log(`builds ${asked.key}, attempt ${asked.attempt}, in ${dir}`)
    const { job, prompt, tip } = await withStart(asked, context.prompt, dir, context)
    const ahead = context.ahead && performance.now() - context.ahead.from < AHEAD_MS ? context.ahead.tip : null
    const tools = sharedTools ?? openedTools(repo, log)
    const contain = blocked ? uncontained : contained
    const { base, start, defaultBranch, place, resolution } = await step(context, 'ready', `Getting ${repo.key} ready`, async () => {
      const onto = job.onto && { ...job.onto, key: job.key, attempt: job.attempt }
      const looking = onto && !onto.resolve && lookAtPull(onto, context)
      const stopIfEnded = async () => {
        const ended = await looking
        if (ended) throw ended
      }
      const options = { signal, contain, reads: tools }
      const early = ahead && !job.from ? checkoutLastSeen(repo, dir, wanted, { ...options, kept, agent }) : null
      try {
        const { base, start, defaultBranch, resolution, merged } = await startingPoint(repo, job.from, signal, log, job.code?.unfinished, onto, context, tip ?? await ahead).catch(async error => {
          if (error.reason === 'pull_request_moved') await stopIfEnded()
          throw error
        })
        const problem = await unsupported(repo.path, start)
        if (problem) throw new WorkError('repo_unsupported', problem)
        const place = await checkoutOr(await early, repo, dir, { base, start, earlier: merged }, wanted, options)
        await stopIfEnded()
        return { base, start, defaultBranch, resolution, place }
      } finally {
        await early
      }
    })
    const packages = await packagesFor(job, base, place, kept, context, start, defaultBranch)
    const agentHome = packages && (place.laid?.agentHome ?? await place.giveAgentHome(packages, agent))

    onAgent({ dir, base, start, branch: wanted })
    place.used = true
    const outcome = await talk({ agent, model, prompt: resolution ? resolutionPrompt(prompt, resolution.files, job.onto.number, base) : prompt, place, base: start, reads: place.reads, names: repo.env, packages: agentHome, signal, secrets, runAgent, agentEnded, limited, onLimits, emit, onSpent, limitMs, log })
    const cost = spentOf(outcome)
    const { report, said } = saidIn(outcome.text, context)
    const question = questionOf(report)
    if (question) return { type: 'question', text: question, ...cost }

    onDone()
    saved = await step(context, 'save', 'Saving the changes', async () => {
      await context.checkAccess?.()
      return commit(repo, job, place, { base, start, resolution }, wanted, context.sharedCode)
    })
    if (!saved) throw new WorkError('no_changes', `${AGENTS[agent].name} finished without changing a file.${report ? ` It said: ${firstPart(redact(report, secrets), 1000)}` : ''}`, cost)
    if (resolution) {
      const files = [...resolution.files.values()]
      const sides = files.map(({ result, pull, target }) => result === target ? 'target' : result === pull ? 'pull' : 'both')
      const versions = files.map(({ pull, target, result }) => ({ pull, target, result }))
      const shown = JSON.stringify(versions, (_, value) => typeof value === 'string' ? redact(value, secrets) : value)
      if (Buffer.byteLength(shown) > 5_000_000) throw new WorkError('patch_refused', 'The conflicted files are too large to review together. Resolve them in Git.')
      const path = join(place.dir, 'out/versions.json')
      writeFileSync(path, shown, { mode: 0o600 })
      saved.resolution = { versions: (await context.send('versions.json', path)).fileId, target: job.onto.target ?? defaultBranch, sides, empty: resolution.empty }
      if (shown !== JSON.stringify(versions)) saved.redacted = true
    }
    log(`saved ${job.key}, attempt ${job.attempt}, as ${saved.branch} (${saved.head.slice(0, 10)})`)
    const { action, order, key, attempt, repository } = job
    const followed = start !== base && !saved.unchanged && (!job.code?.unfinished || job.onto)
    if (followed) context.sharedCode?.keep(start)
    const built = { job: { action, order, key, attempt, repository, ...(asked.shared && { shared: asked.shared }) }, base, defaultBranch, ...saved, ...(resolution && { conflicts: [...resolution.files.keys()] }), ...(followed && { earlier: start }), text: report, ...(said && { said }), ...cost }
    onBuilt(built)
    const result = await checked(built, place, packages, context)
    if (job.from && job.code?.unfinished) await dropUnfinished(repo.path, job.from)
    if (built.earlier) await dropUnfinished(repo.path, built.earlier)
    finished = true
    return result
  } finally {
    leave()
    const over = { release: () => release(!!saved) }
    if (finished) await over.release()
    else await onEnded(over)
  }
}

export async function checkAgain(built, context) {
  const { repo, blocked, signal, contained, log } = context
  const sharedTools = await mayBuild(built.job, context)
  context.sharedCode?.require(built.head)
  if (built.earlier) context.sharedCode?.require(built.earlier)
  if (!await builtHere(repo.path, built.head)) throw new WorkError('commit_missing', `The commit of this build is no longer in ${repo.key} on this computer, so its checks can’t run.`, spentOf(built))
  const earlier = HASH.test(built.earlier) && (await git(['cat-file', '-e', `${built.earlier}^{commit}`], { cwd: repo.path, signal })).ok ? built.earlier : undefined
  const { dir, kept, release } = await claimFolder(built.job, context)
  try {
    log(`checks ${built.job.key}, attempt ${built.job.attempt}, again in ${dir}`)
    const place = await step(context, 'again', 'Starting the checks again after a restart', () => checkout(repo, dir, { base: built.base, start: built.head, earlier }, built.branch, { signal, contain: blocked ? uncontained : contained, reads: sharedTools ?? openedTools(repo, log) }))
    stillRuns(context.left, place, context)
    const result = await checked({ ...built, earlier }, place, kept && keptFor(kept, dir, { commit: built.base }) ? kept : null, context)
    if (earlier) await dropUnfinished(repo.path, earlier)
    return result
  } finally {
    await release(true)
  }
}

function whyNoChecks(blocked, restarts) {
  if (blocked) return `This computer can edit but can't run your checks. ${blocked}`
  return restarts > MAX_RESTARTS ? `Legan stopped or the computer restarted ${restarts} times before the checks were done, so Legan did not start them again.` : null
}

const STILL_RUNS = 'Something Legan started for this work is still running on this computer and could not be ended, so no check runs beside it. Restart the computer, then start this again.'
const TOO_LONG = 'The checks took too long to run once more.'
const NO_PACKAGES = 'The packages installed for this work order are no longer on this computer, so this check ran without them. The next build installs them again.'

const THE_BUILD = { log: 'check', labelOf: name => `Running ${name}`, okOf: passed }

const HELD = 'It needs the internet, and this build changed the code.'
const HELD_AFTER = 'It waits for the check before it.'

const notRun = ({ name, command, online }, reason) => ({ name, command, status: 'not_run', exitCode: null, durationMs: null, log: null, reason, ...(online && { online: true }) })

export const checkSlots = () => Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)))

function canClone(dir) {
  const probe = mkdtempSync(join(dir, 'aside-probe-'))
  try {
    writeFileSync(join(probe, 'one'), 'x')
    copyFileSync(join(probe, 'one'), join(probe, 'two'), constants.COPYFILE_FICLONE_FORCE)
    return true
  } catch {
    return false
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
}

function holdsMore(folders, most) {
  const ahead = [...folders]
  let bytes = 0
  while (ahead.length && bytes <= most) {
    const folder = ahead.pop()
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) ahead.push(join(folder, entry.name))
      else if (entry.isFile()) bytes += lstatSync(join(folder, entry.name)).size
    }
  }
  return bytes > most
}

async function copiesOf(place, count, made, { signal, log }) {
  try {
    if (!canClone(place.dir) && holdsMore([place.code, place.ownHome], MOST_COPIED / count)) return null
    const copies = Array.from({ length: count }, () => {
      const [code, temp, ownHome] = ['code', 'tmp', 'home'].map(name => {
        made.push(mkdtempSync(join(place.dir, `aside-${name}-`)))
        return made.at(-1)
      })
      return { ...place, code, temp, ownHome }
    })
    const copied = await Promise.allSettled(copies.map(({ code, ownHome }) => place.inside(ASIDE, { TO_CODE: code, FROM_HOME: place.ownHome, TO_HOME: ownHome }, 'Couldn’t copy the build folder', { alsoReads: [place.ownHome], alsoWrites: [code, ownHome] })))
    const failed = copied.find(({ status }) => status === 'rejected')
    if (failed) throw failed.reason
    return copies
  } catch (error) {
    signal.throwIfAborted()
    log(`runs the checks in order, because the build folder couldn't be copied: ${error.message}`)
    return null
  }
}

export async function runChecks(commit, place, packages, context, { log: prefix, labelOf, okOf = () => true, once = false, yes = false, beside = false, first = 0, count = context.repo.checks.length } = THE_BUILD) {
  const { repo, signal, checkMs, sandboxProblem = async () => null } = context
  const wanted = repo.checks.slice(first, count)
  const waits = yes ? -1 : wanted.findIndex(({ online }) => online)
  const asked = waits < 0 ? wanted : wanted.slice(0, waits)
  const held = wanted.slice(asked.length).map((check, index) => ({ ...notRun(check, index ? HELD_AFTER : HELD), waits: true }))
  if (!asked.length) return held
  if (place.gone) return [...asked.map(check => notRun(check, place.gone)), ...held]
  const fresh = () => refusalOf(async () => {
    if (place.used) await removeTree(place.setAside([place.code, place.temp, place.ownHome])).catch(() => {})
    place.used = true
    if (packages) await place.givePackages(packages)
    await place.layOut(commit, { ignored: !packages })
  })
  const unready = await fresh()
  if (unready) return [...asked.map(check => notRun(check, unready)), ...held]
  const checks = []

  async function one(index, where = place, { timeout = checkMs, stop = signal, marks = okOf } = {}) {
    const check = asked[index]
    const { name, command, online = false } = check
    const id = `${prefix}-${first + index + 1}`
    const log = join(place.dir, `out/${id}.log`)
    const { needs, unsaved, noSandbox, ...outcome } = await step(context, id, labelOf(name), () => commandRun(command, log, where, online, { ...context, signal: stop }, timeout), marks)
    signal.throwIfAborted()
    place.gone ??= where.gone
    const problem = noSandbox && await sandboxProblem()
    if (problem) {
      place.gone = `The safety sandbox stopped working on this computer while the checks ran. ${problem}`
      return notRun(check, place.gone)
    }
    if (outcome.status === 'timed_out' && timeout < checkMs) throw new Error(TOO_LONG)
    if (needs && !online) outcome.reason = onlineNote(repo, command)
    if (repo.install && !packages && outcome.status === 'failed') outcome.reason = NO_PACKAGES
    if (unsaved) outcome.reason = [outcome.reason, notSaved(unsaved)].filter(Boolean).join(' ')
    return { name, command, ...outcome, log: unsaved ? null : log, ...(online && { online: true }) }
  }

  async function inTurn(from) {
    let timeLeft = once ? checkMs : Infinity
    for (let index = from; index < asked.length; index++) {
      const check = asked[index]
      if (place.gone) {
        checks[index] = notRun(check, place.gone)
        continue
      }
      const timeout = Math.min(checkMs, timeLeft)
      if (timeout <= 0) throw new Error(TOO_LONG)
      const refusal = index ? await refusalOf(() => place.putBack(commit, { ignored: false })) : null
      checks[index] = refusal ? notRun(check, refusal) : await one(index, place, { timeout })
      timeLeft -= checks[index].durationMs ?? 0
    }
  }

  async function sideBySide() {
    if (!beside || asked.length < 2 || checkSlots() < 2 || needsOrder(context)) return false
    const made = []
    try {
      const copies = await copiesOf(place, asked.length - 1, made, context)
      if (!copies) return false
      const others = new AbortController()
      const stop = AbortSignal.any([signal, others.signal])
      const keep = (index, result) => {
        checks[index] = result
        if (!passed(result)) others.abort()
      }
      const ended = await Promise.allSettled([
        one(0, place, { marks: result => !signal.aborted && (!place.gone || okOf(result)) }).then(result => keep(0, result)).catch(error => {
          others.abort()
          throw error
        }),
        inOrder(copies, checkSlots() - 1, async (copy, at) => {
          if (others.signal.aborted) return
          if (place.gone) {
            checks[at + 1] = notRun(asked[at + 1], place.gone)
            return
          }
          const result = await one(at + 1, copy, { stop, marks: () => !signal.aborted })
          if (!others.signal.aborted) keep(at + 1, result)
        }, signal),
      ])
      signal.throwIfAborted()
      const broke = ended.find(({ status }) => status === 'rejected')
      if (broke) throw broke.reason
      return true
    } finally {
      try {
        sweepAside(place.dir, made.map(folder => basename(folder)).filter(name => existsSync(join(place.dir, name))))
      } catch (error) {
        context.log(`couldn't remove the copies of the build folder: ${error.message}`)
      }
    }
  }

  if (!await sideBySide()) await inTurn(0)
  else {
    const failed = asked.flatMap((_, index) => checks[index] && !passed(checks[index]) ? [index] : [])
    if (failed.length && place.gone) {
      for (const [index, check] of asked.entries()) if (index && !(checks[index] && passed(checks[index]))) checks[index] = notRun(check, place.gone)
    } else if (failed.length) {
      await step(context, `${prefix}-order`, 'Running the checks again, in order', async () => {
        const from = passed(checks[0]) ? 1 : 0
        const refused = from ? null : await fresh()
        if (refused) checks.splice(0, asked.length, ...asked.map(check => notRun(check, refused)))
        else await inTurn(from)
      })
      if (failed.some(index => passed(checks[index]))) keepOrder(context)
    }
  }
  return [...checks, ...held]
}

const noneRan = (repo, reason) => repo.checks.map(check => notRun(check, reason))

async function sendFiles(paths, send, signal, limit = MAX_UPLOADS) {
  const ids = await inOrder(paths, limit, async file => (await send(basename(file), file)).fileId, signal)
  signal?.throwIfAborted()
  return ids
}

async function withLogs(checks, secrets, send, signal, limit = MAX_UPLOADS) {
  const logs = checks.map(({ log }) => log).filter(Boolean)
  const ids = await sendFiles(logs, send, signal, limit)
  let at = 0
  return checks.map(({ log, reason, ...check }) => ({ ...check, log: log && ids[at++], ...(reason && { reason: shortened(reason, secrets) }) }))
}

export async function tryChecks(job, context) {
  const { repo, blocked, signal, contained, log, send, secrets = [] } = context
  await mayBuild(job, context)
  const { dir, kept, release } = await claimFolder(job, context)
  try {
    log(`tries the checks of ${repo.key} in ${dir}`)
    const { commit, branch, place } = await step(context, 'ready', `Getting ${repo.key} ready`, async () => {
      const { base, defaultBranch: branch } = await startingPoint(repo, null, signal, log)
      forgetTried(context, base)
      const problem = await unsupported(repo.path, base)
      if (problem) throw new WorkError('repo_unsupported', problem)
      return { commit: base, branch, place: blocked ? null : await checkout(repo, dir, { base, start: base }, branch, { signal, contain: contained, reads: openedTools(repo, log) }) }
    })
    const earlier = place && kept ? await earlierFor(job, commit, place, context, branch) : null
    const install = place && kept ? await installed(commit, place, kept, context, earlier && { keep: earlier.keep }) : null
    const ready = place && (!install || install.status === 'passed')
    if (install) place.used = true
    const checks = ready ? await runChecks(commit, place, install && kept, context, { ...THE_BUILD, yes: true }) : noneRan(repo, blocked ? whyNoChecks(blocked, 0) : 'The install failed, so this check did not run.')
    if (ready) keepPassed(context, commit, checks)
    const sent = await withLogs([...(install ? [endOnly(install)] : []), ...checks], secrets, send, signal, context.transfers)
    const [sentInstall = null, ...sentChecks] = install ? sent : [null, ...sent]
    return { type: 'done', text: '', files: [], checked: { commit, branch, install: sentInstall, checks: sentChecks } }
  } finally {
    await emptied(dir, kept).catch(error => log(`couldn't remove ${dir}: ${error.message}`))
    await release(true)
  }
}

function doubt(checks, files) {
  for (const check of checks) {
    const own = changedBy(check.command, files)
    if (own.length && !check.reason) check.reason = `The agent changed ${own.join(', ')}, which this check runs.`
  }
}

function stillAsShown({ install, shown }, repo, secrets) {
  const written = command => redact(command, secrets)
  const own = repo.checks.map(({ command, online }) => [written(command), online === true])
  const named = shown.checks.map(({ command, online }) => [written(command), online])
  return isDeepStrictEqual(own, named) && (!install || written(repo.install ?? '') === written(shown.install))
}

export async function checkAttempt(job, context) {
  const { repo, blocked, secrets, signal, contained, log, send } = context
  const sharedTools = await mayBuild(job, context)
  context.sharedCode?.require(job.commit)
  if (blocked) throw new WorkError('sandbox_unavailable', `This computer can't run your checks. ${blocked}`)
  if (!stillAsShown(job, repo, secrets)) throw new WorkError('checks_changed', 'The checks of this repository changed on this computer since this build. Build again to use the new ones.')
  const first = job.install || context.shared ? 0 : repo.checks.findIndex(({ online }) => online)
  if (!await builtHere(repo.path, job.commit)) throw new WorkError('commit_missing', `The commit of this build is no longer in ${repo.key} on this computer, so its checks can’t run.`)
  const { dir, kept, release } = await claimFolder(job, context)
  try {
    log(`checks ${job.key}, attempt ${job.attempt}, ${context.shared ? 'without' : 'with'} the internet in ${dir}`)
    const { base, place } = await step(context, 'ready', `Getting ${job.key}, attempt ${job.attempt} ready`, async () => {
      const base = await must(['rev-parse', '--verify', `${job.commit}^1^{commit}`], { cwd: repo.path, signal }, 'Couldn’t find where this build started')
      return { base, place: await checkout(repo, dir, { base, start: job.commit }, branchOf(job), { signal, contain: contained, reads: sharedTools ?? openedTools(repo, log) }) }
    })
    const fresh = job.install ? join(dir, 'kept') : null
    const installation = fresh && await install(job.commit, place, fresh, context, 'no check ran')
    place.used = true
    const packages = fresh ?? (kept && keptFor(kept, dir, { commit: base }) ? kept : null)
    const checks = await runChecks(job.commit, place, packages, context, { ...THE_BUILD, yes: !context.shared, first })
    const tried = repo.install && !packages ? [] : triedOn(context, base)
    for (const [index, check] of checks.entries()) if (didNotPass(check) && tried[first + index]) check.before = tried[first + index]
    doubt(checks, parseChanges(await place.mine(['diff-tree', '-r', '-M', '--no-ext-diff', '--ignore-submodules=none', '-z', '--name-status', base, job.commit]), ''))
    const sent = await withLogs([...(installation ? [endOnly(installation)] : []), ...checks], secrets, send, signal, context.transfers)
    const [sentInstall = null, ...sentChecks] = installation ? sent : [null, ...sent]
    return { type: 'done', text: '', files: [], checked: { commit: job.commit, install: sentInstall, checks: sentChecks } }
  } finally {
    await release(true)
  }
}

async function emptied(dir, kept) {
  if (kept) await removeTree(kept)
  for (const name of readdirSync(dir)) await removeTree(join(dir, name))
}

const RESTARTED = 'Legan restarted during the checks, so it didn’t run them once more.'
const didNotPass = ({ status }) => status === 'failed' || status === 'timed_out'

async function attempted(context, work) {
  if (context.restarts) return { note: RESTARTED }
  try {
    return await work()
  } catch (error) {
    context.signal.throwIfAborted()
    context.log(`couldn't run the checks once more: ${error.message}`)
    return { note: shortened(error.message === TOO_LONG ? TOO_LONG : `It couldn’t be prepared: ${error.message}`, context.secrets) }
  }
}

async function addBefore(checks, base, place, packages, context) {
  const tried = context.repo.install && !packages ? [] : triedOn(context, base)
  const last = checks.findLastIndex((check, index) => didNotPass(check) && !tried[index])
  const { ran, note } = last < 0 ? {} : await attempted(context, async () => ({ ran: await runChecks(base, place, packages, context, { log: 'before', labelOf: name => `Running ${name} on the code from before`, once: true, count: last + 1 }) }))
  for (const [index, check] of checks.entries()) {
    if (!didNotPass(check)) continue
    const earlier = tried[index] ?? ran?.[index]?.status ?? 'not_run'
    if (earlier !== 'not_run') check.before = earlier === 'passed' ? 'passed' : 'failed'
    else Object.assign(check, { before: 'not_run', beforeNote: note ?? ran?.[index]?.reason ?? 'The check could not start.' })
  }
}

function joined(ran, place, secrets) {
  const file = join(place.dir, 'out/without-the-change.log')
  const texts = ran.map(({ command, status, exitCode, log, reason }) => {
    const text = log ? readFileSync(log, 'utf8') : status === 'not_run' && reason ? reason : '[Its log could not be saved on the computer]'
    return `$ ${redact(command, secrets)}\n${text.length > MAX_LOG ? `[The start is left out]\n${lastPart(text, MAX_LOG)}` : text}\n[${status === 'passed' ? 'Passed' : status === 'failed' ? `Failed with code ${exitCode}` : 'Did not finish'}]\n`
  })
  writeFileSync(file, texts.join('\n'), { mode: 0o600 })
  return file
}

async function withoutChange(tests, { base, head }, place, packages, context) {
  if (!tests.length) return { result: 'none', log: null }
  const { ran, note } = await attempted(context, async () => {
    const commit = await place.withFiles(base, head, tests)
    return { ran: await runChecks(commit, place, packages, context, { log: 'without', labelOf: name => `Running ${name} without the change`, once: true }) }
  })
  if (!ran) return { result: 'not_run', log: null, note }
  if (place.gone) return { result: 'not_run', log: null, note: place.gone }
  const log = joined(ran, place, context.secrets)
  if (ran.some(({ status }) => status === 'failed')) return { result: 'fail', log }
  if (ran.every(({ status }) => status === 'passed')) return { result: 'pass', log }
  return { result: 'not_run', log, note: ran.find(({ status }) => status === 'not_run')?.reason ?? 'A check did not finish.' }
}

async function factsOf(files, textsOf, checks, { base, head }, place, packages, context) {
  const { repo, signal, log } = context
  const rules = rulesOf([...repo.checks.map(({ command }) => command), ...(repo.install ? [repo.install] : [])], repo.tests)
  const read = fileReader({ cwd: place.own, env: place.env, timeout: READ_MS, signal, log })
  const touched = await touchedBy(files, rules, { before: (_, file) => read(textsOf.get(file).before), after: (_, file) => read(textsOf.get(file).after) })
  if (!checks.length || checks.every(({ status }) => status === 'not_run')) return { touched }
  if (checks.some(didNotPass)) await addBefore(checks, base, place, packages, context)
  if (!checks.every(({ status }) => status === 'passed')) return { touched }
  return { touched, without: await withoutChange(newTests(files, rules), { base, head }, place, packages, context) }
}

async function placed(said, files, { mine }, { head }, { signal, log }) {
  const filesAmong = async names => {
    const found = []
    for (let at = 0; at < names.length; at += MAX_PATHS) found.push(...(await mine(['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', head, '--', ...names.slice(at, at + MAX_PATHS)])).split('\0'))
    return found.map(entry => entry.split(/\t([\s\S]*)/, 2)).filter(([facts]) => facts.includes(' blob ')).map(([, path]) => path)
  }
  try {
    return { said: await withPlaces(said, files, filesAmong) }
  } catch (error) {
    signal.throwIfAborted()
    log(`couldn't use the agent's list: ${error.message}`)
    return {}
  }
}

async function comparedWithBase(head, { dir }, { repo, signal, secrets, log, compareFetchMs: ms = COMPARE_FETCH_MS }) {
  const branch = redact(repo.defaultBranch, secrets)
  let commit
  try {
    commit = await newestOnRemote(repo, { signal, ms })
  } catch {
    signal.throwIfAborted()
    log("couldn't compare with the default branch: not_fetched")
    return { branch, answer: 'unknown', why: 'not_fetched' }
  }
  const [{ fits, files, more, unknown }] = await trialMerges(repo.path, { result: head, against: [{ name: branch, commit }], signal, temp: dir, limits: { all: COMPARE_MS }, hide: name => redact(name, secrets) })
  if (unknown) log(`couldn't compare with the default branch: ${unknown}`)
  return { branch, commit, ...(unknown ? { answer: 'unknown', why: unknown } : fits ? { answer: 'yes' } : { answer: 'no', files, ...(more && { more }) }) }
}

async function checked({ job: _job, defaultBranch, text, said, costUsd, tokens, restarts = 0, earlier, ...saved }, place, packages, context) {
  const { repo, blocked, send, signal, secrets = [] } = context
  const compareStop = new AbortController()
  const compareSignal = AbortSignal.any([signal, compareStop.signal])
  const comparing = comparedWithBase(saved.head, place, { ...context, signal: compareSignal, repo: { ...repo, defaultBranch: defaultBranch ?? repo.defaultBranch }, secrets })
  comparing.catch(() => {})
  try {
    const skipped = whyNoChecks(blocked, restarts)
    const checks = skipped ? noneRan(repo, skipped) : await runChecks(saved.head, place, packages, context, { ...THE_BUILD, beside: !restarts })
    const { files, textsOf, patch, patchTruncated, redacted } = await evidenceOf(place, saved.base, saved.head, secrets)
    const since = await sinceOf({ earlier, head: saved.head }, place, context)
    doubt(checks, files)
    const { touched, without } = await factsOf(files, textsOf, checks, saved, place, packages, { ...context, restarts })
    const fits = await step(context, 'fits', 'Comparing with the default branch', () => comparing, ({ answer }) => answer !== 'unknown')
    const changed = repo.install ? packageLists(files) : []
    const unread = touched.flatMap(item => item.unread ? [item.path] : [])
    const toSend = [patch, ...(since ? [since.patch] : []), ...checks.map(({ log }) => log).filter(Boolean), ...(without?.log ? [without.log] : [])]
    const [uploaded, list] = await Promise.all([
      sendFiles(toSend, send, signal, context.transfers),
      said && placed(said, files, place, saved, context),
    ])
    let at = 0
    const patchId = uploaded[at++]
    const sentSince = since && { ...since, patch: uploaded[at++] }
    const sentChecks = checks.map(({ log, reason, ...check }) => ({ ...check, log: log && uploaded[at++], ...(reason && { reason: shortened(reason, secrets) }) }))
    const sentWithout = without && { ...without, log: without.log && uploaded[at++] }
    const evidence = listsWithin({ repository: repo.key, ...saved, files, patch: patchId, patchTruncated, redacted: redacted || !!saved.redacted, ...(sentSince && { since: sentSince }), checks: sentChecks, touched: touched.filter(item => !item.unread), fits, ...(sentWithout && { without: sentWithout }), ...(changed.length && { packages: { changed } }), ...(unread.length && { unread: { files: unread.slice(0, MAX_UNREAD), ...(unread.length > MAX_UNREAD && { more: unread.length - MAX_UNREAD }) } }) })
    return { type: 'done', text, files: [], evidence, ...list, ...spentOf({ costUsd, tokens }) }
  } finally {
    compareStop.abort()
    await comparing.catch(() => {})
  }
}

const OWN_ENTRY = /^(?:run_[0-9A-HJKMNP-TV-Z]{26}(?:-before)?(?:-\d{1,2})?|(?:shared-)?(?:(?:order|kept)-[0-9a-f]{20}|(?:tried|ordered)-[0-9a-f]{32}\.json))$/

export async function forgetOld(root, active, { olderThanMs, now = Date.now(), log }) {
  const names = existsSync(root) ? readdirSync(root).filter(name => OWN_ENTRY.test(name) || TIDY_ENTRY.test(name) || EARLIER.test(name)) : []
  for (const name of names) {
    const dir = join(root, name)
    if (isHeld(dir) || active.some(id => name === id || name.startsWith(`${id}-`))) continue
    if (TIDY_ENTRY.test(name)) {
      try {
        await removeTree(dir)
        log(`Removed the old build folder ${name}.`)
      } catch (error) {
        log(`Couldn't remove the old build folder ${name}: ${error.message}`)
      }
      continue
    }
    const mark = join(dir, TIDYING_MARK)
    if (existsSync(mark)) {
      try {
        for (const entry of readdirSync(dir)) if (/^(?:aside-.*|keeping|kept|tmp|home)$/.test(entry)) await removeTree(join(dir, entry))
        const agentHome = join(dir, 'code/.git', AGENT_HOME)
        if (existsSync(agentHome)) await removeTree(agentHome)
        rmSync(mark, { force: true })
      } catch (error) {
        log(`Couldn't tidy the old build folder ${name}: ${error.message}`)
      }
    }
    if (now - statSync(dir).mtimeMs < olderThanMs) continue
    try {
      await (EARLIER.test(name) ? discard(dir) : removeTree(dir))
      log(`Removed the old build folder ${name}.`)
    } catch (error) {
      log(`Couldn't remove the old build folder ${name}: ${error.message}`)
    }
  }
}
