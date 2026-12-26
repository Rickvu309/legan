import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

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
const digests = new Map()
export const digest = text => {
  let hex = digests.get(text)
  if (!hex) {
    hex = createHash('sha256').update(text).digest('hex')
    digests.set(text, hex)
  }
  return hex
}
const folded = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd')
const lineAt = (text, index) => {
  let line = 1
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++
  return line
}

function scan(text, { longest, digests: banned }, found) {
  const recent = []
  for (const word of text.toLowerCase().matchAll(/\p{L}+|\p{N}+/gu)) {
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
      if (banned.has(digest(phrase))) found.add(lineAt(text, recent[n].index))
    }
  }
}

export function linesNaming(text, persona = OLD_PERSONA) {
  const found = new Set()
  const exact = text.normalize('NFC')
  scan(exact, persona, found)
  if (/[^\x00-\x7f]/.test(exact)) scan(folded(exact), persona, found)
  return [...found].sort((a, b) => a - b)
}

const isFile = path => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export const CLEAN_FILES = '.legan/cache/persona-clean.json'
const OWN_SOURCE = readFileSync(import.meta.filename)

const ruleOf = persona => createHash('sha256').update(OWN_SOURCE).update(JSON.stringify([process.versions.unicode, persona.longest, [...persona.digests].sort()])).digest('hex')

function readClean(path, rule) {
  try {
    const kept = JSON.parse(readFileSync(path, 'utf8'))
    return kept.rule === rule && Array.isArray(kept.clean) ? new Set(kept.clean) : new Set()
  } catch {
    return new Set()
  }
}

function writeClean(path, rule, clean) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(`${path}.${process.pid}`, JSON.stringify({ rule, clean: [...clean] }))
    renameSync(`${path}.${process.pid}`, path)
  } catch {}
}

const ignored = (root, path) => {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export function check({ root, persona = OLD_PERSONA }) {
  const kept = ignored(root, CLEAN_FILES) ? join(root, CLEAN_FILES) : null
  const rule = ruleOf(persona)
  const known = kept ? readClean(kept, rule) : new Set()
  const clean = new Set()
  const found = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(file => file && !/(^|\/)node_modules(\/|$)/.test(file) && isFile(join(root, file)))
    .flatMap(file => {
      const bytes = readFileSync(join(root, file))
      if (bytes.includes(0)) return []
      const content = createHash('sha256').update(bytes).digest('base64')
      if (known.has(content)) {
        clean.add(content)
        return []
      }
      const lines = linesNaming(bytes.toString('utf8'), persona)
      if (!lines.length) clean.add(content)
      return lines.map(line => `${file}:${line} names the old seed persona.`)
    })
  if (kept && (clean.size !== known.size || [...clean].some(content => !known.has(content)))) writeClean(kept, rule, clean)
  return found
}
