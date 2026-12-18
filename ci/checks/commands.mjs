import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'every node ci/... command a Markdown file quotes names an entry point, command and flags that exist'
export const fix = 'change the quoted command to match the script, or change the script. Run it with --help to see what it takes.'

export function codeIn(markdown) {
  const code = []
  let fenced = false
  markdown.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    else if (fenced) code.push({ line: i + 1, text: line })
    else for (const m of line.matchAll(/`([^`]+)`/g)) code.push({ line: i + 1, text: m[1] })
  })
  return code
}

export function words(text) {
  const out = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/\s/.test(ch)) { i++; continue }
    if (';&|)`'.includes(ch) || (ch === '#' && /\s/.test(text[i - 1] ?? ' '))) break
    let word = ''
    while (i < text.length && !/\s/.test(text[i]) && !';&|)`'.includes(text[i])) {
      const open = text[i]
      const close = { '"': '"', "'": "'", '<': '>' }[open]
      if (close) {
        const end = text.indexOf(close, i + 1)
        const stop = end < 0 ? text.length : end + 1
        word += text.slice(i, stop)
        i = stop
      } else word += text[i++]
    }
    out.push(word)
  }
  return out
}

export function commandsIn(markdown) {
  return codeIn(markdown).flatMap(({ line, text }) => [...text.matchAll(/(?:^|[\s(])node (ci\/[\w./-]+\.mjs)\b(.*)$/g)]
    .map(m => ({ line, entry: m[1], args: words(m[2]).map(w => w.replace(/^\[+|\]+$/g, '')).filter(w => w && w !== '...') })))
}

const declared = src => new Set([
  ...[...src.matchAll(/(?:'([\w-]+)'|\b([\w]+))\s*:\s*\{\s*type:\s*'(?:string|boolean)'/g)].map(m => m[1] ?? m[2]),
  ...[...src.matchAll(/['"`]--([\w-]+)/g)].map(m => m[1]),
])

export function problemsIn(root, file, { line, entry, args }) {
  const where = `${file}:${line}`
  const text = `node ${entry}${args.length ? ` ${args.join(' ')}` : ''}`
  if (!existsSync(join(root, entry))) return [`${where} quotes "${text}" but ${entry} does not exist.`]
  const sources = [readFileSync(join(root, entry), 'utf8')]
  const problems = []
  const first = args[0]?.startsWith('-') ? undefined : args[0]
  const folder = entry.slice(0, -'.mjs'.length)
  const modes = sources[0].match(/const MODES = \[([^\]]*)\]/)?.[1]
  const dispatches = !modes && /\bimport\(/.test(sources[0]) && existsSync(join(root, folder))
  if (first && !first.startsWith('<') && !first.startsWith('$')) {
    if (modes) {
      const known = [...modes.matchAll(/'([^']+)'/g)].map(m => m[1])
      if (!known.includes(first)) problems.push(`${where} quotes "${text}" but ${entry} has no mode ${first}. It takes ${known.join(', ')}.`)
    } else if (dispatches) {
      const command = join(folder, `${first}.mjs`)
      if (existsSync(join(root, command))) sources.push(readFileSync(join(root, command), 'utf8'))
      else problems.push(`${where} quotes "${text}" but ${command} does not exist.`)
    }
  }
  const flags = sources.map(declared).reduce((all, set) => new Set([...all, ...set]), new Set())
  for (const arg of args) {
    const flag = arg.match(/^--([\w-]+)/)?.[1]
    if (flag && !flags.has(flag)) problems.push(`${where} quotes "${text}" but ${entry} takes no --${flag}.`)
  }
  return problems
}

export function check({ root }) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: root, encoding: 'utf8' }).split('\0').filter(f => f && existsSync(join(root, f)))
  return files.flatMap(file => commandsIn(readFileSync(join(root, file), 'utf8')).flatMap(c => problemsIn(root, file, c)))
}
