import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, extname, join } from 'node:path'

const require = createRequire(join(import.meta.dirname, '../app/package.json'))
const { parseSync } = require('oxc-parser')
const postcss = require('postcss')

const lineAt = (src, offset) => src.slice(0, offset).split('\n').length
const linesStarting = prefix => (file, src) => src.split('\n').flatMap((text, i) => prefix.test(text) ? [{ line: i + 1, text }] : [])
const parsed = (file, src) => parseSync(file, src).comments.map(c => ({ line: lineAt(src, c.start), text: src.slice(c.start, c.end) }))
const css = (file, src) => {
  const found = []
  postcss.parse(src, { from: file }).walkComments(c => found.push({ line: c.source.start.line, text: c.toString() }))
  return found
}
const markup = (file, src) => [...src.matchAll(/<!--[\s\S]*?-->/g)].map(m => ({ line: lineAt(src, m.index), text: m[0] }))
const hashFrom = text => {
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) quote = ch === quote ? null : quote
    else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(i)
  }
}
const hash = (file, src) => src.split('\n').flatMap((line, i) => {
  const text = hashFrom(line)
  return text === undefined ? [] : [{ line: i + 1, text }]
})

const FINDERS = {
  js: parsed, jsx: parsed, mjs: parsed, cjs: parsed, ts: parsed, tsx: parsed,
  css,
  yml: hash, yaml: hash, sh: hash, py: hash, Dockerfile: hash,
  sql: linesStarting(/^\s*--/),
  html: markup, svg: markup,
  jsonc: linesStarting(/^\s*\/\//),
}

const RULE = '[@\\w/-]+'
const DIRECTIVE = new RegExp(`^(//|/\\*)\\s*(eslint|oxlint)-(disable|enable)(-line|-next-line)?\\s+${RULE}(\\s*,\\s*${RULE})*\\s*(\\*/)?$`)
const allowed = ({ line, text }) => (line === 1 && text.startsWith('#!')) || DIRECTIVE.test(text)

const kind = file => basename(file) === 'Dockerfile' ? 'Dockerfile' : extname(file).slice(1)
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0')
const files = [...new Set(listed)].filter(file => FINDERS[kind(file)] && existsSync(join(root, file)))

const found = files.flatMap(file => FINDERS[kind(file)](file, readFileSync(join(root, file), 'utf8'))
  .filter(comment => !allowed(comment))
  .map(({ line, text }) => `${file}:${line}  ${text.replace(/\s+/g, ' ').trim().slice(0, 100)}`))

if (found.length) {
  console.log(found.join('\n'))
  console.log(`${found.length} comment${found.length === 1 ? '' : 's'}. Legan bans comments: name things so the code reads without one, and put the reason in the commit message.`)
  process.exit(1)
}
console.log(`No comments in ${files.length} files.`)
