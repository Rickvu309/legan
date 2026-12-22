import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { git, lastLine } from './git.mjs'
import { redact } from './redact.mjs'
import { sandboxLines } from './sandbox.mjs'

const URL_REMOTE = /^(?:https?|ssh|git(?:\+ssh)?):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i
const SCP_REMOTE = /^(?:[^@/\s]+@)?([^/:\s]{2,}):(?!\/)(.+)$/
const HOST = /^[a-z0-9][a-z0-9.-]*$/
const PART = /^[\w~][\w.~-]*$/
const MAX_KEY = 200
const MAX_CHECKS = 10
const MAX_COMMAND = 500
const REMOTE_MS = 20000

const USAGE = `Usage:
  legan repo add <folder> [--check "<command>"]... [--name <name>]   let Legan build work in this repository
  legan repo remove <folder or name>                                 stop letting it
  legan repo list                                                    what Legan may build in here`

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

async function defaultBranchOf(path, remote) {
  const { ok, missing, timedOut, stdout, stderr } = await git(['ls-remote', '--symref', remote, 'HEAD'], { cwd: path, timeout: REMOTE_MS })
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(ok ? stdout : '')?.[1]
  if (branch) return branch
  if (ok) throw new Error(`The remote ${remote} has no default branch yet. Push a first commit to it.`)
  throw new Error(`Couldn't reach the remote ${remote}: ${timedOut ? 'it took too long to answer' : missing ? 'Git is not installed' : redact(lastLine(stderr))}`)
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

async function problemOf(repo) {
  if (!existsSync(repo.path)) return 'The folder is gone from this computer.'
  try {
    const { ok, missing } = await git(['rev-parse', '--show-toplevel'], { cwd: repo.path })
    if (missing) return 'Git is not installed on this computer.'
    if (!ok) return 'The folder is no longer a Git repository.'
    const { key } = await remoteOf(repo.path)
    if (key !== repo.key) return 'The folder now belongs to another repository. Add it again on this computer.'
    return await localProblem(repo.path)
  } catch (error) {
    return error.message
  }
}

export async function reportRepos(home) {
  return Promise.all(home.readRepos().map(async repo => {
    const problem = await problemOf(repo)
    const { key, name, defaultBranch, host, checks } = repo
    return { key, name, defaultBranch, host, checks: checks.map(check => ({ name: redact(check.name), command: redact(check.command) })), ...(problem && { problem }) }
  }))
}

const checkOf = command => ({ name: command.length > 80 ? `${command.slice(0, 79)}…` : command, command })
const checkLines = checks => checks.map(({ command }) => `  ${command}`)

async function add(home, folder, { check = [], name }, print) {
  const commands = [...new Set(check.map(command => command.trim()))]
  if (commands.some(command => !command || command.length > MAX_COMMAND || /[\r\n\0]/.test(command))) throw new Error(`A check is one command on one line, at most ${MAX_COMMAND} characters.`)
  if (commands.length > MAX_CHECKS) throw new Error(`A repository can have at most ${MAX_CHECKS} checks.`)
  const found = await inspect(folder)
  const repo = { ...found, name: name?.trim().slice(0, 100) || found.key.split('/').at(-1), checks: commands.map(checkOf) }
  const others = home.readRepos().filter(({ key }) => key !== repo.key)
  home.writeRepos([...others, repo].sort((a, b) => a.key.localeCompare(b.key)))
  print(`Legan may now build work in ${repo.key}, from its ${repo.defaultBranch} branch. Your files in ${repo.path} are never changed.`)
  if (commands.length) for (const line of ['After each build it runs these checks:', ...checkLines(repo.checks)]) print(line)
  else print('It has no checks yet. To have Legan run your tests after each build, add it again with --check "<command>".')
  for (const line of await sandboxLines()) print(line)
  return 0
}

function remove(home, named, print) {
  const repos = home.readRepos()
  const path = resolve(named)
  const exact = repos.filter(repo => repo.key === named || repo.path === path)
  const gone = exact.length ? exact : repos.filter(repo => repo.name === named)
  if (gone.length !== 1) throw new Error(gone.length ? `${gone.length} repositories are named ${named}. Use the folder instead.` : `Legan has no repository ${named} on this computer. Run legan repo list to see them.`)
  home.writeRepos(repos.filter(repo => repo !== gone[0]))
  print(`Legan can no longer build in ${gone[0].key}. Nothing in ${gone[0].path} was changed.`)
  return 0
}

async function list(home, print) {
  const repos = home.readRepos()
  if (!repos.length) print('Legan can’t build in any repository on this computer. Add one with: legan repo add <folder>')
  const problems = await Promise.all(repos.map(problemOf))
  for (const [index, { key, path, checks }] of repos.entries()) {
    print(`${key} in ${path.replace(homedir(), '~')}`)
    if (problems[index]) print(`  Not usable: ${problems[index]}`)
    for (const line of checks.length ? checkLines(checks) : ['  no checks']) print(line)
  }
  return 0
}

export async function repo(home, argv, print) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { check: { type: 'string', multiple: true }, name: { type: 'string' } } })
  } catch {
    print(USAGE)
    return 64
  }
  const { positionals: [command, target, ...extra], values } = parsed
  try {
    if (command === 'list' && !target) return await list(home, print)
    if (command === 'remove' && target && !extra.length) return remove(home, target, print)
    if (command === 'add' && target && !extra.length) {
      if (process.platform === 'win32') throw new Error('Legan builds in repositories on Linux and macOS. On Windows it does document work only.')
      return await add(home, target, values, print)
    }
  } catch (error) {
    print(error.message)
    return 1
  }
  print(USAGE)
  return 64
}
