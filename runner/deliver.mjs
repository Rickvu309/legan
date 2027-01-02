import { READ, SEARCH } from './issue-queries.mjs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { firstPart } from './cut.mjs'
import { builtHere, isBuildBranch } from './git.mjs'
import { WINDOWS, killTree, resolveCommand } from './launch.mjs'
import { hiding, redact } from './redact.mjs'
import { validOptions } from './pull-options.mjs'
import { repositoryKey } from './repos.mjs'

const TIMEOUT_MS = 2 * 60 * 1000
const SIGN_IN_MS = 5000
const MAX_OUTPUT = 4 * 1024 * 1024
const KILL_AGAIN_MS = 100
const GIVE_UP_MS = 5000
const LOOK_MS = 5000
const REPOSITORY = /^github\.com\/([a-z0-9][a-z0-9-]*\/[a-z0-9._-]+)$/i
const COMMIT = /^[a-f0-9]{40}$/
const SHARED_WORKFLOWS = 'This change edits the repository’s GitHub workflows. Deliver it from your own computer.'
const FIELDS = 'number,url,title,state,headRefName,headRefOid,isCrossRepository,baseRefName,isDraft'
const PULL = FIELDS.replaceAll(',', ' ')
const STANDING = 'mergeable reviewDecision statusCheckRollup{state contexts(first:100){checkRunCountsByState{state count}statusContextCountsByState{state count}nodes{__typename ... on CheckRun{name conclusion detailsUrl} ... on StatusContext{context state targetUrl}}}}'
const FACTS = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner defaultBranchRef{name} pullRequest(number:$number){${PULL} ${STANDING}}}}`
const ON_BRANCH = `query($owner:String!,$name:String!,$head:String!,$ref:String!){repository(owner:$owner,name:$name){id nameWithOwner defaultBranchRef{name} ref(qualifiedName:$ref){target{oid}} pullRequests(headRefName:$head,first:30,orderBy:{field:CREATED_AT,direction:DESC}){nodes{${PULL}}}}}`
const OPEN = `mutation($repositoryId:ID!,$base:String!,$head:String!,$title:String!,$body:String!,$draft:Boolean!){createPullRequest(input:{repositoryId:$repositoryId,baseRefName:$base,headRefName:$head,title:$title,body:$body,draft:$draft}){pullRequest{${PULL} ${STANDING}}}}`
const NAME_MAX = 200
const URL_MAX = 500
const MOST_FAILING = 10
const CHECK_FAILED = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'CANCELLED', 'ACTION_REQUIRED'])
const CHECK_WAITING = new Set(['PENDING', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'STALE'])
const STATUS_FAILED = new Set(['FAILURE', 'ERROR'])
const STATUS_WAITING = new Set(['PENDING', 'EXPECTED'])
const MERGE = { MERGEABLE: 'clean', CONFLICTING: 'conflicts', UNKNOWN: 'unknown' }
const REVIEW = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', REVIEW_REQUIRED: 'required' }
const ROLLUP = { SUCCESS: 'passed', FAILURE: 'failed', ERROR: 'failed', PENDING: 'waiting', EXPECTED: 'waiting' }
const PLAIN = /^[^-]/
const NUMBER = /^[1-9]\d*$/
const HEADS = 'refs/heads/'
const NO_FETCH_HEAD = ['--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--no-recurse-submodules']
const buildHead = ref => ref.startsWith(HEADS) && isBuildBranch(ref.slice(HEADS.length))
const pushed = (target, base) => COMMIT.test(target.slice(0, 40)) && target[40] === ':' && buildHead(target.slice(41)) && !!base && target.slice(41 + HEADS.length) !== base
const keptApart = refs => /^\+refs\/pull\/([1-9]\d*)\/head:refs\/legan-pull\/\1$/.test(refs)
const PERSON = /^GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL|DATE)$/
const TARGET_HEAD = /^refs\/heads\/[^\p{Cc} :^~?*[\\]+$/u
const query = ['api', 'graphql', '--hostname', 'github.com', '-f']
const repositoryArgs = ['-f', /^owner=[a-z0-9][a-z0-9-]*$/i, '-f', /^name=[a-z0-9._-]+$/i]
const namedBranch = prefix => value => value.startsWith(prefix) && isBuildBranch(value.slice(prefix.length))
const openPull = [...query, `query=${OPEN}`, '-f', /^repositoryId=[a-z0-9_=+/-]+$/i, '-f', /^base=[^-]/, '-f', namedBranch('head='), '-f', /^title=/, '-F', 'body=@-', '-F', /^draft=(?:true|false)$/]
const push = ['push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no']
const onlyIfNew = (value, base, args) => value === `--force-with-lease=${args.at(-1).slice(41)}:`
const MAY_RUN = {
  gh: [
    ['auth', 'token', '--hostname', 'github.com'],
    ['repo', 'view', REPOSITORY, '--json', 'nameWithOwner,defaultBranchRef'],
    ['pr', 'view', NUMBER, '-R', REPOSITORY, '--json', FIELDS],
    ['pr', 'view', NUMBER, '-R', REPOSITORY, '--json', 'reviewRequests,reviews'],
    ['api', /^repos\/[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+\/pulls\/[1-9]\d*\/requested_reviewers$/i, '--hostname', 'github.com', '-X', 'POST', '-f', /^reviewers\[\]=[a-z0-9][a-z0-9-]{0,38}$/i],
    ...[FACTS, READ].map(text => [...query, `query=${text}`, ...repositoryArgs, '-F', /^number=[1-9]\d*$/]),
    [...query, `query=${ON_BRANCH}`, ...repositoryArgs, '-f', namedBranch('head='), '-f', namedBranch('ref=refs/heads/')],
    [...query, `query=${SEARCH}`, ...repositoryArgs, '-f', /^words=repo:[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+ is:issue is:open "[\p{L}\p{N} _.-]{1,120}"$/iu],
    openPull,
  ],
  git: [
    ['config', '--get-all', /^remote\..+\.(?:push)?url$/s],
    ['rev-parse', '--is-shallow-repository'],
    ['merge-base', '--is-ancestor', COMMIT, COMMIT],
    ['ls-remote', '--heads', PLAIN, TARGET_HEAD],
    ['fetch', '--quiet', ...NO_FETCH_HEAD, PLAIN, TARGET_HEAD],
    ['--no-replace-objects', 'merge-base', COMMIT, COMMIT],
    ['--no-replace-objects', 'diff-tree', '--quiet', '-r', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', COMMIT, COMMIT, '--', '.github'],
    ['--no-replace-objects', 'rev-list', '--max-count=2', COMMIT, /^\^[a-f0-9]{40}$/],
    ['commit-tree', COMMIT, '-p', COMMIT, '-p', COMMIT, '-F', '-'],
    ['fetch', '--quiet', ...NO_FETCH_HEAD, PLAIN, /^refs\/pull\/[1-9]\d*\/head$/],
    ['fetch', '--quiet', ...NO_FETCH_HEAD, PLAIN, keptApart],
    ['rev-parse', '--verify', '--quiet', /^(?:refs\/legan-pull\/[1-9]\d*\^\{commit\}|[a-f0-9]{40}\^\{tree\})$/],
    ['update-ref', '-d', /^refs\/legan-pull\/[1-9]\d*$/],
    ['cat-file', 'commit', COMMIT],
    ['commit-tree', COMMIT, '-p', COMMIT, '-F', '-'],
    [...push, PLAIN, pushed],
    [...push, onlyIfNew, PLAIN, pushed],
  ],
}
const INHERITED = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GH_REPO', 'GH_HOST'])
const QUIETLY = { LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }

const SIGNED_OUT = /HTTP 401|bad credentials|gh auth login/i
const OFFLINE = /could not resolve host|failed to connect|couldn't connect|connection (?:refused|reset|timed out|closed)|network is unreachable|operation timed out|no such host|i\/o timeout|tls handshake timeout|dial tcp|error connecting to|HTTP 50[234]|returned error: 50[234]|early eof|unexpected disconnect/i
const NOTHING_KEPT = /no oauth token/i
const NO_SIGN_IN = /could not read (?:username|password)|authentication failed|permission denied \(publickey|terminal prompts disabled/i

class Failed extends Error {
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}
class Stopped extends Error {}

export function planDelivery({ head, remoteHead, pullRequests }) {
  const byState = state => pullRequests.find(pr => pr.state === state)
  const found = byState('open') ?? byState('merged')
  if (found) return { step: 'link', pullRequest: found, grown: found.head !== head }
  if (byState('closed')) return { step: 'closed', pullRequest: byState('closed') }
  if (!remoteHead) return { step: 'push' }
  return remoteHead === head ? { step: 'open' } : { step: 'moved' }
}

export function detailOf(stderr, secrets) {
  const lines = redact(stderr, secrets).split('\n').map(l => l.trim()).filter(Boolean)
  const remote = lines.filter(l => l.startsWith('remote:')).map(l => l.slice(7).trim()).filter(Boolean)
  const said = remote.length ? remote.slice(0, 2).join(' ') : lines.filter(l => !/^(?:hint:|To |Done$|error: failed to push)/.test(l)).at(-1) ?? ''
  return firstPart(said, 300)
}

const withDetail = (message, stderr, secrets) => [message, detailOf(stderr, secrets)].filter(Boolean).join(' ')

const fits = (rule, arg, base, args) => typeof arg === 'string' && (typeof rule === 'string' ? arg === rule : rule instanceof RegExp ? rule.test(arg) : rule(arg, base, args))
const mayRun = (tool, args, base) => args.every(arg => typeof arg === 'string') && MAY_RUN[tool].some(shape => shape.length === args.length && shape.every((rule, at) => fits(rule, args[at], base, args)))

function beforeVerb(tool, { gh = 'gh' }) {
  return tool === 'git' ? ['-c', 'core.hooksPath=/dev/null', '-c', `credential.https://github.com.helper=!'${gh.replaceAll("'", `'\\''`)}' auth git-credential`] : []
}

export function start(tool, commands, args, { cwd, input = '', signal, timeoutMs, discard = false, log = () => {}, secrets, base = null, person = {} }) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(new Stopped())
    if (!mayRun(tool, args, base) || !Object.keys(person).every(name => PERSON.test(name))) throw new Error(`a delivery does not run this ${tool} command.`)
    const resolved = resolveCommand(commands[tool] ?? tool)
    if (!resolved) return ok({ missing: true, code: null, stdout: '', stderr: '' })
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.has(key))), ...QUIETLY, ...person }
    const child = spawn(resolved.file, [...resolved.prefix, ...beforeVerb(tool, commands), ...args], { cwd, env, shell: false, windowsHide: true, detached: !WINDOWS, stdio: ['pipe', discard ? 'ignore' : 'pipe', 'pipe'] })
    const out = { stdout: '', stderr: '' }
    let timedOut = false
    let gone = false
    let again = null
    const kill = () => {
      if (gone) return
      try { process.kill(-child.pid, 'SIGKILL') } catch (error) { gone = error.code === 'ESRCH' }
    }
    const giveUp = () => {
      log(`a command could not be stopped in ${GIVE_UP_MS / 1000} seconds, so the work goes on without waiting for it.`)
      for (const pipe of child.stdio) pipe?.destroy()
      child.unref()
      finish({})
    }
    const end = () => {
      if (!child.pid || again) return
      if (WINDOWS) return void killTree(child.pid)
      const began = performance.now()
      again = setInterval(() => performance.now() - began < GIVE_UP_MS ? kill() : giveUp(), KILL_AGAIN_MS)
      kill()
    }
    const timer = setTimeout(() => { timedOut = true; end() }, timeoutMs)
    signal?.addEventListener('abort', end, { once: true })
    const finish = result => {
      clearTimeout(timer)
      clearInterval(again)
      signal?.removeEventListener('abort', end)
      if (signal?.aborted) no(new Stopped())
      else ok({ code: null, ...out, timedOut, ...result })
    }
    for (const name of discard ? ['stderr'] : ['stdout', 'stderr']) {
      child[name].setEncoding('utf8').on('data', text => {
        if (name === 'stderr') out.stderr = hiding(child, secrets).tail(text, MAX_OUTPUT)
        else if (out.stdout.length < MAX_OUTPUT) out.stdout += text
      })
    }
    child.once('error', error => finish({ missing: error.code === 'ENOENT', stderr: error.message }))
    child.once('close', code => finish({ code }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export const askingGh = (commands, args, options) => start('gh', commands, args, { cwd: tmpdir(), ...options })

export async function gitHubSignIn({ commands, signal, log, timeoutMs = SIGN_IN_MS }) {
  const { missing, timedOut, code, stderr } = await askingGh(commands, ['auth', 'token', '--hostname', 'github.com'], { signal, timeoutMs, log, discard: true })
  const state = missing ? 'no_cli' : timedOut ? null : code === 0 ? 'signed_in' : NOTHING_KEPT.test(stderr) ? 'signed_out' : null
  return state && { host: 'github.com', state }
}

export const renamedTo = (name, seen) => {
  const now = REPOSITORY.exec(`github.com/${seen}`)?.[1]
  return now && now.toLowerCase() !== name.toLowerCase() ? now : name
}

function pullRequestOf(raw, name, now) {
  const number = Number(raw?.number)
  const state = String(raw?.state).toLowerCase()
  const url = String(raw?.url)
  const named = url.toLowerCase() === `https://github.com/${now}/pull/${number}`.toLowerCase()
  if (!Number.isSafeInteger(number) || number < 1 || !named || !['open', 'merged', 'closed'].includes(state) || !COMMIT.test(raw.headRefOid)) {
    throw new Failed('pull_request_refused', `GitHub's answer about the pull request on ${name} wasn't one Legan could read. Try again.`)
  }
  return { ...(raw.baseRefName && { target: raw.baseRefName }), ...(raw.isDraft && { draft: true }), url: now === name ? url : `https://github.com/${name}/pull/${number}`, number, title: String(raw.title), branch: String(raw.headRefName), head: raw.headRefOid, state, seenAt: new Date().toISOString() }
}

const erred = (errors, field) => Array.isArray(errors) && errors.some(error => Array.isArray(error?.path) && error.path.includes(field))
const earlier = (a, b) => a < b ? -1 : a > b ? 1 : 0

function countOf(rows, failed, waiting) {
  const totals = { passed: 0, failed: 0, waiting: 0 }
  if (!Array.isArray(rows)) return totals
  for (const row of rows) {
    const n = Number(row?.count)
    if (!Number.isSafeInteger(n) || n < 0) continue
    const state = String(row?.state)
    if (state === 'SUCCESS') totals.passed += n
    else if (failed.has(state)) totals.failed += n
    else if (waiting.has(state)) totals.waiting += n
  }
  return totals
}

function checkName(text, secrets) {
  return firstPart(redact(String(text ?? ''), secrets).replace(/[\p{Cc}\p{Cf}]+/gu, '').trim(), NAME_MAX)
}

function checkUrl(text, secrets) {
  const raw = String(text ?? '')
  if (!raw.startsWith('https://') || raw.length > URL_MAX || /[\s\p{Cc}\p{Cf}]/u.test(raw)) return undefined
  return redact(raw, secrets) === raw ? raw : undefined
}

function failingOf(nodes, secrets) {
  if (!Array.isArray(nodes)) return []
  const names = []
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const kind = node['__typename']
    const run = kind === 'CheckRun'
    const status = kind === 'StatusContext'
    if (!(run ? CHECK_FAILED.has(String(node.conclusion)) : status && STATUS_FAILED.has(String(node.state)))) continue
    const name = checkName(run ? node.name : node.context, secrets)
    if (!name) continue
    const url = checkUrl(run ? node.detailsUrl : node.targetUrl, secrets)
    names.push(url ? { name, url } : { name })
  }
  names.sort((a, b) => earlier(a.name, b.name) || earlier(a.url ?? '', b.url ?? ''))
  return names.slice(0, MOST_FAILING)
}

function checksOf(pull, errors, secrets) {
  const blocked = erred(errors, 'statusCheckRollup')
  if (!pull || typeof pull !== 'object' || !Object.hasOwn(pull, 'statusCheckRollup')) return blocked ? { state: 'unreadable' } : null
  const rollup = pull.statusCheckRollup
  if (rollup == null) return { state: blocked ? 'unreadable' : 'none' }
  if (typeof rollup !== 'object') return { state: 'unreadable' }
  const state = ROLLUP[String(rollup.state)]
  if (!state) return { state: 'unreadable' }
  const contexts = rollup.contexts && typeof rollup.contexts === 'object' ? rollup.contexts : {}
  const runs = countOf(contexts.checkRunCountsByState, CHECK_FAILED, CHECK_WAITING)
  const statuses = countOf(contexts.statusContextCountsByState, STATUS_FAILED, STATUS_WAITING)
  return {
    state,
    passed: runs.passed + statuses.passed,
    failed: runs.failed + statuses.failed,
    waiting: runs.waiting + statuses.waiting,
    failing: state === 'failed' ? failingOf(contexts.nodes, secrets) : [],
  }
}

function parsedOf(body) {
  try { return JSON.parse(body) } catch { return null }
}

function factsOf(pull, errors, secrets) {
  if (!pull || typeof pull !== 'object') return null
  const extra = {}
  if (!erred(errors, 'isDraft') && pull.isDraft === true) extra.draft = true
  if (!erred(errors, 'mergeable') && Object.hasOwn(pull, 'mergeable')) {
    const merge = MERGE[String(pull.mergeable)]
    if (merge) extra.merge = merge
  }
  if (!erred(errors, 'reviewDecision') && Object.hasOwn(pull, 'reviewDecision')) {
    const review = pull.reviewDecision == null ? 'none' : REVIEW[String(pull.reviewDecision)]
    if (review) extra.review = review
  }
  const checks = checksOf(pull, errors, secrets)
  if (checks) extra.checks = checks
  return extra
}

function connect({ repo, name, commands, signal, timeoutMs, log, secrets }) {
  const remote = repo?.remote ?? 'origin'
  let base = null
  let now = name
  const at = () => `github.com/${now}`

  async function runGit(args, { input, person } = {}) {
    const result = await start('git', commands, args, { cwd: repo.path, input, signal, timeoutMs, log, secrets, base, person })
    if (result.missing) throw new Failed('repo_missing', `Legan couldn't use git in the folder for ${name} on this computer. Check that git is installed and the folder is still there, then try again.`)
    return result
  }

  function gitFailure({ stderr, timedOut }, doing) {
    if (timedOut || OFFLINE.test(stderr)) return new Failed('github_unreachable', `This computer couldn't reach GitHub ${doing}. Check its connection, then try again.`)
    if (NO_SIGN_IN.test(stderr)) return new Failed('push_refused', `git on this computer isn't signed in to an account that can use ${name}. Sign in there, then try again.`)
    return new Failed('push_refused', withDetail(`GitHub refused ${doing}.`, stderr, secrets))
  }

  async function runGh(args, { input, failing = `GitHub couldn't answer about ${name}.` } = {}) {
    const result = await askingGh(commands, args, { input, signal, timeoutMs, log, secrets })
    if (result.code === 0) return result.stdout
    throw ghFailure(result, failing)
  }

  function ghFailure(result, failing = `GitHub couldn't answer about ${name}.`) {
    if (result.missing) return new Failed('gh_missing', 'The GitHub command line tool, gh, is not installed on this computer. Install it from cli.github.com and run "gh auth login", then try again.')
    if (result.code === 4 || SIGNED_OUT.test(result.stderr)) return new Failed('gh_signed_out', 'gh is signed out of GitHub on this computer. Run "gh auth login" there, then try again.')
    if (result.timedOut || OFFLINE.test(result.stderr)) return new Failed('github_unreachable', "This computer couldn't reach GitHub. Check its connection, then try again.")
    if (/could not resolve to a repository/i.test(result.stderr)) return new Failed('pull_request_refused', `The account signed in to gh on this computer can't see ${name}. Sign in with one that can, then try again.`)
    return new Failed('pull_request_refused', withDetail(failing, result.stderr, secrets))
  }

  const unreadable = () => new Failed('pull_request_refused', 'gh gave an answer Legan could not read. Update gh on this computer, then try again.')

  function defaultOf(seen) {
    if (!seen.defaultBranchRef?.name) throw new Failed('pull_request_refused', `${name} has no branch on GitHub yet, so there is nothing to open a pull request against.`)
    base = seen.defaultBranchRef.name
    return base
  }

  async function askGh(args) {
    const text = await runGh(args)
    try {
      return JSON.parse(text)
    } catch {
      throw unreadable()
    }
  }

  const askGraph = (text, fields, input) => {
    const [owner, repoName] = now.split('/')
    const ofRepository = text === OPEN ? [] : ['-f', `owner=${owner}`, '-f', `name=${repoName}`]
    return askingGh(commands, ['api', 'graphql', '--hostname', 'github.com', '-f', `query=${text}`, ...ofRepository, ...fields], { input, signal, timeoutMs, log, secrets })
  }

  const askPull = number => askGraph(FACTS, ['-F', `number=${number}`])

  const fetchPull = ({ number }) => runGit(['fetch', '--quiet', ...NO_FETCH_HEAD, remote, `refs/pull/${number}/head`])
  const isAncestor = (commit, of) => runGit(['merge-base', '--is-ancestor', commit, of])

  return {
    async checkRemote() {
      const named = [await runGit(['config', '--get-all', `remote.${remote}.url`]), await runGit(['config', '--get-all', `remote.${remote}.pushurl`])]
      const urls = named.flatMap(({ stdout }) => stdout.split('\n').filter(Boolean))
      if (!urls.length) throw new Failed('repo_missing', `The folder for ${name} on this computer has no git remote named ${remote}.`)
      const elsewhere = () => urls.some(url => ![`github.com/${name}`, at()].some(one => repositoryKey(url) === one.toLowerCase()))
      if (elsewhere()) await this.defaultBranch()
      if (elsewhere()) throw new Failed('repo_missing', `The folder for ${name} on this computer now points at another repository, so nothing was pushed. Point ${remote} back at ${name}, then try again.`)
    },
    async checkCommit(head) {
      const built = await builtHere(repo.path, head, { signal })
      if (signal?.aborted) throw new Stopped()
      if (!built) throw new Failed('commit_missing', `The accepted commit ${head.slice(0, 7)} is no longer in ${name} on this computer. Build the work order again to deliver it.`)
    },
    async checkSharedWorkflows(base, head) {
      if (!COMMIT.test(base) || !COMMIT.test(head)) throw new Failed('commit_missing', 'Legan couldn’t verify which files this delivery changes.')
      const checked = await runGit(['--no-replace-objects', 'diff-tree', '--quiet', '-r', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', base, head, '--', '.github'])
      if (checked.code === 1) throw new Failed('shared_workflows', SHARED_WORKFLOWS)
      if (checked.code !== 0) throw new Failed('commit_missing', 'Legan couldn’t verify which files this delivery changes.')
    },
    async checkSharedTarget(target, head) {
      const tip = await this.remoteHead(target)
      if (!COMMIT.test(tip ?? '')) throw new Failed('pull_request_refused', 'Legan couldn’t confirm the target branch for this shared delivery.')
      const fetched = await runGit(['fetch', '--quiet', ...NO_FETCH_HEAD, remote, `refs/heads/${target}`])
      if (fetched.code !== 0) throw gitFailure(fetched, 'to read the target branch')
      const base = await runGit(['--no-replace-objects', 'merge-base', tip, head])
      if (base.code !== 0) throw new Failed('commit_missing', 'Legan couldn’t verify which files this delivery changes.')
      await this.checkSharedWorkflows(base.stdout.trim(), head)
    },
    async defaultBranch() {
      const seen = await askGh(['repo', 'view', `github.com/${name}`, '--json', 'nameWithOwner,defaultBranchRef'])
      now = renamedTo(name, seen.nameWithOwner)
      return defaultOf(seen)
    },
    async remoteHead(branch) {
      const result = await runGit(['ls-remote', '--heads', remote, `refs/heads/${branch}`])
      if (result.code !== 0) throw gitFailure(result, 'to read its branches')
      return result.stdout.split('\n').map(l => l.split('\t')).find(([, ref]) => ref === `refs/heads/${branch}`)?.[0] ?? null
    },
    async checkTarget(target, head, branch) {
      const tip = await this.remoteHead(target)
      if (!COMMIT.test(tip ?? '') || target === branch) throw new Failed('pull_request_refused', `Choose an existing target branch other than ${branch}. Nothing was pushed.`)
      const fetched = await runGit(['fetch', '--quiet', ...NO_FETCH_HEAD, remote, `refs/heads/${target}`])
      if (fetched.code !== 0) throw gitFailure(fetched, 'to read the target branch')
      const range = await runGit(['--no-replace-objects', 'rev-list', '--max-count=2', head, `^${tip}`])
      if (range.code !== 0 || range.stdout.trim() !== head || await this.remoteHead(target) !== tip || (await runGit(['rev-parse', '--is-shallow-repository'])).stdout.trim() !== 'false') {
        throw new Failed('pull_request_refused', `Legan couldn’t verify that a pull request into ${target} would contain only the accepted commit. Nothing was pushed. Choose another branch.`)
      }
    },
    async checkReviewers(pull, reviewers) {
      try {
        const { reviewRequests, reviews } = await askGh(['pr', 'view', String(pull.number), '-R', at(), '--json', 'reviewRequests,reviews'])
        const known = new Set([...reviewRequests.map(request => request.login), ...reviews.map(review => review.author?.login)].filter(Boolean).map(login => login.toLowerCase()))
        const unasked = reviewers.filter(login => !known.has(login.toLowerCase()))
        return unasked.length ? { ...pull, unasked } : pull
      } catch (error) {
        if (error instanceof Stopped) throw error
        return { ...pull, unconfirmed: reviewers }
      }
    },
    async askReviewers(pull, reviewers) {
      const unasked = []
      for (const login of reviewers) {
        try {
          await runGh(['api', `repos/${now}/pulls/${pull.number}/requested_reviewers`, '--hostname', 'github.com', '-X', 'POST', '-f', `reviewers[]=${login}`])
        } catch (error) {
          if (error instanceof Stopped) throw error
          unasked.push(login)
        }
      }
      return unasked.length ? { ...pull, unasked } : pull
    },
    async onBranch(branch) {
      const result = await askGraph(ON_BRANCH, ['-f', `head=${branch}`, '-f', `ref=refs/heads/${branch}`])
      const repository = parsedOf(result.stdout)?.data?.repository
      if (result.code !== 0) throw ghFailure(result)
      if (!repository?.id || !Array.isArray(repository.pullRequests?.nodes)) throw unreadable()
      now = renamedTo(name, repository.nameWithOwner ?? name)
      return {
        id: repository.id,
        defaultBranch: defaultOf(repository),
        remoteHead: repository.ref?.target?.oid ?? null,
        pullRequests: repository.pullRequests.nodes.filter(pr => pr.headRefName === branch && !pr.isCrossRepository).map(pr => pullRequestOf(pr, name, now)),
      }
    },
    viewPull: number => askGh(['pr', 'view', String(number), '-R', at(), '--json', FIELDS]),
    async factsAbout(number) {
      const answer = parsedOf((await askPull(number)).stdout)
      return factsOf(answer?.data?.repository?.pullRequest, answer?.errors, secrets)
    },
    async lookAt(number) {
      const result = await askPull(number)
      const answer = parsedOf(result.stdout)
      const repository = answer?.data?.repository
      if (!repository?.pullRequest) throw result.code === 0 ? unreadable() : ghFailure(result)
      now = renamedTo(name, repository.nameWithOwner ?? name)
      return { raw: repository.pullRequest, pullRequest: pullRequestOf(repository.pullRequest, name, now), defaultBranch: defaultOf(repository), facts: factsOf(repository.pullRequest, answer.errors, secrets) }
    },
    async contains(pullRequest, head) {
      const fetched = await fetchPull(pullRequest)
      if (fetched.code !== 0) throw gitFailure(fetched, 'to read the pull request')
      return (await isAncestor(head, pullRequest.head)).code === 0
    },
    async hasLost(pullRequest, head) {
      if (!COMMIT.test(head) || pullRequest.head === head) return false
      await this.checkRemote()
      if ((await fetchPull(pullRequest)).code !== 0 || (await isAncestor(head, pullRequest.head)).code !== 1) return false
      return (await runGit(['rev-parse', '--is-shallow-repository'])).stdout.trim() === 'false'
    },
    async tipOf(number) {
      const seen = `refs/legan-pull/${number}`
      const fetched = await runGit(['fetch', '--quiet', ...NO_FETCH_HEAD, remote, `+refs/pull/${number}/head:${seen}`])
      if (fetched.code !== 0) throw gitFailure(fetched, 'to read the pull request')
      try {
        const read = await runGit(['rev-parse', '--verify', '--quiet', `${seen}^{commit}`])
        if (read.code !== 0 || !COMMIT.test(read.stdout.trim())) throw grewOn(number)
        return read.stdout.trim().toLowerCase()
      } finally {
        await runGit(['update-ref', '-d', seen])
      }
    },
    async treeOf(commit) {
      const read = await runGit(['rev-parse', '--verify', '--quiet', `${commit}^{tree}`])
      return read.code === 0 ? read.stdout.trim() : null
    },
    async verifyTarget(branch, base) {
      const tip = await this.remoteHead(branch)
      if (!tip || (await runGit(['fetch', '--quiet', ...NO_FETCH_HEAD, remote, `refs/heads/${branch}`])).code !== 0) throw new Failed('github_unreachable', `Couldn’t check ${branch}. Check GitHub and try again.`)
      const found = await isAncestor(base, tip)
      if (found.code === 1) throw new Failed('target_rewritten', `The commit used to resolve conflicts is no longer on ${branch}. Resolve again.`)
      if (found.code !== 0) throw new Failed('github_unreachable', `Couldn’t check the history of ${branch}. Check GitHub and try again.`)
    },
    async replay(head, parent, merged) {
      const shown = await runGit(['cat-file', 'commit', head])
      if (shown.code !== 0) throw new Failed('commit_missing', `The accepted commit ${head.slice(0, 7)} is no longer in ${name} on this computer. Build the work order again to deliver it.`)
      const cut = shown.stdout.indexOf('\n\n')
      const headers = cut < 0 ? [] : shown.stdout.slice(0, cut).split('\n')
      const message = cut < 0 ? '' : shown.stdout.slice(cut + 2)
      const tree = headers.find(line => line.startsWith('tree '))?.slice(5)
      const person = {}
      for (const line of headers) Object.assign(person, personEnv(line))
      if (!COMMIT.test(tree ?? '') || !person.GIT_AUTHOR_NAME || !person.GIT_COMMITTER_NAME) throw new Failed('commit_missing', `The accepted commit ${head.slice(0, 7)} is no longer in ${name} on this computer. Build the work order again to deliver it.`)
      if (merged && !headers.includes(`parent ${merged}`)) throw new Failed('commit_missing', 'The accepted result has a different base. Build again.')
      const made = await runGit(['commit-tree', tree, '-p', parent, ...(merged ? ['-p', merged] : []), '-F', '-'], { input: message, person })
      const id = made.stdout.trim().toLowerCase()
      if (made.code !== 0 || !COMMIT.test(id)) throw new Failed('commit_missing', withDetail(`Git couldn't copy the accepted commit ${head.slice(0, 7)} onto the pull request. Build the work order again to deliver it.`, made.stderr, secrets))
      return id
    },
    async ancestor(commit, of) {
      return (await isAncestor(commit, of)).code === 0
    },
    async push(head, branch, { refuse = moved(branch), absent = false } = {}) {
      const result = await runGit(['push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', ...(absent ? [`--force-with-lease=refs/heads/${branch}:`] : []), remote, `${head}:refs/heads/${branch}`])
      if (result.code === 0) return
      if (/\[rejected\]/.test(result.stdout + result.stderr)) throw refuse
      const refusal = result.stdout.split('\n').slice(0, -1).find(l => l.includes('[remote rejected]'))?.split('\t').at(-1) ?? ''
      throw gitFailure({ ...result, stderr: `${refusal}\n${result.stderr}` }, 'the push')
    },
    async open(repositoryId, { branch, base: onto, title, body, options }) {
      const result = await askGraph(OPEN, ['-f', `repositoryId=${repositoryId}`, '-f', `base=${onto}`, '-f', `head=${branch}`, '-f', `title=${title}`, '-F', 'body=@-', '-F', `draft=${options?.draft === true}`], body)
      const answer = parsedOf(result.stdout)
      const made = answer?.data?.createPullRequest?.pullRequest
      if (!made) throw ghFailure(result, 'GitHub refused the pull request.' + (options?.draft ? ' Check whether this repository supports drafts.' : ''))
      return { pullRequest: pullRequestOf(made, name, now), facts: factsOf(made, answer.errors, secrets) }
    },
  }
}

const moved = branch => new Failed('branch_moved', `The branch ${branch} on GitHub has commits that were not accepted here, so Legan left it alone. Remove that branch on GitHub, then try again.`)

function personEnv(line) {
  const kind = line.startsWith('author ') ? 'AUTHOR' : line.startsWith('committer ') ? 'COMMITTER' : null
  if (!kind) return null
  const match = /^(?:author|committer) (.*) <([^>\n]*)> (\d+) ([+-]\d{4})$/.exec(line)
  if (!match) return null
  return { [`GIT_${kind}_NAME`]: match[1], [`GIT_${kind}_EMAIL`]: match[2], [`GIT_${kind}_DATE`]: `${match[3]} ${match[4]}` }
}

const leftAlone = (number, state) => new Failed('pull_request_closed', `Pull request #${number} is ${state}, so Legan left it alone.`)

function checkFollow(onto, raw, branch) {
  const { number } = onto
  if (raw?.isCrossRepository === true) throw new Failed('pull_request_refused', `Pull request #${number} is from a fork, so Legan left it alone.`)
  const state = String(raw?.state).toLowerCase()
  if (state !== 'open') throw leftAlone(number, state)
  const target = onto.target ?? (onto.resolve && branch)
  if (target && raw.baseRefName !== target) throw new Failed('pull_request_moved', `Pull request #${number} now targets another branch. Check GitHub and build again.`)
}

export async function checkPullTarget(onto, branch, { repo, commands = {}, signal, log, secrets = [] }) {
  const name = REPOSITORY.exec(repo.key)?.[1]
  if (!name) throw new Failed('not_github', 'Legan resolves conflicts on GitHub only.')
  const github = connect({ repo, name, commands, signal, timeoutMs: TIMEOUT_MS, log, secrets })
  checkFollow(onto, await github.viewPull(onto.number), branch)
}

export async function lookAtPull(onto, { repo, commands = {}, signal, log, secrets = [] }) {
  const name = REPOSITORY.exec(repo.key)?.[1]
  if (!name) return null
  try {
    const seen = await connect({ repo, name, commands, signal, timeoutMs: LOOK_MS, log, secrets }).viewPull(onto.number)
    const state = String(seen?.state).toLowerCase()
    return state === 'merged' || state === 'closed' ? leftAlone(onto.number, state) : null
  } catch (error) {
    log(`couldn't look at pull request #${onto.number}: ${error.message}`)
    return null
  }
}

const grewOn = number => new Failed('pull_request_moved', `Pull request #${number} got new commits, so build again on top of them.`)

const SAID = { open: 'is open', merged: 'is merged', closed: 'is closed' }
const done = (pullRequest, text = `Pull request #${pullRequest.number} ${SAID[pullRequest.state]}.`) => ({ type: 'done', text, pullRequest })

const displayOf = name => firstPart(name.replace(/\s+/g, ' ').trim(), NAME_MAX).replace(/[`<>]/g, '')

const forShared = work => `${work.body}\n\nLegan opened this pull request from this computer’s GitHub account. Requested by \`${displayOf(work.requestedBy)}\`.`

async function deliverWork(work, { repo, commands, signal, onStep, checkAccess, timeoutMs, log, secrets }) {
  const [, name] = REPOSITORY.exec(work.repository) ?? []
  if (!name) throw new Failed('not_github', `Legan opens pull requests on GitHub only, and this work order uses ${work.repository}.`)
  if (!repo?.path || repo.key.toLowerCase() !== work.repository.toLowerCase()) throw new Failed('repo_missing', `${name} isn't added on this computer.`)
  const github = connect({ repo, name, commands, signal, timeoutMs, log, secrets })

  const options = work.options
  if (options !== undefined && (work.onto || work.pullRequest || !validOptions(options))) throw new Failed('pull_request_refused', 'Check the target branch and GitHub usernames. Nothing was pushed.')
  let base
  async function withFacts(pullRequest, known) {
    if (pullRequest.target) {
      base ??= await github.defaultBranch()
      if (pullRequest.target !== base) pullRequest.otherBranch = true
    }
    if (pullRequest.state !== 'open') return pullRequest
    try {
      return { ...pullRequest, ...known ?? await github.factsAbout(pullRequest.number) }
    } catch (error) {
      if (error instanceof Stopped) throw error
      return pullRequest
    }
  }

  if (work.pullRequest && !work.onto) {
    onStep('Reading the pull request')
    const { pullRequest, defaultBranch, facts } = await github.lookAt(work.pullRequest)
    const lost = await github.hasLost(pullRequest, work.head).catch(error => {
      if (error instanceof Stopped) throw error
      return false
    })
    const otherBranch = !!pullRequest.target && pullRequest.target !== defaultBranch
    return done({ ...pullRequest, ...(lost && { lost }), ...(otherBranch && { otherBranch }), ...(pullRequest.state === 'open' && facts) })
  }

  if (!COMMIT.test(work.head) || !isBuildBranch(work.branch)) throw new Failed('commit_missing', 'The accepted attempt has no commit to deliver. Build the work order again.')
  if (work.head === work.base) throw new Failed('no_changes', 'The accepted attempt changed nothing, so there is nothing to deliver.')

  onStep('Checking the repository')
  await github.checkRemote()
  await github.checkCommit(work.head)
  if (work.shared) await github.checkSharedWorkflows(work.base, work.head)
  const neverDefault = () => {
    if (work.branch === base) throw new Failed('push_refused', `${work.branch} is the default branch of ${name}. Legan never pushes to it.`)
  }

  async function followOnto() {
    const { number, head: seen } = work.onto
    const grew = grewOn(number)
    onStep('Reading the pull request')
    const [looked, tip] = await Promise.allSettled([github.lookAt(number), github.tipOf(number)])
    if (looked.status === 'rejected') throw looked.reason
    const { raw, pullRequest: pull } = looked.value
    base = looked.value.defaultBranch
    neverDefault()
    checkFollow(work.onto, raw, base)
    if (!isBuildBranch(pull.branch) || pull.branch === base) throw new Failed('push_refused', pull.branch === base ? `${pull.branch} is the default branch of ${name}. Legan never pushes to it.` : `Pull request #${number} is on ${pull.branch}, which is not a Legan branch, so nothing was pushed.`)
    if (tip.status === 'rejected') throw tip.reason
    const live = tip.value
    const ours = await github.treeOf(work.head)
    const there = await github.treeOf(seen)
    if (!ours) throw new Failed('commit_missing', `The accepted commit ${work.head.slice(0, 7)} is no longer in ${name} on this computer. Build the work order again to deliver it.`)
    if (!there) throw grew
    if (!work.onto.resolve && ours === there) throw new Failed('no_changes', 'The accepted attempt changes nothing compared with this pull request, so there is nothing to push.')
    const follow = await github.replay(work.head, seen, work.onto.resolve && work.base)
    const finish = async tip => {
      const { pullRequest: now, facts } = await github.lookAt(number)
      const behind = now.head === seen
      return done(await withFacts({ ...now, head: behind ? tip : now.head, pushed: follow }, behind ? {} : facts))
    }
    if (await github.ancestor(follow, live)) return finish(live)
    if (live !== seen) throw grew
    if (work.onto.resolve) await github.verifyTarget(work.onto.target ?? base, work.base)
    if (work.shared) await github.checkSharedWorkflows(seen, follow)
    onStep(`Pushing ${pull.branch}`)
    await checkAccess?.()
    await github.push(follow, pull.branch, { refuse: grew })
    onStep('Reading the pull request')
    return finish(follow)
  }

  if (work.onto) return followOnto()

  async function look(found) {
    const pullRequests = []
    for (const pr of found.pullRequests) if (pr.state === 'open' || pr.head === work.head || await github.contains(pr, work.head)) pullRequests.push(pr)
    const plan = planDelivery({ head: work.head, remoteHead: found.remoteHead, pullRequests })
    if (plan.step === 'link' && plan.grown && !await github.contains(plan.pullRequest, work.head)) throw moved(work.branch)
    if (plan.step === 'moved') throw moved(work.branch)
    if (plan.step === 'closed') throw new Failed('pull_request_closed', `Pull request #${plan.pullRequest.number} for this attempt was closed on GitHub. Reopen it there, then try again.`)
    return plan
  }

  const target = options?.target
  const linked = async (pull, created, facts) => {
    if (target && pull.state === 'open') {
      try {
        if (pull.target !== target || pull.head !== work.head) pull.targetChanged = true
        else await github.checkTarget(target, work.head, work.branch)
      } catch (error) {
        if (error instanceof Stopped) throw error
        pull.targetChanged = true
      }
    }
    if (options?.reviewers) {
      if (created && pull.state === 'open') {
        await checkAccess?.()
        pull = await github.askReviewers(pull, options.reviewers)
        facts = undefined
      } else pull = await github.checkReviewers(pull, options.reviewers)
    }
    return done(await withFacts(pull, facts))
  }
  const found = await github.onBranch(work.branch)
  base = found.defaultBranch
  neverDefault()
  if (work.shared) await github.checkSharedTarget(target ?? base, work.head)
  const plan = await look(found)
  if (plan.step === 'link') return linked(plan.pullRequest, false)
  if (target && plan.step === 'push') await github.checkTarget(target, work.head, work.branch)
  if (plan.step === 'push') {
    onStep(`Pushing ${work.branch}`)
    await checkAccess?.()
    await github.push(work.head, work.branch, { absent: true })
  }
  onStep('Opening the pull request')
  if (target) {
    try {
      await github.checkTarget(target, work.head, work.branch)
    } catch (error) {
      if (error instanceof Stopped) throw error
      throw new Failed('pull_request_refused', `The branch was pushed, but no pull request was opened. Legan couldn’t verify that only the accepted commit would go into ${target}. Check the target branch and try again.`)
    }
  }
  await checkAccess?.()
  const { made, refused = null } = await github.open(found.id, { ...work, ...(work.shared && { body: forShared(work) }), base: target ?? base }).then(made => ({ made }), refused => ({ refused }))
  if (refused instanceof Stopped) throw refused
  if (made?.pullRequest.head === work.head && made.pullRequest.branch === work.branch) return linked(made.pullRequest, true, made.facts)
  const after = await github.onBranch(work.branch).then(look).catch(error => { throw refused ?? error })
  if (after.step === 'link') return linked(after.pullRequest, !refused)
  throw refused ?? new Failed('pull_request_refused', "GitHub took the pull request but doesn't list it yet. Try again, and Legan will link it.")
}

export async function deliver(work, { repo = null, commands = {}, signal, onStep = () => {}, checkAccess, log, timeoutMs = TIMEOUT_MS, secrets = [] } = {}) {
  try {
    return await deliverWork(work, { repo, commands, signal, onStep, checkAccess, timeoutMs, log, secrets })
  } catch (error) {
    if (error instanceof Stopped || error?.code === 'factory_access_lost') return { type: 'stopped' }
    if (error instanceof Failed) return { type: 'failed', error: error.message, reason: error.reason }
    return { type: 'failed', error: redact(`Legan couldn't deliver this work: ${error.message}`), reason: 'pull_request_refused' }
  }
}
