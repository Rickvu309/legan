import { spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { putGrok } from './grok.mjs'
import { readTool, writeTool } from './state.mjs'

const TEMPLATE = join(import.meta.dirname, '../fixtures/factory/stock-room')
export const REPOSITORY = 'acme/stock-room'
export const CHECKS = {
  passing: 'node --test',
  failing: 'node checks/low-stock.mjs',
  endless: 'node -e "setInterval(() => {}, 1000)"',
  absent: 'stock-room-lint --all',
}
export const COMPUTERS = ['build', 'account']
const SHIMS = { claude: 'claude.mjs', gh: 'gh.mjs', tailscale: 'tailscale.mjs', ssh: 'ssh.mjs', bwrap: 'bwrap.mjs', socat: 'bwrap.mjs' }
const CONTAINS = ['bwrap', 'socat']
const CODEX = { codex: 'codex.mjs' }

const quote = value => `'${String(value).replaceAll("'", `'\\''`)}'`
const PERSON = ['-c', 'user.name=Stock Room Owner', '-c', 'user.email=owner@stock-room.test']

export function git(cwd, ...args) {
  const done = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
  if (done.status !== 0) throw new Error(`git ${args.join(' ')} exited ${done.status}: ${done.stderr.trim()}`)
  return done.stdout.trim()
}

function shim(bin, name, env) {
  const path = join(bin, name)
  writeFileSync(path, `#!/bin/sh\n${env.join(' ')} exec ${quote(process.execPath)} ${quote(join(import.meta.dirname, { ...SHIMS, ...CODEX }[name]))} "$@"\n`)
  chmodSync(path, 0o755)
  return path
}

const loopback = (n, block = randomInt(1, 255)) => (process.platform === 'linux' ? `127.77.${block}.${n}` : '127.0.0.1')

export function makeComputer(home, { address = loopback(1), name = 'build-computer', remotes, peers = [], person = 'owner', codex = false, grok = false, real = false }) {
  const bin = join(home, 'bin')
  mkdirSync(bin, { recursive: true })
  const calls = join(home, 'agent-calls.jsonl')
  const env = [`STAND_IN_HOME=${quote(home)}`, `STAND_IN_REMOTES=${quote(remotes)}`, `STAND_IN_PERSON=${person}`]
  const at = Object.fromEntries(Object.keys({ ...SHIMS, ...(codex && CODEX) }).filter(tool => !(real && CONTAINS.includes(tool))).map(tool => [tool, shim(bin, tool, env)]))
  writeTool(home, 'tailscale', { address, name, peers })
  return {
    home, calls, address,
    env: {
      PATH: `${bin}:${process.env.PATH}`, LEGAN_HOME: join(home, '.legan'), LEGAN_CLAUDE: at.claude, LEGAN_CODEX: at.codex ?? join(home, 'no-codex'), LEGAN_GROK: join(home, 'no-grok'), LEGAN_GH: at.gh, LEGAN_TAILSCALE: at.tailscale,
      ACCEPTANCE_AGENT_CALLS: calls,
      ...(grok && { LEGAN_GROK: putGrok(home, person) }),
    },
  }
}

function settings(checkout, ssh) {
  git(checkout, 'config', 'core.sshCommand', quote(ssh))
  git(checkout, 'config', 'user.name', 'Stock Room Owner')
  git(checkout, 'config', 'user.email', 'owner@stock-room.test')
}

export function makeRepository(dir, { ssh }) {
  const remotes = join(dir, 'remotes')
  const remote = join(remotes, `${REPOSITORY}.git`)
  const checkout = join(dir, 'stock-room')
  mkdirSync(remote, { recursive: true })
  git(remote, 'init', '-q', '--bare', '-b', 'main')
  const hook = join(remote, 'hooks/pre-receive')
  mkdirSync(join(remote, 'hooks'), { recursive: true })
  writeFileSync(hook, '#!/bin/sh\n[ -e refuse-push ] || exit 0\necho "error: GH013: Repository rule violations found for this push." >&2\nexit 1\n')
  chmodSync(hook, 0o755)
  cpSync(TEMPLATE, checkout, { recursive: true })
  git(checkout, 'init', '-q', '-b', 'main')
  settings(checkout, ssh)
  git(checkout, 'remote', 'add', 'origin', `git@github.com:${REPOSITORY}.git`)
  git(checkout, 'add', '-A', ':!checks')
  git(checkout, 'commit', '-qm', 'Count the stock')
  git(checkout, 'add', '-A')
  git(checkout, 'commit', '-qm', 'Check the list of items to reorder')
  git(checkout, 'push', '-q', '-u', 'origin', 'main')
  writeFileSync(join(checkout, 'README.md'), '# Stock room\n\nThe owner is halfway through a new introduction.\n')
  writeFileSync(join(checkout, 'todo.txt'), 'Call the milk supplier\n')
  return { checkout, remotes, remote, key: `github.com/${REPOSITORY}` }
}

export const checkoutState = checkout => ({ head: git(checkout, 'rev-parse', 'HEAD'), branch: git(checkout, 'branch', '--show-current'), status: git(checkout, 'status', '--porcelain'), changes: git(checkout, 'diff', 'HEAD'), stashes: git(checkout, 'stash', 'list') })

export function makeBench(path, { codex = false, grok = false, real = false } = {}) {
  const dir = resolve(path)
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} is not empty; name a new folder`)
  const remotes = join(dir, 'remotes')
  const block = randomInt(1, 255)
  const names = COMPUTERS.map((name, i) => ({ name: `${name}-computer`, address: loopback(i + 1, block) }))
  const computers = Object.fromEntries(COMPUTERS.map((name, i) => [name, makeComputer(join(dir, name), { ...names[i], remotes, codex, real, grok: grok && name === 'account', person: i === 0 ? 'owner' : 'partner', peers: names.filter((_, other) => other !== i) })]))
  return { dir, ...makeRepository(dir, { ssh: join(dir, 'build/bin/ssh') }), computers }
}

export function checkoutThere({ dir, remote }) {
  const checkout = join(dir, 'stock-room-there')
  if (existsSync(checkout)) return checkout
  git(dir, 'clone', '-q', '--no-local', remote, checkout)
  settings(checkout, join(dir, 'account/bin/ssh'))
  git(checkout, 'remote', 'set-url', 'origin', `git@github.com:${REPOSITORY}.git`)
  return checkout
}

function elsewhere(dir, act) {
  const work = mkdtempSync(join(tmpdir(), 'stock-room-elsewhere-'))
  const remote = join(dir, 'remotes', `${REPOSITORY}.git`)
  try {
    git(work, 'clone', '-q', remote, 'copy')
    return act(join(work, 'copy'))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function commitElsewhere(copy, text) {
  writeFileSync(join(copy, 'CHANGES.md'), `${text}\n`)
  git(copy, 'add', '-A')
  git(copy, ...PERSON, 'commit', '-qm', text)
  return git(copy, 'rev-parse', 'HEAD')
}

const flag = dir => join(dir, 'remotes', `${REPOSITORY}.git`, 'refuse-push')
const lost = dir => [join(dir, 'remotes', `${REPOSITORY}.git`), join(dir, 'remotes', `${REPOSITORY}.lost`)]

export const REMOTE = {
  'refuse-push': { what: 'a repository rule refuses every push', act: dir => writeFileSync(flag(dir), '') },
  'accept-push': { what: 'pushes work again', act: dir => rmSync(flag(dir), { force: true }) },
  lose: { what: 'the repository is gone or cannot be reached', act: dir => renameSync(...lost(dir)) },
  restore: { what: 'the lost repository is back', act: dir => renameSync(...lost(dir).reverse()) },
  advance: { what: 'someone else pushes to main', act: dir => elsewhere(dir, copy => {
    const head = commitElsewhere(copy, 'Someone else changed main')
    git(copy, 'push', '-q', 'origin', 'main')
    return head
  }) },
  occupy: { what: 'someone else pushes their own commit to <branch>', act: (dir, branch) => elsewhere(dir, copy => {
    if (!branch) throw new Error('occupy needs a branch, such as occupy legan/wo-1-attempt-1')
    git(copy, 'checkout', '-q', '-b', branch)
    const head = commitElsewhere(copy, 'Someone else used this branch')
    git(copy, 'push', '-q', '--force', 'origin', branch)
    return head
  }) },
}

export function changeRemote(dir, action, branch) {
  if (!Object.hasOwn(REMOTE, action)) throw new Error(`no remote action ${action}; there are ${Object.keys(REMOTE).join(', ')}`)
  return REMOTE[action].act(resolve(dir), branch) ?? null
}

export const pullRequests = home => readTool(home, 'gh').pulls ?? []
