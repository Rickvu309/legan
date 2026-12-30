import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { LIMITS, ProxyFailure, plain } from './proxy-wire.mjs'
import { hiding, redact } from './redact.mjs'

const NOTHING_ELSE = ['-c', 'core.hooksPath=' + devNull, '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', '-c', 'core.excludesFile=' + devNull, '-c', 'core.attributesFile=' + devNull, '-c', 'protocol.allow=never', '-c', 'core.bigFileThreshold=64m']
const GIT_MS = 5 * 60_000
const ENDING_MS = 10_000
const AS_SENT = '* -text -ident -filter -working-tree-encoding\n'
const TREE = /^([0-9a-f]{40}|[0-9a-f]{64})$/

export const isTree = value => typeof value === 'string' && TREE.test(value)

function gitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
  return { ...env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOC_LIMIT: '256m', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' }
}

const git = (args, options = {}) => spawn('git', [...NOTHING_ELSE, ...args], { env: gitEnv(), windowsHide: true, ...options })

function run(args, { input, ...options } = {}) {
  return new Promise((ok, no) => {
    const child = execFile('git', [...NOTHING_ELSE, ...args], { env: gitEnv(), windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) no(new Error(redact(String(stderr)).trim().split('\n').at(-1) || error.message, { cause: error }))
      else ok(String(stdout))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

async function ended(child, what, secrets) {
  let stderr = ''
  child.stderr?.on('data', chunk => { stderr = hiding(child, secrets).tail(chunk, 2000) })
  const [code] = await once(child, 'close').catch(error => { throw new Error(`${what}: ${error.message}`, { cause: error }) })
  if (code !== 0) throw new Error(`${what}: ${stderr.trim().split('\n').at(-1) || `git ended with ${code}`}`)
}

const megabytes = bytes => `${Math.round(bytes / 1024 / 1024)} MB`

export function tooLarge(what, limits = LIMITS) {
  return new ProxyFailure('tree_too_large', `This repository is too large to send to another computer: ${what}. The limits are ${megabytes(limits.tree)} of files, ${limits.files} files and ${megabytes(limits.pack)} compressed. Use an account on the computer that has the repository.`)
}

function measure(listing, limits) {
  const sizes = listing.split('\0').filter(Boolean).map(line => Number(line.split(/\s+/, 4)[3]) || 0)
  const bytes = sizes.reduce((sum, size) => sum + size, 0)
  if (sizes.length > limits.files) throw tooLarge(`it has ${sizes.length} files`, limits)
  if (bytes > limits.tree) throw tooLarge(`its files take ${megabytes(bytes)}`, limits)
}

export async function packTree(cwd, base, limits = LIMITS, secrets = []) {
  const tree = (await run(['rev-parse', '--verify', '--end-of-options', `${base}^{tree}`], { cwd })).trim()
  measure(await run(['ls-tree', '-r', '-l', '-z', tree], { cwd }), limits)
  async function* chunks() {
    const child = git(['pack-objects', '--revs', '--stdout', '-q'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    const done = ended(child, 'Couldn’t pack the repository', secrets)
    done.catch(() => {})
    child.stdin.on('error', () => {})
    child.stdin.end(`${tree}\n`)
    let sent = 0
    try {
      for await (const chunk of child.stdout) {
        sent += chunk.length
        if (sent > limits.pack) throw tooLarge(`it takes more than ${megabytes(limits.pack)} compressed`, limits)
        yield chunk
      }
      await done
    } finally {
      child.kill()
    }
  }
  return { tree, chunks: chunks() }
}

export async function fileHolding(chunks, files, values, most) {
  const longest = Math.max(...values.map(value => value.length))
  let bytes = Buffer.alloc(0)
  let left = 0
  let at = -1
  let total = 0
  for await (const chunk of chunks) {
    bytes = Buffer.concat([bytes, chunk])
    for (;;) {
      if (!left) {
        const end = bytes.indexOf('\n')
        if (end < 0) break
        left = Number(bytes.toString('latin1', 0, end).split(' ')[2]) + 1
        if (!left) throw new Error('Couldn’t read what the agent changed.')
        total += left
        if (total > most) throw new ProxyFailure('patch_refused', `The changed files take more than ${megabytes(most)}, which is too much to check for saved keys, so nothing was sent back.`)
        bytes = bytes.subarray(end + 1)
        at++
      }
      const content = bytes.subarray(0, left)
      if (values.some(value => content.includes(value))) return files[at]
      const read = content.length === left ? left : Math.max(0, content.length - longest + 1)
      bytes = bytes.subarray(read)
      left -= read
      if (left) break
    }
  }
  if (at + 1 < files.length || left) throw new Error('Couldn’t read what the agent changed.')
  return null
}

export async function receiveTree(dir, { limits = LIMITS, signal, gitMs = GIT_MS, endingMs = ENDING_MS, secrets } = {}) {
  const held = { signal, killSignal: 'SIGKILL', timeout: gitMs }
  const store = join(dir, 'git')
  const work = join(dir, 'work')
  await mkdir(work, { mode: 0o700 })
  let index = null
  let done = null
  let broken = null
  let got = 0

  async function take(chunk) {
    if (broken) throw broken
    if (!index.stdin.write(chunk)) await Promise.race([once(index.stdin, 'drain'), done])
  }

  async function orRefused(step) {
    try {
      await step
    } catch (error) {
      const refused = cause => new ProxyFailure('proxy_cut', 'The copy of the repository arrived damaged, or holds something Git doesn’t allow.', { cause })
      const failure = await Promise.race([done.then(() => null, refused), sleep(endingMs, error, { ref: false })])
      signal?.throwIfAborted()
      if (failure) throw failure
    }
  }

  async function noKeys(tree, known) {
    if (!known.length) return
    const parts = (await inWork(['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '-z', tree])).split('\0')
    const changed = parts.flatMap((entry, at) => at % 2 === 0 && entry ? [{ path: parts[at + 1], id: entry.split(' ')[3] }] : []).filter(({ id }) => !/^0+$/.test(id))
    if (!changed.length) return
    if (changed.some(({ path }) => known.some(secret => path.includes(secret)))) throw holdsKey('The name of a file')
    const child = git([`--git-dir=${store}`, 'cat-file', '--batch'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], ...held })
    const done = ended(child, 'Couldn’t check what the agent changed', secrets)
    done.catch(() => {})
    child.stdin.on('error', () => {})
    child.stdin.end(changed.map(({ id }) => `${id}\n`).join(''))
    try {
      const file = await fileHolding(child.stdout, changed, known.map(secret => Buffer.from(secret)), limits.tree)
      if (file) throw holdsKey(file.path.length > 200 || redact(file.path, known) !== file.path ? 'A file' : `The file ${file.path}`)
      await done
    } finally {
      child.kill()
    }
  }

  const inWork = args => run([`--git-dir=${store}`, `--work-tree=${work}`, ...args], { cwd: work, ...held })

  return {
    work,
    async write(chunk, format) {
      if (!index) {
        await run(['init', '-q', '--bare', '--template=', `--object-format=${format}`, store], { cwd: dir, ...held })
        await mkdir(join(store, 'info'), { recursive: true })
        await writeFile(join(store, 'info/attributes'), AS_SENT)
        index = git([`--git-dir=${store}`, 'index-pack', '--stdin', '--strict', '--threads=1', `--max-input-size=${limits.pack}`], { cwd: dir, stdio: ['pipe', 'ignore', 'pipe'], signal, killSignal: 'SIGKILL' })
        done = ended(index, 'The copy of the repository arrived damaged', secrets)
        done.catch(() => {})
        index.stdin.on('error', error => { broken ??= error })
      }
      got += chunk.length
      if (got > limits.pack) throw tooLarge(`it takes more than ${megabytes(limits.pack)} compressed`, limits)
      await orRefused(take(chunk))
    },
    async checkout(tree) {
      if (!index) throw new Error('No copy of the repository arrived.')
      index.stdin.end()
      await orRefused(done)
      measure(await inWork(['ls-tree', '-r', '-l', '-z', tree]), limits)
      await inWork(['read-tree', '-u', '--reset', tree])
    },
    async *patch(tree, known = secrets ?? []) {
      await dropNestedGit(work)
      await inWork(['add', '-A', '--', '.'])
      await noKeys(tree, known)
      const child = git([`--git-dir=${store}`, `--work-tree=${work}`, 'diff', '--cached', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', tree], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'], signal, killSignal: 'SIGKILL' })
      const closed = ended(child, 'Couldn’t read what the agent changed', secrets)
      closed.catch(() => {})
      try {
        yield* child.stdout
        await closed
      } finally {
        child.kill()
      }
    },
  }
}

const holdsKey = what => new ProxyFailure('change_holds_key', `${what} holds a key that is saved on the computer with the account, so nothing was sent back. Say in the work order that this key must not be in any file or file name, then build again.`)

async function dropNestedGit(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.name.toLowerCase() === '.git') await rm(path, { recursive: true, force: true })
    else if (entry.isDirectory()) await dropNestedGit(path)
  }
}

export async function patchInto(cwd, tree, limits = LIMITS, secrets = []) {
  const dir = await mkdtemp(join(tmpdir(), 'legan-patch-'))
  const file = join(dir, 'patch')
  const saved = await open(file, 'wx', 0o600)
  let got = 0
  const refused = message => new ProxyFailure('patch_refused', message)
  const tooMuch = () => refused(`The changes from the other computer are larger than ${megabytes(limits.patch)}, so they were not taken over.`)

  async function measureChanges() {
    const objects = join(dir, 'objects')
    await mkdir(objects)
    const own = (await run(['rev-parse', '--path-format=absolute', '--git-path', 'objects'], { cwd })).trim()
    const env = { ...gitEnv(), GIT_INDEX_FILE: join(dir, 'index'), GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: own }
    const trial = (args, input) => run(args, { input, cwd, env, timeout: GIT_MS, killSignal: 'SIGKILL' })
    await trial(['read-tree', tree])
    await trial(['apply', '--cached', '--binary', '--whitespace=nowarn', '--allow-empty', file])
    measure(await trial(['ls-tree', '-r', '-l', '-z', (await trial(['write-tree'])).trim()]), limits)
    const changed = (await trial(['diff-index', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', tree])).split('\0').filter(part => part.startsWith(':'))
    const kept = changed.map(line => line.split(' ')).filter(([, , , , kind]) => kind !== 'D')
    if (kept.some(([, mode]) => mode === '160000')) throw refused('The changes from the other computer add another Git repository, so they were not taken over.')
    const sizes = await trial(['cat-file', '--batch-check=%(objectsize)'], kept.map(([, , , id]) => `${id}\n`).join(''))
    if (sizes.split('\n').reduce((sum, size) => sum + Number(size), 0) > limits.patch) throw tooMuch()
  }

  return {
    async write(chunk) {
      got += chunk.length
      if (got > limits.patch) throw tooMuch()
      await saved.write(chunk)
    },
    async apply() {
      await saved.close()
      try {
        await measureChanges()
        await run(['apply', '--binary', '--whitespace=nowarn', '--allow-empty', file], { cwd, timeout: GIT_MS, killSignal: 'SIGKILL' })
      } catch (error) {
        throw error.reason === 'patch_refused' ? error : refused(`Couldn’t apply the changes from the other computer: ${plain(error.message.replaceAll(dir, ''), 300, secrets)}`)
      }
    },
    async drop() {
      await saved.close().catch(() => {})
      await rm(dir, { recursive: true, force: true })
    },
  }
}
