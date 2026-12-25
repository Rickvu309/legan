import { lstat, readdir, readlink, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

const DEEPEST = 8
const MOST_FOLDERS = 20_000
const MOST_LINKS = 40
const IN_FOLDER = ['.agents/skills', '.codex/skills']
export const MOST_BYTES = 120_000
const NO_FOLDER = new Set(['ENOENT', 'ENOTDIR'])

const unlessNone = error => { if (NO_FOLDER.has(error.code)) return null; throw error }

const above = folder => dirname(folder) === folder ? [folder] : [folder, ...above(dirname(folder))]

const roots = (work, { home, codexHome }) => [
  join(codexHome, 'skills'), join(home, '.agents/skills'), '/etc/codex/skills',
  ...above(dirname(work)).flatMap(folder => IN_FOLDER.map(name => join(folder, name))),
]

async function skillFiles(folders, most) {
  const files = new Set()
  const seen = new Set()
  let level = folders
  for (let depth = 0; level.length && depth <= DEEPEST; depth++) {
    const next = []
    for (const path of level) {
      const folder = await realpath(path).catch(unlessNone)
      const entries = !folder || seen.has(folder) ? null : await readdir(folder, { withFileTypes: true }).catch(unlessNone)
      if (!entries) continue
      if (seen.add(folder).size > most) throw new Error('too many folders')
      for (const entry of entries) {
        const inside = join(folder, entry.name)
        if (entry.name.toLowerCase() === 'skill.md') for (const file of [inside, await realpath(inside).catch(unlessNone)]) if (file) files.add(file)
        if ((entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.')) next.push(inside)
      }
    }
    level = next
  }
  return files
}

const person = () => ({ home: homedir(), codexHome: process.env.CODEX_HOME || join(homedir(), '.codex') })

export async function personalSkills(work, { whose = person(), most = MOST_FOLDERS } = {}) {
  return [...await skillFiles(roots(await realpath(work), whose), most)].toSorted()
}

const OUT = Symbol('out')

async function within(copy, path) {
  const parts = path.split('/')
  let at = copy
  for (let links = 0; parts.length;) {
    const part = parts.shift()
    if (part === '..' && at === copy) return OUT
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

export async function skillsLeadOut(work) {
  const copy = await realpath(work)
  const seen = new Set()
  let level = IN_FOLDER
  for (let depth = 0; level.length && depth <= DEEPEST; depth++) {
    const next = []
    for (const path of level) {
      const folder = await within(copy, path)
      if (folder === OUT) return true
      if (!folder || seen.has(folder)) continue
      seen.add(folder)
      const entries = await readdir(folder, { withFileTypes: true }).catch(unlessNone)
      for (const entry of entries ?? []) if (!entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink())) next.push(`${path}/${entry.name}`)
    }
    level = next
  }
  return false
}

export const withoutSkills = files => `skills.config=[${files.map(path => `{path=${JSON.stringify(path)},enabled=false}`).join(',')}]`
