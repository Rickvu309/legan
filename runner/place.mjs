import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { devNull } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { quiet } from './agents.mjs'
import { capture } from './checks.mjs'
import { namesOf } from './facts.mjs'
import { validFolder } from './files.mjs'
import { real } from './reach.mjs'

const MAX_COPIES = 50
const TIDY_MS = 5 * 60 * 1000
const NOTE = 'note.json'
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

export async function removeTree(dir) {
  if (isFolder(dir)) await quiet('chmod', ['-R', 'u+rwX', dir], undefined, 60000)
  await rm(dir, { recursive: true, force: true })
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

function folderMark(dir) {
  try {
    const stat = lstatSync(dir, { bigint: true })
    if (stat.isDirectory() && stat.ino && stat.birthtimeNs > 0n) return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
  } catch {}
  return null
}

export function freshTestFolder({ id, home, log }) {
  const root = home.work
  const dir = freshFolder(root, validFolder(id) ? id : 'run')
  const mark = folderMark(dir)
  const release = async () => {
    const base = real(home.home)
    if (!mark || !base || root !== join(base, 'work') || real(root) !== root || dirname(dir) !== root ||
      !/^run_[0-9A-HJKMNP-TV-Z]{26}(?:-[2-9]|-[1-4][0-9]|-50)?$/.test(basename(dir)) ||
      isHeld(dir) || folderMark(dir) !== mark) return log('kept the test folder because its ownership is uncertain.')
    await removeTree(dir).catch(() => log('kept the test folder because removal failed.'))
  }
  return { dir, kept: null, release }
}

const nameOf = ({ repository, order, key }) => createHash('sha256').update(JSON.stringify([repository, order ?? key])).digest('hex').slice(0, 20)

export async function claimFolder(job, { id, home, repo, blocked, contained, signal, log }) {
  const run = validFolder(id) ? id : 'run'
  const own = () => freshFolder(home.work, run)
  if (!repo.install || blocked) return { dir: own(), kept: null, release: async () => {} }
  const name = nameOf(job)
  const [dir, kept] = [`order-${name}`, `kept-${name}`].map(folder => join(home.work, folder))
  const tidied = (folder, saved) => tidy(folder, contained, saved).catch(error => log(`couldn't tidy ${folder}: ${error.message}`))
  while (held.get(dir)?.signal.aborted) await held.get(dir).ended
  signal.throwIfAborted()
  if (held.has(dir)) {
    const other = own()
    return { dir: other, kept: join(other, 'kept'), release: saved => tidied(other, saved) }
  }
  const { promise: ended, resolve } = Promise.withResolvers()
  for (const folder of [dir, kept]) held.set(folder, { signal, ended })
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
  return { dir, kept, release: saved => tidied(dir, saved).finally(letGo) }
}

const TIDY = `chmod -R u+rwX . ; rm -rf .git/${AGENT_HOME} && git clean -ffdqX`

async function tidy(dir, contained, saved) {
  const [code, own, temp, ownHome] = ['code', 'git', 'tmp', 'home'].map(name => join(dir, name))
  try {
    if (!saved && [code, own, temp, ownHome].every(isFolder)) {
      const env = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_DIR: own, GIT_WORK_TREE: code }
      await capture(contained(TIDY, { folder: code, temp, ownHome, writes: [own], env }), { timeout: TIDY_MS, signal: new AbortController().signal })
    }
  } finally {
    const copies = readdirSync(dir).filter(name => /^(?:aside-.*|keeping|kept|tmp|home)$/.test(name) || (saved && name === 'code'))
    for (const name of copies) await removeTree(join(dir, name))
  }
}

export function keptFor(kept, dir) {
  try {
    const note = JSON.parse(readFileSync(join(kept, NOTE), 'utf8'))
    if (note.place !== dir) return null
    utimesSync(kept, new Date(), new Date())
    return note
  } catch {
    return null
  }
}

export async function keepPackages(place, kept, note) {
  const making = join(place.dir, 'keeping')
  for (const folder of [making, join(making, 'code'), join(making, 'home')]) mkdirSync(folder, { mode: 0o700 })
  await place.keepInstalled(making)
  writeFileSync(join(making, NOTE), JSON.stringify({ ...note, place: place.dir }), { mode: 0o600 })
  await removeTree(kept)
  renameSync(making, kept)
}
