import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { devNull } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { capture } from './checks.mjs'
import { namesOf } from './facts.mjs'
import { validFolder } from './files.mjs'
import { removeReal } from './real-files.mjs'
import { sharedStarter } from './shared.mjs'

const MAX_COPIES = 50
const TIDY_MS = 5 * 60 * 1000
const WAIT_MS = 60_000
const NOTE = 'note.json'
const CACHES = ['cache', 'npm']
export const AGENT_HOME = 'legan-home'
const PACKAGE_LISTS = new RegExp(`(?:^|/)(?:${[
  String.raw`package\.json`, String.raw`package-lock\.json`, String.raw`npm-shrinkwrap\.json`, String.raw`pnpm-lock\.yaml`, String.raw`pnpm-workspace\.yaml`, String.raw`yarn\.lock`, String.raw`bun\.lockb?`,
  String.raw`requirements[^/]*\.txt`, String.raw`pyproject\.toml`, String.raw`poetry\.lock`, String.raw`uv\.lock`, String.raw`Pipfile(?:\.lock)?`, String.raw`setup\.(?:py|cfg)`,
  String.raw`go\.(?:mod|sum|work|work\.sum)`, String.raw`Cargo\.(?:toml|lock)`, String.raw`Gemfile(?:\.lock)?`, String.raw`composer\.(?:json|lock)`, String.raw`pom\.xml`, String.raw`(?:build|settings)\.gradle(?:\.kts)?`,
  String.raw`gradle\.lockfile`, String.raw`libs\.versions\.toml`, String.raw`[^/]+\.(?:cs|fs|vb)proj`, String.raw`packages\.lock\.json`, String.raw`mix\.(?:exs|lock)`, String.raw`pubspec\.(?:yaml|lock)`, String.raw`Package\.(?:swift|resolved)`,
].join('|')})$`)

export const packageLists = files => [...new Set(files.flatMap(namesOf))].filter(path => PACKAGE_LISTS.test(path))

const held = new Map()
export const isHeld = dir => held.has(dir)

export function isFolder(path) {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

export const removeTree = removeReal

export function holdFolder(dir) {
  const { promise: ended, resolve } = Promise.withResolvers()
  held.set(dir, { signal: new AbortController().signal, ended, left: true })
  return () => { held.delete(dir); resolve() }
}

function freshFolder(root, id) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (let copy = 1; copy <= MAX_COPIES; copy++) {
    const folder = join(root, copy === 1 ? id : `${id}-${copy}`)
    try {
      mkdirSync(folder, { mode: 0o700 })
      return folder
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('This run was given out too many times.')
}

function nameOf(job) {
  const { repository, order, key } = job
  const names = [repository, order ?? key]
  const starter = sharedStarter(job)
  if (starter) names.push(starter)
  return createHash('sha256').update(JSON.stringify(names)).digest('hex').slice(0, 20)
}

export async function claimFolder(job, { id, home, repo, blocked, contained, signal, log, waitMs = WAIT_MS }) {
  const run = validFolder(id) ? id : 'run'
  const own = () => freshFolder(home.work, run)
  if (!repo.install || blocked) return { dir: own(), kept: null, leave() {}, release: async () => {} }
  const name = nameOf(job)
  const prefix = sharedStarter(job) ? 'shared-' : ''
  const [dir, kept] = [`${prefix}order-${name}`, `${prefix}kept-${name}`].map(folder => join(home.work, folder))
  const tidied = (folder, saved) => tidy(folder, contained, saved).catch(error => log(`couldn't tidy ${folder}: ${error.message}`))
  const isEnding = () => held.get(dir)?.left || held.get(dir)?.signal.aborted
  const waited = AbortSignal.any([signal, AbortSignal.timeout(waitMs)])
  const { promise: enough, resolve: stop } = Promise.withResolvers()
  waited.addEventListener('abort', stop, { once: true })
  while (isEnding() && !waited.aborted) await Promise.race([held.get(dir).ended, enough])
  signal.throwIfAborted()
  if (held.has(dir)) {
    const other = own()
    return { dir: other, kept: join(other, 'kept'), leave() {}, release: saved => tidied(other, saved) }
  }
  const { promise: ended, resolve } = Promise.withResolvers()
  const mine = { signal, ended, left: false }
  for (const folder of [dir, kept]) held.set(folder, mine)
  const letGo = () => { held.delete(dir); held.delete(kept); resolve() }
  try {
    if (existsSync(dir)) {
      const old = freshFolder(home.work, `${run}-before`)
      renameSync(dir, old)
      await tidied(old, false)
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  } catch (error) {
    letGo()
    throw error
  }
  return { dir, kept, leave() { mine.left = true }, release: saved => tidied(dir, saved).finally(letGo) }
}

const TIDY = `chmod -R u+rwX . ; rm -rf .git/${AGENT_HOME} && git clean -ffdqX`
export const TIDY_ENTRY = /^tidy-/
export const TIDYING_MARK = '.tidying'
const BEFORE = /-before(?:-\d+)?$/
const tidying = new Set()

function background(dir, work) {
  const letGo = holdFolder(dir)
  const done = Promise.resolve().then(work).catch(() => {}).finally(() => {
    tidying.delete(done)
    letGo()
  })
  tidying.add(done)
}

export function sweepAside(dir, names) {
  if (!names.length) return
  const trash = mkdtempSync(join(dirname(dir), 'tidy-'))
  let moved = 0
  try {
    for (const name of names) {
      renameSync(join(dir, name), join(trash, name))
      moved++
    }
  } catch (error) {
    if (!moved) rmSync(trash, { recursive: true, force: true })
    else background(trash, () => removeTree(trash))
    throw error
  }
  background(trash, () => removeTree(trash))
}

async function tidy(dir, contained, saved) {
  const [code, own, temp, ownHome] = ['code', 'git', 'tmp', 'home'].map(name => join(dir, name))
  const copiesOf = () => readdirSync(dir).filter(name => /^(?:aside-.*|keeping|kept|tmp|home)$/.test(name) || (saved && name === 'code'))
  const cleanCode = async () => {
    if (!saved && [code, own, temp, ownHome].every(isFolder)) {
      const env = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_DIR: own, GIT_WORK_TREE: code }
      await capture(contained(TIDY, { folder: code, temp, ownHome, writes: [own], env }), { timeout: TIDY_MS, signal: new AbortController().signal })
    }
  }
  if (!saved && BEFORE.test(basename(dir))) {
    accessSync(dir, constants.W_OK)
    const needsCode = [code, own, temp, ownHome].every(isFolder)
    if (!needsCode) {
      sweepAside(dir, copiesOf())
      return
    }
    const mark = join(dir, TIDYING_MARK)
    writeFileSync(mark, '', { mode: 0o600 })
    background(dir, async () => {
      try {
        await cleanCode()
      } finally {
        try { sweepAside(dir, copiesOf()) } catch {}
        rmSync(mark, { force: true })
      }
    })
    return
  }
  try {
    await cleanCode()
  } finally {
    sweepAside(dir, copiesOf())
  }
}

export const waitTidying = () => Promise.all(tidying)

export function keptFor(kept, dir, { commit, install }) {
  try {
    const note = JSON.parse(readFileSync(join(kept, NOTE), 'utf8'))
    if (note.place !== dir || note.commit !== commit || (install && note.install !== install)) return null
    utimesSync(kept, new Date(), new Date())
    return note
  } catch {
    return null
  }
}

export const noteKept = (folder, place, note) => {
  rmSync(join(folder, NOTE), { force: true })
  writeFileSync(join(folder, NOTE), JSON.stringify({ ...note, place }), { mode: 0o600 })
}

export async function keepPackages(place, kept, note) {
  const making = join(place.dir, 'keeping')
  for (const folder of [making, join(making, 'code'), join(making, 'home')]) mkdirSync(folder, { mode: 0o700 })
  await place.keepInstalled(making)
  for (const name of place.temp ? CACHES : []) {
    if (!isFolder(join(place.temp, name))) continue
    mkdirSync(join(making, 'temp'), { recursive: true, mode: 0o700 })
    renameSync(join(place.temp, name), join(making, 'temp', name))
  }
  noteKept(making, place.dir, note)
  rmSync(join(kept, NOTE), { force: true })
  await removeTree(kept)
  renameSync(making, kept)
}
