import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import { CTRF_VERSION, FORMAT, evidenceFolders, isTestAddress } from './evidence.mjs'

const TEXT = ['.json', '.jsonl', '.md', '.txt', '.yml', '.yaml', '.html']
const PICTURES = ['.png']
const TWINS = ['.aria.txt', '.aria.yml', '.md', '.json', '.html']

const SECRETS = [
  ['a session cookie', /legan_session=[^\s;"'<]/i],
  ['a cookie header', /\b(?:set-)?cookie:\s*[^\s=;]+=[^\s;<]/i],
  ['a six-digit code next to the word code', /code[^\d\n]{0,24}(?<!\d)\d{6}(?!\d)|(?<!\d)\d{6}(?!\d)[^\d\n]{0,24}code/i],
  ['a bearer token', /\bbearer\s+[A-Za-z0-9._~+/=-]{12,}/i],
  ['a device token', /\blgn_[A-Za-z0-9_-]{20,}/],
  ['a pairing code', /LEGAN_CODE\s*=\s*['"]?[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}\b/i],
  ['a lease token', /\blease_[A-Za-z0-9_-]{20,}/],
  ['a Telegram bot token', /(?<!\d)\d{6,12}:[A-Za-z0-9_-]{30,}/],
  ['a Resend API key', /\bre_[A-Za-z0-9_]{16,}/],
  ['a 32-byte random token', /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/],
]
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const LITERAL = /"((?:[^"\\\n]|\\.)*)"/g

function decoded(line) {
  const out = []
  for (const [whole] of line.matchAll(LITERAL)) {
    if (!whole.includes('\\')) continue
    try {
      out.push(JSON.parse(whole))
    } catch {}
  }
  return out
}

export function scanLine(line) {
  const found = new Set()
  for (const text of [line, ...decoded(line)]) {
    for (const [what, pattern] of SECRETS) if (pattern.test(text)) found.add(what)
    for (const [address] of text.matchAll(EMAIL)) if (!isTestAddress(address)) found.add('an email address that is not a test alias')
  }
  return [...found]
}

export function scanText(text) {
  const problems = []
  text.split('\n').forEach((line, index) => {
    for (const what of scanLine(line)) problems.push({ line: index + 1, what })
  })
  return problems
}

const walk = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? walk(path) : [path]
})

const kindOf = file => (basename(file).endsWith('.aria.txt') ? '.txt' : extname(file).toLowerCase())

function fileProblems(root) {
  const problems = []
  for (const file of walk(root)) {
    const rel = relative(root, file)
    const kind = kindOf(file)
    if (TEXT.includes(kind)) {
      for (const { line, what } of scanText(readFileSync(file, 'utf8'))) problems.push({ file: rel, line, what: `holds ${what}` })
    } else if (PICTURES.includes(kind)) {
      const stem = file.slice(0, -kind.length)
      if (!TWINS.some(twin => existsSync(stem + twin))) problems.push({ file: rel, what: 'is a picture with no ARIA snapshot beside it, so its text cannot be checked' })
    } else {
      problems.push({ file: rel, what: 'is not evidence: evidence keeps pictures and text, never downloaded or uploaded files' })
    }
  }
  return problems
}

function folderProblems(root, dir) {
  const rel = relative(root, dir) || '.'
  const at = name => (rel === '.' ? name : `${rel}/${name}`)
  const problems = []
  if (!existsSync(join(dir, 'meta.json')) && !existsSync(join(dir, 'report.json')) && existsSync(join(dir, 'steps.json'))) {
    return [{ file: rel, what: 'predates the evidence format: it has steps.json but no meta.json or report.json, so nothing says where it ran' }]
  }
  const read = name => {
    try {
      return JSON.parse(readFileSync(join(dir, name), 'utf8'))
    } catch (error) {
      problems.push({ file: at(name), what: existsSync(join(dir, name)) ? `is not JSON (${error.message.split('\n')[0]})` : 'is missing' })
      return null
    }
  }
  const meta = read('meta.json')
  if (meta) {
    if (meta.format !== FORMAT) problems.push({ file: at('meta.json'), what: `says format ${meta.format ?? 'nothing'}, not ${FORMAT}` })
    if (!/^[0-9a-f]{7,40}$/.test(meta.tree?.commit ?? '')) problems.push({ file: at('meta.json'), what: 'does not name the commit of the tree' })
    if (!Array.isArray(meta.fakes)) problems.push({ file: at('meta.json'), what: 'does not list the stand-ins' })
    if (!meta.served?.before || !meta.served?.after) problems.push({ file: at('meta.json'), what: 'does not say what the site served before and after' })
  }
  const report = read('report.json')
  if (report) {
    if (report.reportFormat !== 'CTRF' || report.specVersion !== CTRF_VERSION) problems.push({ file: at('report.json'), what: `is not a CTRF ${CTRF_VERSION} report` })
    const tests = report.results?.tests ?? []
    if (!tests.length) problems.push({ file: at('report.json'), what: 'has no steps' })
    tests.forEach((test, i) => {
      if (!['passed', 'failed', 'skipped'].includes(test.status)) problems.push({ file: at('report.json'), what: `step ${i + 1} (${test.name}) has no result` })
      for (const a of test.attachments ?? []) if (!existsSync(join(dir, a.path))) problems.push({ file: at('report.json'), what: `step ${i + 1} names a picture that is not in the folder` })
    })
  }
  if (!existsSync(join(dir, 'proof.md'))) problems.push({ file: at('proof.md'), what: 'is missing' })
  if (existsSync(join(dir, 'before'))) problems.push(...folderProblems(root, join(dir, 'before')))
  return problems
}

export function checkEvidence(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return { folders: [], problems: [{ file: dir, what: 'is not a folder' }] }
  const folders = evidenceFolders(dir)
  const problems = [...fileProblems(dir)]
  if (!folders.length) problems.push({ file: '.', what: 'holds no evidence folder (no report.json, and no numbered folder with one)' })
  for (const folder of folders) problems.push(...folderProblems(dir, folder))
  return { folders, problems }
}

export const describe = problem => `${problem.file}${problem.line ? `:${problem.line}` : ''} ${problem.what}`
