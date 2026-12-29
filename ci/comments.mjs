import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, extname, join } from 'node:path'
import { localScans } from './clean-files.mjs'
import { commentSpans } from './parse.mjs'
import { reportLaneFailure } from './fail-artifacts.mjs'

const require = createRequire(join(import.meta.dirname, '../app/package.json'))
let postcss
let tokenize

const lineAt = (src, offset) => src.slice(0, offset).split('\n').length
const parsed = (file, src) => commentSpans(file, src)
  .map(c => ({ line: lineAt(src, c.start), text: src.slice(c.start, c.end) }))
const css = (file, src) => {
  if (!postcss) {
    postcss = require('postcss')
    tokenize = require('postcss/lib/tokenize')
  }
  const tokens = tokenize(new postcss.Input(src, { from: file }))
  const found = []
  while (!tokens.endOfFile()) {
    const [type, text, start] = tokens.nextToken()
    if (type === 'comment') found.push({ line: lineAt(src, start), text })
  }
  return found
}
const lexed = pattern => (file, src) => [...src.matchAll(pattern)]
  .filter(([text]) => /^(--|\/\/|\/\*)/.test(text))
  .map(m => ({ line: lineAt(src, m.index), text: m[0] }))
const sql = lexed(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\//g)
const jsonc = lexed(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g)
const markup = (file, src) => [...src.matchAll(/<!--[\s\S]*?-->/g)].map(m => ({ line: lineAt(src, m.index), text: m[0] }))
const hashFrom = text => {
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote === '"' && ch === '\\') i++
    else if (quote) quote = ch === quote ? null : quote
    else if ((ch === '"' || ch === "'") && (i === 0 || /[\s[{,=($]/.test(text[i - 1]))) quote = ch
    else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(i)
  }
}
const hash = (file, src) => src.split('\n').flatMap((line, i) => {
  const text = i === 0 && line.startsWith('#!') ? undefined : hashFrom(line)
  return text === undefined ? [] : [{ line: i + 1, text }]
})
const powershell = (file, src) => [
  ...hash(file, src),
  ...[...src.matchAll(/<#[\s\S]*?#>/g)].map(m => ({ line: lineAt(src, m.index), text: m[0] })),
].filter((found, i, all) => all.findIndex(f => f.line === found.line) === i)

const FINDERS = {
  js: parsed, jsx: parsed, mjs: parsed, cjs: parsed, ts: parsed, tsx: parsed,
  css,
  yml: hash, yaml: hash, sh: hash, ps1: powershell, py: hash, Dockerfile: hash,
  sql,
  html: markup, svg: markup,
  jsonc,
}

const RULE = '(@[\\w-]+/)?[a-z][\\w-]*(/[\\w-]+)?'
const DIRECTIVE = new RegExp(`^(//|/\\*)\\s*(eslint|oxlint)-(disable(-line|-next-line)?|enable)\\s+${RULE}(\\s*,\\s*${RULE})*\\s*(\\*/)?$`)
const allowed = ({ text }) => DIRECTIVE.test(text)

const kind = file => basename(file) === 'Dockerfile' ? 'Dockerfile' : extname(file).slice(1)
const finder = file => Object.hasOwn(FINDERS, kind(file)) && FINDERS[kind(file)]
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0')
const files = [...new Set(listed)].filter(file => finder(file) && existsSync(join(root, file)))

function scanFile(file, src) {
  return finder(file)(file, src)
    .filter(comment => !allowed(comment))
    .map(({ line, text }) => ({ file, line, text: text.replace(/\s+/g, ' ').trim().slice(0, 100) }))
}

const cache = localScans(root, process.env, {
  name: 'legan-comments.json',
  extra: [require('postcss/package.json').version, readFileSync(join(import.meta.dirname, 'parse.mjs'), 'utf8')],
})
const scan = cache?.wrap(import.meta.filename, scanFile) ?? scanFile
const found = files.flatMap(file => scan(file, readFileSync(join(root, file), 'utf8')))
cache?.save()

if (found.length) {
  console.log(found.map(({ file, line, text }) => `${file}:${line}  ${text}`).join('\n'))
  if (process.env.GITHUB_ACTIONS === 'true' && existsSync(join(import.meta.dirname, 'annotations.mjs'))) {
    const { emitAnnotations } = await import('./annotations.mjs')
    emitAnnotations(found.map(({ file, line, text }) => ({ level: 'error', file, line, title: 'comments', message: `Comment not allowed: ${text}` })))
  }
  console.log(`${found.length} comment${found.length === 1 ? '' : 's'}. Legan bans comments: name things so the code reads without one, and put the reason in the commit message.`)
  reportLaneFailure('comments', [{ name: 'comments', cmd: 'node ci/comments.mjs', output: found.join('\n') }])
  process.exit(1)
}
console.log(`No comments in ${files.length} files.`)
