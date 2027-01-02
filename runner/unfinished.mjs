import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { TAKEN_PARTS, keepFiles } from './code-keep.mjs'
import { filesIn, listFor } from './code.mjs'
import { builtCommits, git } from './git.mjs'
import { isFolder, removeTree } from './place.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { secretInRepository } from './reach.mjs'

const MB = 1024 * 1024
export const MOST = { tree: 200 * MB, pack: 200 * MB, files: 20_000, free: 2 * 1024 * MB }
const MOST_LIST = 64 * MB
export const DAY_MS = 24 * 60 * 60 * 1000
const KEEP_MS = 8 * DAY_MS
const REFS = 'refs/legan-unfinished/'
const NOTHING = { why: 'nothing' }

const refOf = branch => `${REFS}${branch.replace(/^legan\//, '')}`

async function readRefs(folder, options) {
  const { ok, stdout } = await git(['for-each-ref', '--format=%(objectname) %(committerdate:unix) %(refname)', REFS], { cwd: folder, ...options })
  return ok ? stdout.split('\n').filter(Boolean).map(line => line.split(' ')).map(([commit, at, ref]) => ({ commit, at: Number(at) * 1000, ref })) : null
}

const refsIn = async (folder, options) => await readRefs(folder, options) ?? []

export const unfinishedHere = async (folder, commit, options) => (await refsIn(folder, options)).some(one => one.commit === commit)

export async function holdsCommit(folder, commit, options) {
  const built = await builtCommits(folder, options)
  if (built?.has(commit)) return true
  const unfinished = await readRefs(folder, options)
  if (unfinished?.some(one => one.commit === commit)) return true
  return built && unfinished ? false : null
}

export async function keepUnfinished(folder, branch, commit) {
  const { ok, stderr } = await git(['update-ref', '--no-deref', refOf(branch), commit], { cwd: folder })
  if (!ok) throw new Error(`Couldn’t keep the unfinished code: ${stderr.trim()}`)
}

const drop = (folder, { ref, commit }) => git(['update-ref', '--no-deref', '-d', ref, commit], { cwd: folder })

export async function dropUnfinished(folder, commit) {
  for (const one of await refsIn(folder)) if (one.commit === commit) await drop(folder, one)
}

export async function dropAllUnfinished(folder) {
  let gone = 0
  for (const one of await refsIn(folder)) if ((await drop(folder, one)).ok) gone++
  return gone
}

async function oldFiles(folder, isOurs, before) {
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) await oldFiles(path, isOurs, before)
    else if (isOurs(entry.name) && (await stat(path).catch(() => null))?.mtimeMs < before) await rm(path, { force: true })
  }
}

export async function tidyUnfinished(folder, now = Date.now()) {
  for (const one of await refsIn(folder)) if (now - one.at > KEEP_MS) await drop(folder, one)
  const { ok, stdout } = await git(['rev-parse', '--path-format=absolute', '--git-path', 'objects/pack', '--git-path', REFS], { cwd: folder })
  if (!ok) return
  const [packs, refs] = stdout.trim().split('\n')
  await oldFiles(packs, name => name.startsWith(TAKEN_PARTS), now - DAY_MS)
  await oldFiles(refs, name => name.endsWith('.lock'), now - DAY_MS)
}

const namesIn = file => {
  if (lstatSync(file).size > MOST_LIST) throw new ProxyFailure('tree_too_large', 'Too many files changed.')
  return [...new Set(readFileSync(file, 'utf8').split('\0').filter(Boolean))]
}

function sizeOf(path) {
  try {
    const found = lstatSync(path)
    return found.isFile() ? found.size : 0
  } catch {
    return 0
  }
}

function roomFor(bytes, folders, most) {
  for (const folder of folders) {
    const { bavail, bsize } = statfsSync(folder)
    if (bavail * bsize < most.free + bytes) throw new ProxyFailure('disk_full', 'The disk of this computer is nearly full.')
  }
}

async function treeOf(place, start, objects, most) {
  const { code, own, env, inside, mine } = place
  const what = 'Couldn’t save the unfinished code'
  const list = join(own, 'unfinished')
  await rm(join(own, 'index.lock'), { force: true })
  await inside('git read-tree "$AT" && { git update-index -q --refresh || :; } && git ls-files -z -m -o --exclude-standard > "$LIST"', { ...env, AT: start, LIST: list }, what)
  const names = namesIn(list)
  if (names.some(name => name.endsWith('/'))) throw new ProxyFailure('patch_refused', 'The build left another Git repository inside the work.')
  const secret = names.filter(secretInRepository)
  const kept = names.filter(name => !secretInRepository(name))
  const bytes = kept.reduce((sum, name) => sum + sizeOf(join(code, name)), 0)
  if (kept.length > most.files || bytes > most.tree) throw new ProxyFailure('tree_too_large', 'The unfinished code is too large to keep.')
  roomFor(bytes, [own, objects], most)
  if (kept.length) {
    writeFileSync(list, ['.', ...secret.map(name => `:(top,exclude,literal)${name}`)].join('\0'), { mode: 0o600 })
    await inside('git add -A --pathspec-from-file="$LIST" --pathspec-file-nul', { ...env, LIST: list }, what)
  }
  return { tree: await mine(['write-tree'], what), left: secret.length }
}

export async function commitUnfinished(place, { base, start, key, attempt, title, resolve }, { objects, identity, secrets, signal, most = MOST }) {
  const { own, mine } = place
  for (const folder of [place.temp, place.ownHome]) if (!isFolder(folder)) mkdirSync(folder, { recursive: true })
  const { tree, left } = await treeOf(place, start, objects, most)
  if (!resolve && (tree === await mine(['rev-parse', `${start}^{tree}`]) || tree === await mine(['rev-parse', `${base}^{tree}`]))) return { ...NOTHING, ...(left && { left }) }
  const words = `Unfinished: ${typeof title === 'string' && title.replace(/\s+/g, ' ').trim() || key}`
  const commit = await mine(['commit-tree', tree, '-p', base, '-m', words, '-m', `${key}, attempt ${attempt}. This build did not finish, and nothing checked it.`], 'Couldn’t save the unfinished code', { env: identity })
  const { files } = await filesIn(own, commit, base, { limits: most, secrets, signal })
  return { commit, files, ...(left && { left }) }
}

export async function bringUnfinished(place, { base, branch, commit }, { folder, objects, signal, most = MOST }) {
  const { own, mine } = place
  const from = join(own, `unfinished-${randomBytes(6).toString('hex')}`)
  mkdirSync(from)
  try {
    const list = join(own, 'unfinished')
    writeFileSync(list, await listFor(own, commit, base, { limits: most, signal }), { mode: 0o600 })
    await mine(['pack-objects', '-q', join(from, 'pack')], 'Couldn’t save the unfinished code', { input: readFileSync(list) })
    await keepFiles(from, { objects, signal })
  } finally {
    await removeTree(from)
  }
  await keepUnfinished(folder, branch, commit)
}
