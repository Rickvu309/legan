import { lstat, readdir, readlink, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

const DEEPEST = 8
const MOST_FOLDERS = 20_000
const MOST_IN_COPY = 5000
const MOST_LINKS = 40
const LOOK_MS = 30_000
const IN_FOLDER = ['.agents/skills', '.codex/skills']
export const MOST_BYTES = 120_000
const NO_FOLDER = new Set(['ENOENT', 'ENOTDIR'])
const UNREADABLE = '\u{FFFD}'

export class LookTookTooLong extends Error {}

const unlessNone = error => { if (NO_FOLDER.has(error.code)) return null; throw error }

const named = path => { if (path?.includes(UNREADABLE)) throw new Error('a name that can’t be read'); return path }

const above = folder => dirname(folder) === folder ? [folder] : [folder, ...above(dirname(folder))]

const roots = (inside, { home, codexHome }) => [
  join(codexHome, 'skills'), join(home, '.agents/skills'), '/etc/codex/skills',
  ...above(inside).flatMap(folder => IN_FOLDER.map(name => join(folder, name))),
]

async function skillFiles(folders, most, signal, { files = new Set(), skip } = {}) {
  const seen = new Set()
  let level = folders
  for (let depth = 0; level.length && depth <= DEEPEST; depth++) {
    const next = []
    for (const path of level) {
      signal.throwIfAborted()
      try {
        at = path
        const folder = named(await realpath(named(path)).catch(unlessNone))
        if (!folder || seen.has(folder)) continue
        const entries = await readdir(folder, { withFileTypes: true }).catch(error => { if (error.code === 'ENOTDIR') return null; throw error })
        if (!entries) continue
        if (seen.add(folder).size > most) throw new Error('too many folders')
        for (const entry of entries) {
          const inside = join(folder, entry.name)
          if (entry.name.toLowerCase() === 'skill.md') {
            files.add(at = inside)
            const real = await realpath(inside).catch(unlessNone)
            if (real) files.add(real)
          }
          if ((entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.')) next.push(inside)
        }
      } catch (error) {
        if (!skip || seen.size > most) throw error
        skip(error)
      }
    }
    level = next
  }
  return files
}

const person = () => ({ home: homedir(), codexHome: process.env.CODEX_HOME || join(homedir(), '.codex') })

let before = Promise.resolve()
let at = null

export async function personalSkills(work, { whose = person(), most = MOST_FOLDERS, signal, lookMs = LOOK_MS, inTurn = null } = {}) {
  signal?.throwIfAborted()
  const ending = new AbortController()
  const end = why => ending.abort(why)
  const stop = () => end(signal.reason)
  const ended = new Promise((_, no) => { ending.signal.addEventListener('abort', () => no(ending.signal.reason), { once: true }) })
  const look = before.then(async () => {
    ending.signal.throwIfAborted()
    at = work
    try {
      const folder = await realpath(work)
      const places = inTurn ? [join(whose.codexHome, 'skills/.system'), ...roots(folder, whose)] : roots(dirname(folder), whose)
      return [...await skillFiles(places, most, ending.signal, inTurn ?? {})].toSorted()
    } catch (error) {
      throw new Error(`${error.code ?? error.message} at ${JSON.stringify(at)}`, { cause: error })
    }
  })
  before = look.catch(() => {})
  const limit = setTimeout(() => end(new LookTookTooLong(`no answer in ${lookMs / 1000} seconds from ${JSON.stringify(at)}`)), lookMs)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([look, ended])
  } finally {
    clearTimeout(limit)
    signal?.removeEventListener('abort', stop)
  }
}

const OUT = 'out'

async function within(copy, path) {
  const parts = path.split('/')
  let at = copy
  for (let links = 0; parts.length;) {
    const part = parts.shift()
    if ((part === '..' && at === copy) || part.includes(UNREADABLE)) return OUT
    const next = join(at, part)
    const found = await lstat(next).catch(unlessNone)
    if (!found) return null
    if (!found.isSymbolicLink()) { at = next; continue }
    const to = await readlink(next)
    if (isAbsolute(to) || ++links > MOST_LINKS) return OUT
    parts.unshift(...to.split('/'))
  }
  return at
}

export async function skillsInCopy(work, { signal, most = MOST_IN_COPY } = {}) {
  const copy = await realpath(work)
  const seen = new Set()
  let level = IN_FOLDER
  let looked = 0
  for (let depth = 0; level.length && depth <= DEEPEST; depth++) {
    const next = []
    for (const path of level) {
      signal?.throwIfAborted()
      if (++looked > most) return 'many'
      const folder = await within(copy, path)
      if (folder === OUT) return OUT
      if (!folder || seen.has(folder)) continue
      seen.add(folder)
      const entries = await readdir(folder, { withFileTypes: true }).catch(unlessNone)
      for (const entry of entries ?? []) if (!entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink())) next.push(`${path}/${entry.name}`)
    }
    level = next
  }
  return 'inside'
}

export const withoutSkills = files => `skills.config=[${files.map(path => `{path=${JSON.stringify(path)},enabled=false}`).join(',')}]`
