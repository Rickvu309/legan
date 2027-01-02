import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { firstPart } from './cut.mjs'
import { foundIn } from './found.mjs'
import { git, gitSaid } from './git.mjs'
import { everyBuildReads, holds, installOf, mayOpen, nameProblem, real, toolFolders } from './reach.mjs'
import { sharedTools } from './shared.mjs'
import { redact } from './redact.mjs'
import { repository, unnamed } from './report.mjs'
import { sandboxLines } from './sandbox.mjs'
import { ANYWHERE, checkName, leganHere, usage } from './command.mjs'
import { MAX_REPO_NAME } from './home.mjs'
import { dropAllUnfinished } from './unfinished.mjs'

const URL_REMOTE = /^(?:https?|ssh|git(?:\+ssh)?):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i
const SCP_REMOTE = /^(?:[^@/\s]+@)?([^/:\s]{2,}):(?!\/)(.+)$/
const HOST = /^[a-z0-9][a-z0-9.-]*$/
const PART = /^[\w~][\w.~-]*$/
const MAX_KEY = 200
const MAX_CHECKS = 10
const MAX_COMMAND = 500
const MAX_TESTS = 10
const MAX_PATTERN = 200
const MAX_NAMES = 50
const REMOTE_MS = 20000

const USAGE = `Usage:
  legan repo add <folder> [options]     let Legan build work in this repository
      --install "<command>"             run this before the agent starts, with the internet
      --check "<command>"               run this after each build, without the internet. One that you
                                        list after an online check waits until that check runs
      --online-check "<command>"        run this with the internet. After a build it waits until you
                                        select "Run the online checks" in the review
      --serve "<command>"               run this to show your site, so the review has pictures of its pages.
                                        It must answer on the port in $PORT, and runs without the internet.
                                        Plain HTML files need no command
      --tests "<pattern>"               files that hold tests, such as "checks/**", beside the usual names
      --tools <folder>                  let builds read this folder, for a tool they need
      --env <NAME>                      let builds see this variable of the runner
      --name <name>                     what Legan calls it
  legan repo remove <folder or name>    stop letting it
  legan repo list                       what Legan may build in here

Without --install and --check, a new repository gets its install command from its
lockfile, and its checks from the test, lint, typecheck and build scripts in package.json.

A build can read only its own copy of the repository and the tools on this computer.
The install command runs on your default branch, and Legan keeps what it installs for later
attempts. To take it off, add the repository again with --install "". To take off every
variable, add it again with --env "", and to take off the command for the site, with --serve "".
Checks run in the order you give them. To change them, add the repository again with
all of its checks. What you leave out stays as it was. To start over, remove it first.`

export function repositoryKey(url) {
  if (typeof url !== 'string') return null
  const [, rawHost, rawPath] = URL_REMOTE.exec(url.trim()) ?? SCP_REMOTE.exec(url.trim()) ?? []
  if (!rawHost) return null
  const host = rawHost.toLowerCase().replace(/^(www|ssh)\.github\.com$/, 'github.com')
  const parts = rawPath.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean)
  if (!HOST.test(host) || !parts.length || !parts.every(part => PART.test(part))) return null
  const path = parts.join('/')
  const key = `${host}/${host === 'github.com' ? path.toLowerCase() : path}`
  return key.length <= MAX_KEY ? key : null
}

async function answer(args, cwd, options) {
  const { ok, stdout } = await git(args, { cwd, ...options })
  return ok ? stdout.trim() : ''
}

async function remoteOf(path) {
  const names = (await answer(['remote'], path)).split('\n').filter(Boolean)
  if (!names.length) throw new Error('This repository has no remote. Legan starts every build from the remote, so push it to one first.')
  if (names.length > 1 && !names.includes('origin')) throw new Error('This repository has several remotes and none is named origin. Name the one Legan should use origin.')
  const remote = names.includes('origin') ? 'origin' : names[0]
  const key = repositoryKey(await answer(['config', '--get', `remote.${remote}.url`], path)) ?? repositoryKey(await answer(['remote', 'get-url', remote], path))
  if (!key) throw new Error(`The remote ${remote} is not an address on a Git server, such as github.com/acme/app.`)
  return { remote, key }
}

const SIGNED_OUT = /could not read (?:Username|Password) for '(https?:[^']+)'|Authentication failed for '(https?:[^']+)'/i

export function signInHelp(stderr) {
  const [, asked, refused] = SIGNED_OUT.exec(stderr) ?? []
  const address = asked ?? refused
  if (!address || !URL.canParse(address)) return null
  const { host } = new URL(address)
  return host === 'github.com'
    ? 'Git on this computer isn’t signed in to GitHub. Run "gh auth login" and then "gh auth setup-git", then try again.'
    : `Git on this computer isn’t signed in to ${redact(host)}. Sign in there, then try again.`
}

export async function defaultBranchOf(path, remote, signal) {
  signal?.throwIfAborted()
  const { ok, missing, timedOut, stdout, stderr } = await git(['ls-remote', '--symref', remote, 'HEAD'], { cwd: path, timeout: REMOTE_MS, signal })
  signal?.throwIfAborted()
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(ok ? stdout : '')?.[1]
  if (branch) return branch
  if (ok) throw new Error(`The remote ${remote} has no default branch yet. Push a first commit to it.`)
  const error = new Error((!timedOut && !missing && signInHelp(stderr)) || `Couldn't reach the remote ${remote}: ${timedOut ? 'it took too long to answer' : missing ? 'Git is not installed' : redact(gitSaid(stderr))}`)
  error.detail = timedOut ? 'it took too long' : redact(stderr.trim())
  throw error
}

export async function unsupported(path, revision, env) {
  const has = async args => (await git(args, { cwd: path, env })).ok
  if (await has(['cat-file', '-e', `${revision}:.gitmodules`])) return 'This repository has submodules, and Legan can’t build those yet.'
  if (await has(['grep', '-qE', 'filter=lfs', revision, '--', ':(glob)**/.gitattributes'])) return 'This repository keeps files in Git LFS, and Legan can’t build those yet.'
  return null
}

async function identityProblem(path) {
  const [name, email] = await Promise.all(['user.name', 'user.email'].map(key => answer(['config', '--get', key], path)))
  return name && email ? null : 'Git has no name and email for this repository. Set them with git config user.name and git config user.email.'
}

async function localProblem(path) {
  if (await answer(['config', '--get-regexp', String.raw`^remote\..*\.promisor$`], path)) return 'This is a partial clone, so files can be missing from it. Clone the repository in full.'
  return await identityProblem(path) ?? await unsupported(path, 'HEAD')
}

export async function inspect(folder) {
  const path = resolve(folder)
  if (!existsSync(path)) throw new Error(`There is no folder at ${path}.`)
  const { ok, missing, stdout, stderr } = await git(['rev-parse', '--show-toplevel'], { cwd: path })
  if (missing) throw new Error('Git is not installed on this computer.')
  if (!ok) throw new Error(/dubious ownership/.test(stderr) ? `${path} belongs to another user, so Git won’t open it.` : `${path} is not a Git repository with files checked out.`)
  const top = stdout.trim()
  const { remote, key } = await remoteOf(top)
  const problem = await localProblem(top)
  if (problem) throw new Error(problem)
  return { key, path: top, remote, defaultBranch: await defaultBranchOf(top, remote), host: key.startsWith('github.com/') ? 'github' : 'other' }
}

const FOLDER_READ = 'Builds can read the folder this repository is in, so Legan doesn’t build it there. Move the repository to your home folder, outside any folder you opened with --tools, then add it again.'
const STORE_READ = 'Builds can read the folder with this repository’s Git data, so Legan doesn’t build it. Clone the repository into your home folder, outside any folder you opened with --tools, then add it again.'

const NOT_SAID = 'Git didn’t say where this repository keeps its data, so Legan doesn’t build it. Run git status in its folder and fix what Git says, then try again.'
const BESIDE_CODEX = 'Builds with Codex can read the folder that Codex is installed in, and this repository or its Git data is there. Move the repository to another folder and add it again, or build with Claude Code.'

function unquoted(path) {
  try {
    return path.startsWith('"') ? JSON.parse(path) : path
  } catch {
    return path
  }
}

const gitLines = async (args, path) => {
  const { ok, stdout, stderr } = await git(args, { cwd: path })
  return { ok, dead: /not a git repository/i.test(stderr), lines: stdout.split('\n').filter(Boolean) }
}

async function placesOf({ path }) {
  const [own, counted] = await Promise.all([
    gitLines(['rev-parse', '--git-dir', '--git-common-dir', '--git-path', 'objects', '--git-path', 'objects/pack'], path),
    gitLines(['-c', 'core.quotePath=false', 'count-objects', '-v'], path),
  ])
  const [gitDir, common, objects, packs] = own.lines
  const borrowed = counted.lines.filter(line => line.startsWith('alternate: ')).map(line => unquoted(line.slice('alternate: '.length)))
  const at = place => place ? real(resolve(path, place)) : null
  const store = [gitDir, common, objects, ...borrowed].map(at)
  return {
    folder: real(path), dead: own.dead,
    known: own.ok && counted.ok && store.every(Boolean),
    store: [...store, at(packs)].filter(Boolean),
  }
}

function readIn({ folder, store }, folders) {
  const opened = folders.map(real).filter(Boolean)
  if (opened.some(open => holds(open, folder))) return FOLDER_READ
  return store.some(place => opened.some(open => holds(open, place) || holds(place, open))) ? STORE_READ : null
}

const openedFor = ({ tools = [] }) => tools.filter(mayOpen)

const holdsSecret = (text, secrets) => secrets.some(secret => String(text).toLowerCase().includes(secret.toLowerCase()))

export function placeProblem(repo, repos = [], options) {
  return checkPlaces(repo, repos, placesOf, options)
}

export async function sharedRepoTools(repo, repos, programs = []) {
  const tools = repo.tools ?? []
  const stored = await Promise.all(repos.filter(one => existsSync(one.path)).map(placesOf))
  for (const place of stored) {
    if (!place.known) throw Object.assign(new Error(NOT_SAID), { reason: 'repo_unsupported' })
    if ([place.folder, ...place.store].some(everyBuildReads)) throw Object.assign(new Error(STORE_READ), { reason: 'repo_unsupported' })
  }
  sharedTools([...tools, ...programs], stored.flatMap(place => [place.folder, ...place.store]))
  return tools.map(mayOpen).filter(Boolean)
}

async function checkPlaces(repo, repos, lookup, { codex = null, secrets = [] } = {}) {
  const places = await lookup(repo)
  const problem = everyBuildReads(places.folder) ? FOLDER_READ : places.store.some(everyBuildReads) ? STORE_READ : readIn(places, toolFolders(repo.tools))
  if (problem) return problem
  if (!places.known) return NOT_SAID
  if (codex && readIn(places, installOf(codex))) return BESIDE_CODEX
  if (!openedFor(repo).length) return null
  for (const other of repos) {
    if (other.key === repo.key || !existsSync(other.path)) continue
    const named = holdsSecret(other.key, secrets) ? 'another repository' : other.key
    const theirs = await lookup(other)
    if (readIn(theirs, openedFor(repo))) return `Builds of this repository could read ${named} in a folder you opened with --tools. Move that repository to another folder, or remove this repository and add it again without that --tools folder.`
    if (!theirs.known && !theirs.dead) return `Git didn’t say where ${named} keeps its data, so Legan can’t tell if builds of this repository could read it. Run git status in the folder of that repository and fix what Git says, then try again.`
  }
  return null
}

async function problemOf(repo, repos, secrets, lookup = placesOf) {
  if (!existsSync(repo.path)) return 'The folder is gone from this computer.'
  try {
    const { ok, missing } = await git(['rev-parse', '--show-toplevel'], { cwd: repo.path })
    if (missing) return 'Git is not installed on this computer.'
    if (!ok) return 'The folder is no longer a Git repository.'
    const { key } = await remoteOf(repo.path)
    if (key !== repo.key) return 'The folder now belongs to another repository. Add it again on this computer.'
    return await checkPlaces(repo, repos, lookup, { secrets }) ?? await localProblem(repo.path)
  } catch (error) {
    return error.message
  }
}

const shownRepo = ({ key, name, defaultBranch, host, install, env, checks, tests }) => ({
  key, name, defaultBranch, host, ...(install && { install }), ...(env?.length && { env }), checks: checks.map(({ name: label, command, online }) => ({ name: label, command, online: online === true })), ...(tests?.length && { tests }),
})

export const hidesAddress = (repo, secrets) => !repository(shownRepo(repo), secrets) && !!repository(shownRepo(repo), [])

const notShown = () => `Not shown in Legan: its address holds a key that is saved on this computer. If that key is only a placeholder, add the AI address again under the same name, with another key, or with none if its program needs none. Then run ${leganHere()} restart.`

function toShow(repos, secrets, log) {
  const kept = repos.map(repo => ({ repo, shown: repository(shownRepo(repo), secrets, unnamed(log)) })).filter(({ shown }) => shown)
  if (kept.length < repos.length) log?.('A repository is not shown in Legan, because its address holds a key that is saved on this computer.')
  return kept
}

export const savedRepos = home => toShow(home.readRepos(), home.secrets()).map(({ shown }) => shown)

export async function reportRepos(home, log) {
  const repos = home.readRepos()
  const secrets = home.secrets()
  const places = new Map()
  const lookup = repo => {
    if (!places.has(repo.path)) places.set(repo.path, placesOf(repo))
    return places.get(repo.path)
  }
  return Promise.all(toShow(repos, secrets, log).map(async ({ repo, shown }) => {
    const problem = await problemOf(repo, repos, secrets, lookup)
    return { ...shown, ...(problem && { problem }) }
  }))
}

const SAVED = ['name', 'install', 'checks', 'serve', 'tests', 'tools', 'env']

const checkOf = ({ command, online }, secrets) => ({ name: checkName(command, secrets), command, online })
function checkLines(checks) {
  const first = checks.findIndex(({ online }) => online)
  return checks.map(({ command, online }, at) => `  ${command}${online ? '  (with the internet, waits until you select "Run the online checks")' : first >= 0 && at > first ? '  (waits for the check before it)' : ''}`)
}
const inShell = text => /["$`\\!]/.test(text) ? `'${text.replaceAll("'", `'\\''`)}'` : `"${text}"`

export const allowOnline = (repo, command) => [`${ANYWHERE} repo add`, repo.key, ...repo.checks.map(check => `${check.online || check.command === command ? '--online-check' : '--check'} ${inShell(check.command)}`)].join(' ')

const oneLine = command => command.length <= MAX_COMMAND && !/[\r\n\0]/.test(command)

export const installLines = repos => repos.filter(({ install, checks }) => !install && checks.some(({ online }) => online)).map(({ key }) =>
  `${key}: Add your install command with --install, so the agent can run your tests.`)

function toolsOf(folders) {
  return folders.map(folder => {
    const open = mayOpen(resolve(folder))
    if (!open) throw new Error(`Legan can't open ${resolve(folder)} to builds. It must exist, and it can't be your home folder, or a folder that holds, or is inside, Legan's own folder or your saved sign-ins.`)
    return open
  })
}

function foundLines({ install, checks, lock, unlocked }) {
  const what = install && checks ? 'these' : install ? 'the install command' : 'these checks'
  const where = [install && lock, checks && 'package.json'].filter(Boolean).join(' and ')
  const change = [install && '--install "<command>"', checks && '--check "<command>"'].filter(Boolean).join(' or ')
  return [
    (install || checks) && `Legan found ${what} in ${where}, and ran ${install && !checks ? 'nothing' : 'none of them'}. To change ${install && !checks ? 'it' : 'them'}, add the repository again with ${change}.`,
    unlocked && 'package.json names packages but there is no lockfile, so Legan installs nothing. Give the command with --install "<command>".',
  ].filter(Boolean)
}

const variables = names => `the variable${names.length === 1 ? '' : 's'} ${names.join(', ')}`

function namesOf(wanted) {
  const names = [...new Set(wanted.map(name => name.trim()).filter(Boolean))]
  if (names.length > MAX_NAMES) throw new Error(`A repository can have at most ${MAX_NAMES} variables.`)
  for (const name of names) {
    const problem = nameProblem(name)
    if (problem) throw new Error(`Legan can't open ${name} to builds, because ${problem}.${/=/.test(name) ? ' Give only the name, and set its value where the runner starts.' : ''}`)
  }
  return names
}

async function add(home, target, { asked, install, serve, name, tests, tools, env }, print) {
  const known = home.readRepos()
  const secrets = home.secrets()
  const folder = existsSync(resolve(target)) ? target : known.find(({ key }) => key === target)?.path ?? target
  const wanted = new Map(asked.map(({ command, online }) => [command.trim(), online]))
  const commands = [...wanted.keys()]
  if (commands.some(command => !command || !oneLine(command))) throw new Error(`A check is one command on one line, at most ${MAX_COMMAND} characters.`)
  if (commands.length > MAX_CHECKS) throw new Error(`A repository can have at most ${MAX_CHECKS} checks.`)
  if (install !== undefined && !oneLine(install.trim())) throw new Error(`The install command is one command on one line, at most ${MAX_COMMAND} characters.`)
  if (serve !== undefined && !oneLine(serve.trim())) throw new Error(`The command that serves your site is one command on one line, at most ${MAX_COMMAND} characters.`)
  const patterns = tests?.map(pattern => pattern.trim()).filter(Boolean)
  if (patterns && (patterns.length > MAX_TESTS || patterns.some(pattern => pattern.length > MAX_PATTERN || /[\p{Cc}]/u.test(pattern)))) throw new Error(`A repository can have at most ${MAX_TESTS} test patterns, each on one line and at most ${MAX_PATTERN} characters.`)
  const found = await inspect(folder)
  const before = known.find(({ key }) => key === found.key)
  const shownName = redact(name ?? '', secrets).trim()
  const findInstall = install === undefined && !before?.install && !before?.checks?.length
  const findChecks = !commands.length && !before?.checks?.length
  const seen = findInstall || findChecks ? await foundIn(found.path) : null
  const picked = { install: findInstall ? seen.install : undefined, checks: findChecks && seen.checks.length ? seen.checks : null }
  const checks = commands.length ? commands.map(command => ({ command, online: wanted.get(command) })) : picked.checks?.map(command => ({ command, online: false }))
  const given = {
    name: shownName.length > MAX_REPO_NAME ? `${firstPart(shownName, MAX_REPO_NAME - 1).trimEnd()}…` : shownName || null, install: install?.trim() ?? picked.install, serve: serve?.trim(),
    checks: checks?.map(check => checkOf(check, secrets)) ?? null, tests: patterns, tools: tools ? toolsOf(tools) : null, env: env ? namesOf(env) : null,
  }
  const kept = SAVED.map(option => [option, given[option] ?? before?.[option]]).filter(([, value]) => value?.length)
  const repo = { ...found, name: found.key.split('/').at(-1), checks: [], ...Object.fromEntries(kept) }
  const others = known.filter(({ key }) => key !== repo.key)
  const misplaced = await placeProblem(repo, others) ?? readIn(await placesOf(repo), others.flatMap(openedFor))
  if (misplaced) throw new Error(misplaced)
  home.writeRepos([...others, repo].sort((a, b) => a.key.localeCompare(b.key)))
  if (hidesAddress(repo, secrets)) print(`This repository is saved on this computer. ${notShown()}`)
  else print(`Legan may now build work in ${repo.key}, from its ${repo.defaultBranch} branch. Your files in ${repo.path} are never changed.`)
  if (repo.host === 'other') print('Legan opens pull requests only on github.com. Work you accept here stays on its own branch in this folder.')
  if (repo.install) print(`Before the agent starts it runs, with the internet: ${repo.install}`)
  if (repo.checks.length) for (const line of [`After each build it runs these checks${given.checks ? '' : ', as before'}:`, ...checkLines(repo.checks)]) print(line)
  else print('It has no checks yet. To have Legan run your tests after each build, add it again with --check "<command>".')
  if (seen) for (const line of foundLines({ ...picked, lock: seen.lock, unlocked: findInstall && seen.unlocked })) print(line)
  if (repo.serve) print(`For pictures of your pages it runs, without the internet: ${repo.serve}`)
  if (repo.env) print(`Builds can also see ${variables(repo.env)}.`)
  if (process.platform === 'darwin' && repo.checks.length) print('On macOS a check can still reach servers that run on this computer.')
  for (const line of await sandboxLines()) print(line)
  return 0
}

export async function dropCode(home) {
  for (const { path } of home.readRepos()) await dropAllUnfinished(path)
}

async function remove(home, named, print) {
  const repos = home.readRepos()
  const path = resolve(named)
  const exact = repos.filter(repo => repo.key === named || repo.path === path)
  const gone = exact.length ? exact : repos.filter(repo => repo.name === named)
  if (gone.length !== 1) throw new Error(gone.length ? `${gone.length} repositories are named ${named}. Use the folder instead.` : `Legan has no repository ${named} on this computer. Run ${leganHere()} repo list to see them.`)
  home.writeRepos(repos.filter(repo => repo !== gone[0]))
  const dropped = await dropAllUnfinished(gone[0].path)
  print(`Legan can no longer build in ${gone[0].key}. ${dropped ? `The unfinished code that Legan kept in ${gone[0].path} is removed. Your files and branches there stay.` : `Nothing in ${gone[0].path} was changed.`}`)
  return 0
}

async function list(home, print) {
  const repos = home.readRepos()
  const secrets = home.secrets()
  if (!repos.length) print(`Legan can’t build in any repository on this computer. Add one with: ${leganHere()} repo add <folder>`)
  const problems = await Promise.all(repos.map(repo => problemOf(repo, repos)))
  for (const [index, repo] of repos.entries()) {
    const { key, path, install, checks, serve, tests = [], tools = [], env = [] } = repo
    print(`${key} in ${path.replace(homedir(), '~')}`)
    if (hidesAddress(repo, secrets)) print(`  ${notShown()}`)
    if (problems[index]) print(`  Not usable: ${problems[index]}`)
    if (install) print(`  Installs with ${install}  (with the internet)`)
    for (const line of checks.length ? checkLines(checks) : ['  no checks']) print(line)
    if (serve) print(`  Shows its pages with ${serve}`)
    if (tests.length) print(`  Test files also match ${tests.join(', ')}`)
    if (tools.length) print(`  Builds can also read ${tools.map(folder => folder.replace(homedir(), '~')).join(', ')}`)
    if (env.length) print(`  Builds can also see ${variables(env)}`)
  }
  return 0
}

export async function repo(home, argv, print) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, tokens: true, options: { install: { type: 'string' }, serve: { type: 'string' }, check: { type: 'string', multiple: true }, 'online-check': { type: 'string', multiple: true }, tests: { type: 'string', multiple: true }, tools: { type: 'string', multiple: true }, env: { type: 'string', multiple: true }, name: { type: 'string' } } })
  } catch {
    print(usage(USAGE))
    return 64
  }
  const { positionals: [command, target, ...extra], values, tokens } = parsed
  const asked = tokens.filter(({ kind, name }) => kind === 'option' && /^(?:online-)?check$/.test(name)).map(({ name, value }) => ({ command: value, online: name === 'online-check' }))
  try {
    if (command === 'list' && !target) return await list(home, print)
    if (command === 'remove' && target && !extra.length) return await remove(home, target, print)
    if (command === 'add' && target && !extra.length) {
      if (process.platform === 'win32') throw new Error('Legan builds in repositories on Linux and macOS.')
      return await add(home, target, { ...values, asked }, print)
    }
  } catch (error) {
    print(error.message)
    return 1
  }
  print(usage(USAGE))
  return 64
}
