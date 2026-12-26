import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from './git.mjs'

const LIMITS = { each: 30_000, all: 120_000, against: 50, files: 50, name: 300, bytes: 8192 }
const LOWEST = [2, 38]
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const FAILED = /^(?:error|fatal): /m
const NO_FETCH = { GIT_NO_LAZY_FETCH: '1' }
const ALONE = { ...NO_FETCH, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' }

const isCommit = value => typeof value === 'string' && COMMIT.test(value)

class Unknown extends Error {
  constructor(why) {
    super(why)
    this.why = why
  }
}

function readable(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(bytes, 'latin1'))
  } catch {
    return bytes.replace(/[\x80-\xff]/g, byte => `\\x${byte.charCodeAt(0).toString(16).toUpperCase()}`)
  }
}

function shortened(name, most) {
  const letters = [...name]
  if (letters.length <= most) return name
  const start = Math.floor((most - 1) / 3)
  return `${letters.slice(0, start).join('')}…${letters.slice(start + 1 - most).join('')}`
}

function within(names, most) {
  let room = most - 1
  const end = names.findIndex((name, n) => (room -= Buffer.byteLength(JSON.stringify(name)) + 1) < 0 && n > 0)
  return end < 0 ? names : names.slice(0, end)
}

function collision(listed, commits, limits, hide) {
  const moved = new RegExp(`~(?:${commits.join('|')})(?:_\\d+)?$`)
  const files = [...new Set(listed.map(name => name.replace(moved, '')))].sort()
  const named = within(files.slice(0, limits.files).map(name => shortened(hide(readable(name)), limits.name)), limits.bytes)
  const more = files.length - named.length
  return { fits: false, files: named, ...(more > 0 && { more }) }
}

function answerOf({ ok, stdout, stderr, tooLong }, commits, limits, hide) {
  if (tooLong) throw new Unknown('failed')
  if (stderr.includes('refusing to merge unrelated histories')) throw new Unknown('history')
  if (/\b(?:unable to|could not|cannot) read\b/i.test(stderr)) throw new Unknown('history')
  if (FAILED.test(stderr)) throw new Unknown('failed')
  const [tree, ...rest] = stdout.split('\0')
  if (!isCommit(tree)) throw new Unknown('failed')
  if (ok) return { fits: true }
  const listed = rest.filter(Boolean)
  if (!listed.length) throw new Unknown('failed')
  return collision(listed, commits, limits, hide)
}

async function checkGit(ask) {
  const { missing, stdout } = await ask(['--version'])
  if (missing) throw new Unknown('failed')
  const [, version, major, minor] = stdout.match(/^git version ((\d+)\.(\d+)\S*)/) ?? []
  if (!version) throw new Unknown('failed')
  if (Number(major) < LOWEST[0] || (Number(major) === LOWEST[0] && Number(minor) < LOWEST[1])) throw new Unknown('git_old')
}

export async function trialMerges(folder, { result, against, signal, temp = tmpdir(), limits: given, hide = name => name } = {}) {
  signal?.throwIfAborted()
  const limits = { ...LIMITS, ...given }
  const end = performance.now() + limits.all
  let room
  const nothing = () => join(room, 'nothing')

  async function ask(args, { most = limits.all, ...options } = {}) {
    const left = Math.floor(Math.min(most, end - performance.now()))
    if (left <= 0) throw new Unknown('too_slow')
    const said = await git(args, { cwd: folder, env: NO_FETCH, signal, timeout: left, ...options })
    signal?.throwIfAborted()
    if (said.timedOut) throw new Unknown('too_slow')
    return said
  }
  const apart = (args, options) => ask(args, { cwd: room, env: { ...ALONE, GIT_CONFIG_GLOBAL: nothing(), GIT_DIR: room }, ...options })
  const has = async commit => (await apart(['cat-file', '-e', `${commit}^{commit}`])).ok

  async function prepare() {
    if (!isCommit(result)) throw new Unknown('failed')
    await checkGit(ask)
    const [objects, shallow, format] = await Promise.all([['--git-path', 'objects'], ['--git-path', 'shallow'], ['--show-object-format']].map(async args => {
      const { ok, stdout } = await ask(['rev-parse', '--path-format=absolute', ...args])
      if (!ok) throw new Unknown('failed')
      return stdout.replace(/\r?\n$/, '')
    }))
    room = await mkdtemp(join(temp, 'legan-fits-'))
    await writeFile(nothing(), '')
    if (!(await apart(['init', '-q', '--bare', '--template=', `--object-format=${format}`])).ok) throw new Unknown('failed')
    await writeFile(join(room, 'objects/info/alternates'), `${objects}\n`)
    await copyFile(shallow, join(room, 'shallow')).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!await has(result)) throw new Unknown('history')
  }

  async function compare(commit) {
    if (!isCommit(commit)) throw new Unknown('failed')
    if (!await has(commit)) throw new Unknown('history')
    const said = await apart(['-c', `core.attributesFile=${nothing()}`, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', result, commit], { most: limits.each, encoding: 'latin1' })
    return answerOf(said, [result, commit], limits, hide)
  }

  const or = async work => {
    try {
      return await work()
    } catch (error) {
      signal?.throwIfAborted()
      return { unknown: error instanceof Unknown ? error.why : 'failed' }
    }
  }

  try {
    const stopped = await or(prepare)
    const answers = []
    for (const [n, { name, commit }] of against.entries()) {
      const answer = stopped ?? (n < limits.against ? await or(() => compare(commit)) : { unknown: 'too_many' })
      answers.push({ name, ...answer })
    }
    return answers
  } finally {
    if (room) await rm(room, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {})
  }
}
