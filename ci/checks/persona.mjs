import { execFileSync } from 'node:child_process'
import { hash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'no file brings back the old seed persona, so the public repo names made-up people only'
export const fix = 'write the seed persona from app/src/data/seed.ts (Tuấn Đỗ at Kestrel Co, kestrel.example) or another made-up person with a reserved domain such as example.com.'

export const OLD_PERSONA = {
  longest: 9,
  digests: new Set([
    '9bdba26261fb6e847538c9506c8518ad67a381908f212f6db96530dd388804ec',
    '6ab8a21b3553e9f55573964e24be97d3dd416cb1aeb0c68e3f9619522ef6b9dd',
    '3b600fdff1e0ce2317ff5d726a821f00f2f79710e9ee14f3b8005c4c5d2f44bd',
    '3eb360581834469c406d87474a1b20b147b4d01b94d141f5821464ee14b7cfb6',
    '4c6add5d58458abeca1fda0d28a2fd2fbdc375470d67e12b2a85bcf025c0111a',
    'ad6490f6b6de1b10e7d74ee81075dbdddde872e7eeac16f32bea3e290546f0b8',
    'fb6b95fb7da606a56b214b6ef3669e0d1a474fd6d082426f51cb28cc4c850525',
  ]),
}

const WORDS_PER_PHRASE = 3
export const digest = text => hash('sha256', text)
const folded = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd')
const lineAt = (text, index) => {
  let line = 1
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++
  return line
}

function scan(text, { longest, digests: banned }, found, allowed) {
  const recent = []
  const lower = text.toLowerCase()
  const words = /\p{L}+|\p{N}+/gu
  for (let word; (word = words.exec(lower));) {
    if (word[0].length > longest) {
      recent.length = 0
      continue
    }
    recent.push(word)
    if (recent.length > WORDS_PER_PHRASE) recent.shift()
    let phrase = ''
    for (let n = recent.length - 1; n >= 0; n--) {
      phrase = phrase ? recent[n][0] + ' ' + phrase : recent[n][0]
      if (phrase.length > longest) break
      if (allowed.has(phrase)) continue
      if (banned.has(digest(phrase))) found.add(lineAt(text, recent[n].index))
      else allowed.add(phrase)
    }
  }
}

function linesIn(text, persona, allowed) {
  const found = new Set()
  const exact = text.normalize('NFC')
  scan(exact, persona, found, allowed)
  if (/[^\x00-\x7f]/.test(exact)) {
    const plain = folded(exact)
    if (plain !== exact) scan(plain, persona, found, allowed)
  }
  return [...found].sort((a, b) => a - b)
}

export const linesNaming = (text, persona = OLD_PERSONA) => linesIn(text, persona, new Set())

const isFile = path => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function cleanFiles(root, persona) {
  const dir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trimEnd()
  const path = join(dir, 'legan-persona.json')
  const version = hash('sha256', JSON.stringify([process.version, process.versions.unicode, persona.longest, [...persona.digests], readFileSync(import.meta.filename, 'utf8')]))
  const checksum = keys => digest(JSON.stringify([version, keys]))
  const clean = new Set()
  let previous = new Set()
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (Array.isArray(saved.clean) && saved.checksum === checksum(saved.clean)) previous = new Set(saved.clean)
  } catch {}
  const save = () => {
    const keys = [...clean]
    const temp = `${path}.${randomUUID()}`
    try {
      writeFileSync(temp, JSON.stringify({ checksum: checksum(keys), clean: keys }), { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
    } catch {
      try { unlinkSync(temp) } catch {}
    }
  }
  return { clean, previous, save }
}

export function check({ root, persona = OLD_PERSONA, reuse = process.env.LEGAN_REUSE_PERSONA === '1' && !process.env.CI }) {
  const allowed = new Set()
  const cache = reuse ? cleanFiles(root, persona) : null
  const problems = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(file => file && !/(^|\/)node_modules(\/|$)/.test(file) && isFile(join(root, file)))
    .flatMap(file => {
      const bytes = readFileSync(join(root, file))
      if (bytes.includes(0)) return []
      const key = cache && hash('sha256', bytes)
      const lines = cache?.previous.has(key) ? [] : linesIn(bytes.toString('utf8'), persona, allowed)
      if (!lines.length) cache?.clean.add(key)
      return lines.map(line => `${file}:${line} names the old seed persona.`)
    })
  cache?.save()
  return problems
}
