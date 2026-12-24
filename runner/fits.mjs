import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, gitSaid } from './git.mjs'

const LIMITS = { each: 30_000, all: 120_000, against: 50, files: 50, name: 300 }
const LOWEST = [2, 38]
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const FAILED = /^(?:error|fatal): /m
const NO_FETCH = { GIT_NO_LAZY_FETCH: '1' }
const ALONE = { ...NO_FETCH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' }
const TOO_SLOW = 'There was not enough time to compare these two.'
const NO_FOLDER = 'Git couldn’t read this repository on this computer.'

const isCommit = value => typeof value === 'string' && COMMIT.test(value)

class Unknown extends Error {}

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

function collision(listed, commits, limits) {
  const moved = new RegExp(`~(?:${commits.join('|')})(?:_\\d+)?$`)
  const files = [...new Set(listed.map(name => name.replace(moved, '')))].sort()
  const more = files.length - limits.files
  return { fits: false, files: files.slice(0, limits.files).map(name => shortened(readable(name), limits.name)), ...(more > 0 && { more }) }
}

function answerOf({ ok, stdout, stderr, tooLong }, commits, limits) {
  if (tooLong) throw new Unknown('Too many files collide to list them.')
  if (stderr.includes('refusing to merge unrelated histories')) throw new Unknown('Git finds no shared starting commit for these two on this computer.')
  if (/\b(?:unable to|could not|cannot) read\b/i.test(stderr)) throw new Unknown('Part of this repository’s history is missing on this computer.')
  if (FAILED.test(stderr)) throw new Unknown(`Git couldn’t compare these two: ${gitSaid(stderr)}`)
  const [tree, ...rest] = stdout.split('\0')
  if (!isCommit(tree)) throw new Unknown('Git couldn’t compare these two.')
  if (ok) return { fits: true }
  const listed = rest.filter(Boolean)
  if (!listed.length) throw new Unknown('Git finds a conflict between these two but names no file.')
  return collision(listed, commits, limits)
}

async function checkGit(ask) {
  const { missing, stdout } = await ask(['--version'])
  if (missing) throw new Unknown('Git was not found on this computer.')
  const [, version, major, minor] = stdout.match(/^git version ((\d+)\.(\d+)\S*)/) ?? []
  if (!version) throw new Unknown('Git didn’t say which version it is.')
  if (Number(major) < LOWEST[0] || (Number(major) === LOWEST[0] && Number(minor) < LOWEST[1])) throw new Unknown(`Comparing results needs Git ${LOWEST.join('.')} or newer, and this computer has ${version}.`)
}

export async function trialMerges(folder, { result, against, signal, temp = tmpdir(), limits: given } = {}) {
  signal?.throwIfAborted()
  const limits = { ...LIMITS, ...given }
  const end = Date.now() + limits.all
  let room

  async function ask(args, { most = limits.all, ...options } = {}) {
    const left = Math.min(most, end - Date.now())
    if (left <= 0) throw new Unknown(TOO_SLOW)
    const said = await git(args, { cwd: folder, env: NO_FETCH, signal, timeout: left, ...options })
    signal?.throwIfAborted()
    if (said.timedOut) throw new Unknown(TOO_SLOW)
    return said
  }
  const apart = (args, options) => ask(args, { cwd: room, env: { ...ALONE, GIT_DIR: room }, ...options })
  const has = async commit => (await apart(['cat-file', '-e', `${commit}^{commit}`])).ok

  async function prepare() {
    if (!isCommit(result)) throw new Unknown('The result has no full commit id.')
    await checkGit(ask)
    const [objects, shallow, format] = await Promise.all([['--git-path', 'objects'], ['--git-path', 'shallow'], ['--show-object-format']].map(async args => {
      const { ok, stdout } = await ask(['rev-parse', '--path-format=absolute', ...args])
      if (!ok) throw new Unknown(NO_FOLDER)
      return stdout.replace(/\r?\n$/, '')
    }))
    room = await mkdtemp(join(temp, 'legan-fits-'))
    if (!(await apart(['init', '-q', '--bare', '--template=', `--object-format=${format}`])).ok) throw new Unknown(NO_FOLDER)
    await writeFile(join(room, 'objects/info/alternates'), `${objects}\n`)
    await copyFile(shallow, join(room, 'shallow')).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!await has(result)) throw new Unknown('The result’s commit is not on this computer.')
  }

  async function compare(commit) {
    if (!isCommit(commit)) throw new Unknown('This one has no full commit id.')
    if (!await has(commit)) throw new Unknown('This commit is not on this computer.')
    const said = await apart(['-c', `core.attributesFile=${devNull}`, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', result, commit], { most: limits.each, encoding: 'latin1' })
    return answerOf(said, [result, commit], limits)
  }

  const or = async work => {
    try {
      return await work()
    } catch (error) {
      signal?.throwIfAborted()
      return { unknown: error instanceof Unknown ? error.message : 'This computer couldn’t prepare the comparison.' }
    }
  }

  try {
    const stopped = await or(prepare)
    const answers = []
    for (const [n, { name, commit }] of against.entries()) {
      const answer = stopped ?? (n < limits.against ? await or(() => compare(commit)) : { unknown: `Only the first ${limits.against} are compared at once.` })
      answers.push({ name, ...answer })
    }
    return answers
  } finally {
    if (room) await rm(room, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {})
  }
}
