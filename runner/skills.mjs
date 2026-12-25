import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

const MOST = 5000
const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/
const PLAIN = /^name:[ \t]+(?:"([^"\\]*)"|'([^']*)'|([^"'\s>|&*!{[%@`#][^\r\n]*?))[ \t]*(?:[ \t]#.*)?\r?$/gm
const MENTIONED = /\$([A-Za-z0-9_:-]+)/g
const LINKED = /\[\$[A-Za-z0-9_:-]+\]\s*\(/g
const LONGEST_PATH = 4096
const SHELL = /^(?:\d+|[A-Z_][A-Z0-9_]*)$/

const roots = () => {
  const codex = process.env.CODEX_HOME || join(homedir(), '.codex')
  return [join(codex, 'skills'), join(homedir(), '.agents/skills'), '/etc/codex/skills']
}

const unlessGone = error => { if (error.code !== 'ENOENT') throw error; return null }

function nameIn(text, folder) {
  const front = FRONT.exec(text)?.[1]
  if (!front || !/name/i.test(front)) return folder
  const [first, ...more] = [...front.matchAll(PLAIN)].map(([, double, single, bare]) => (double ?? single ?? bare).trim())
  return first && !more.length ? first : null
}

async function ownSkills() {
  const names = new Set()
  let unclear = false
  const seen = new Set()
  const todo = roots().map(path => ({ path, root: true }))
  for (let next = todo.pop(); next; next = todo.pop()) {
    const folder = await realpath(next.path).catch(unlessGone)
    if (!folder || seen.has(folder) || !(await stat(folder)).isDirectory()) continue
    seen.add(folder)
    if (seen.size > MOST) throw new Error('too many folders')
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.name === 'SKILL.md') {
        const text = await readFile(path, 'utf8').catch(unlessGone)
        const name = text === null ? null : nameIn(text, basename(next.path))
        if (name) names.add(name)
        else if (text !== null) unclear = true
      } else if ((entry.isDirectory() || entry.isSymbolicLink()) && !(next.root && entry.name === '.system')) todo.push({ path })
    }
  }
  return { names, unclear }
}

const opensAFile = request => [...request.matchAll(LINKED)].some(({ 0: start, index }) => {
  const [target] = request.slice(index + start.length, index + start.length + LONGEST_PATH).split(')', 1)
  return /skill\.md|^\s*skill:/i.test(target)
})

export async function namesOwnSkill(request) {
  if (opensAFile(request)) return true
  const mentioned = [...new Set([...request.matchAll(MENTIONED)].flatMap(([, name]) => [name, name.replace(/[:-]+$/, '')]))].filter(Boolean)
  const { names, unclear } = await ownSkills()
  return mentioned.some(name => names.has(name) || (unclear && !SHELL.test(name)))
}
