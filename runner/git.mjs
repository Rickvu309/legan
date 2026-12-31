import { execFile } from 'node:child_process'
import { devNull } from 'node:os'
import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

const SETTINGS = { 'core.hooksPath': devNull, 'core.fsmonitor': 'false', 'gc.auto': '0', 'maintenance.auto': 'false' }
export const settingsInEnv = Object.fromEntries([['GIT_CONFIG_COUNT', String(Object.keys(SETTINGS).length)], ...Object.entries(SETTINGS).flatMap(([key, value], n) => [[`GIT_CONFIG_KEY_${n}`, key], [`GIT_CONFIG_VALUE_${n}`, value]])])
const QUIET = Object.entries(SETTINGS).flatMap(([key, value]) => ['-c', `${key}=${value}`])
const MAX_OUTPUT = 256 * 1024 * 1024
const MAX_TOGETHER = 8 * 1024 * 1024
const MAX_HEADER = 128
const MAX_FAILED = 20

export const ownEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)))

const TAKES_THE_NEXT = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'])
const WRITES_TO_A_REMOTE = new Set(['push', 'send-pack'])

export function refusePush(args) {
  let at = 0
  while (args[at]?.startsWith('-')) at += TAKES_THE_NEXT.has(args[at]) ? 2 : 1
  if (WRITES_TO_A_REMOTE.has(args[at])) throw new Error(`Legan sends nothing to a remote here, so it does not run git ${args[at]}.`)
}

export function git(args, { cwd, env, timeout = 30000, signal, encoding = 'utf8', input, maxBuffer = MAX_OUTPUT } = {}) {
  return new Promise(ok => {
    refusePush(args)
    const options = {
      cwd, timeout, signal, encoding, windowsHide: true, maxBuffer, killSignal: 'SIGKILL',
      env: { ...ownEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C', ...env },
    }
    const child = execFile('git', [...QUIET, ...args], options, (error, stdout, stderr) => {
      ok({ ok: !error, missing: error?.code === 'ENOENT', tooLong: error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', timedOut: !!error?.killed && !signal?.aborted, stdout, stderr: String(stderr) })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

export function fileReader({ signal, log = () => {}, together: limit = MAX_TOGETHER, ...options }) {
  let waiting = []
  let reading = false
  let failed = 0

  async function ask(args, more) {
    signal?.throwIfAborted()
    if (failed === MAX_FAILED) return null
    const said = await git(args, { ...options, signal, ...more })
    signal?.throwIfAborted()
    if (!said.ok) log(`couldn't read a changed file${++failed === MAX_FAILED ? ', and reads no more of them' : ''}`)
    return said
  }

  async function through(how, files) {
    const found = new Map()
    let left = files
    while (left.length) {
      const said = await ask(['cat-file', how], { input: left.map(({ id }) => `${id}\n`).join(''), encoding: 'latin1', maxBuffer: (how === '--batch' ? limit : 0) + left.length * MAX_HEADER })
      if (!said) break
      let at = 0
      let done = 0
      for (const file of left) {
        const start = said.stdout.indexOf('\n', at) + 1
        const size = start && / blob (\d+)$/.exec(said.stdout.slice(at, start - 1))?.[1]
        const end = size && how === '--batch' ? start + Number(size) + 1 : start
        if (!start || end > said.stdout.length) break
        if (size) found.set(file, how === '--batch' ? Buffer.from(said.stdout.slice(start, end - 1), 'latin1').toString().trim() : Number(size))
        at = end
        done++
      }
      left = said.ok ? [] : left.slice(done + 1)
    }
    return found
  }

  async function alone(file) {
    const said = await ask(['cat-file', 'blob', file.id])
    file.resolve(said?.ok ? said.stdout.trim() : null)
  }

  async function together(files) {
    const texts = await through('--batch', files)
    for (const file of files) file.resolve(texts.get(file) ?? null)
  }

  async function read(files) {
    const sizes = await through('--batch-check', files)
    let group = []
    let room = limit
    for (const file of files) {
      const size = sizes.get(file)
      if (size === undefined) file.resolve(null)
      else if (size > limit) await alone(file)
      else {
        if (size > room) {
          await together(group)
          group = []
          room = limit
        }
        group.push(file)
        room -= size
      }
    }
    if (group.length) await together(group)
  }

  async function readAll() {
    await Promise.resolve()
    while (waiting.length) {
      const files = waiting
      waiting = []
      await read(files).catch(error => files.forEach(({ reject }) => reject(error)))
    }
    reading = false
  }

  return id => id ? new Promise((resolve, reject) => {
    waiting.push({ id, resolve, reject })
    if (reading) return
    reading = true
    readAll()
  }) : Promise.resolve(null)
}

const BRANCHES = 'refs/heads/legan/'
const KEPT = 'refs/legan/'

async function buildRefs(folder, options) {
  const { ok, stdout } = await git(['for-each-ref', '--format=%(objectname) %(refname)', BRANCHES, KEPT], { cwd: folder, ...options })
  const refs = ok ? stdout.split('\n').filter(Boolean).map(line => line.split(' ')) : []
  const under = prefix => new Map(refs.filter(([, ref]) => ref.startsWith(prefix)).map(([commit, ref]) => [ref.slice(prefix.length), commit]))
  return { ok, branches: under(BRANCHES), kept: under(KEPT) }
}

export async function builtCommits(folder, options) {
  const { ok, branches, kept } = await buildRefs(folder, options)
  return ok ? new Set([...branches].flatMap(([name, tip]) => [tip, kept.get(name) ?? tip])) : null
}

export const builtHere = async (folder, commit, options) => !!(await builtCommits(folder, options))?.has(commit)

export const isWhole = async (folder, commit) => (await git(['rev-list', '--objects', '--quiet', commit, `^${commit}^1`], { cwd: folder })).ok

export async function keepBuilt(folder, branch, commit) {
  const { branches, kept } = await buildRefs(folder)
  const stale = [...kept].filter(([name]) => !branches.has(name))
  if (stale.length) {
    const input = stale.map(([name, tip]) => `delete ${KEPT}${name}\0${tip}\0`).join('')
    const { ok } = await git(['update-ref', '--no-deref', '--stdin', '-z'], { cwd: folder, input })
    if (!ok) for (const [name, tip] of stale) await git(['update-ref', '--no-deref', '-d', `${KEPT}${name}`, tip], { cwd: folder })
  }
  await git(['update-ref', `refs/${branch}`, commit], { cwd: folder })
}

export const gitSaid = stderr => lastLine(redact(stderr).split('\n').filter(line => /^(?:fatal|error|ERROR|ssh|remote|kex_exchange_identification):/.test(line)).join('\n')) || lastLine(stderr)

export function lastLine(text) {
  const line = redact(text).trim().split('\n').findLast(line => line.trim())?.trim() ?? ''
  return line.length > 300 ? firstPart(line, 300).replace(/\S+$/, '').trim() || '[too long to show]' : line
}

const BRANCH = /^legan\/[a-z0-9](?:[a-z0-9_-]|\.(?!\.|$|lock$))*$/i
export const isBuildBranch = name => typeof name === 'string' && name.length <= 100 && BRANCH.test(name)

export function branchOf({ key, attempt, branch }) {
  const own = `legan/${key.toLowerCase()}-attempt-${attempt}`
  return isBuildBranch(branch) && branch.startsWith(`${own}-`) && /^[a-z0-9]{4,12}$/.test(branch.slice(own.length + 1)) ? branch : own
}
