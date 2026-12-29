import { existsSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

export const MAX_ANNOTATIONS = 25

export const escapeData = text => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
export const escapeProperty = text => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C')

const CHECK_FAULT = /^((?:[\w.@/-]+\/[\w.@-]+|[\w.@-]+\.[a-z0-9]+|Dockerfile)):(\d+)(?::(\d+))?(?::\s*|\s+)(.+)$/i
const TSC_FAULT = /^([^\s(]+)\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+:\s*.+)$/
const OXLINT_HEADER = /^\s*(?:!|×|x|⚠)\s+(.+)$/
const OXLINT_SPAN = /^\s*(?:,-|╭─)\[(.+?):(\d+):(\d+)\]$/
const COLON_FAULT = /^((?:[\w.@/-]+\/[\w.@-]+|[\w.@-]+\.[a-z0-9]+)):(\d+):(\d+):\s*(.+)$/i

const cleanPath = file => String(file).replaceAll('\\', '/').replace(/^\.\//, '')

function resolveFile(raw, { cwd = '', root } = {}) {
  let file = cleanPath(raw)
  if (root && file.startsWith('/')) {
    const rel = cleanPath(relative(root, file))
    if (!rel.startsWith('..')) file = rel
  }
  const dir = cleanPath(cwd)
  if (!dir || dir === '.' || file.startsWith('/')) return file
  if (root && existsSync(join(root, file))) return file
  if (file === dir || file.startsWith(`${dir}/`)) return file
  return posix.normalize(posix.join(dir, file))
}

export function formatAnnotation({ level = 'error', file, line, col, title, message }) {
  const props = []
  if (file) props.push(`file=${escapeProperty(cleanPath(file))}`)
  if (line != null && Number(line) > 0) props.push(`line=${Number(line)}`)
  if (col != null && Number(col) > 0) props.push(`col=${Number(col)}`)
  if (title) props.push(`title=${escapeProperty(title)}`)
  const head = props.length ? `::${level} ${props.join(',')}::` : `::${level}::`
  return `${head}${escapeData(message)}`
}

export function parseCheckFaults(problems, { title } = {}) {
  const items = []
  for (const problem of problems) {
    const match = stripVTControlCharacters(String(problem)).trim().match(CHECK_FAULT)
    if (!match) continue
    const [, file, line, col, message] = match
    items.push({
      level: 'error',
      file,
      line: Number(line),
      ...(col ? { col: Number(col) } : {}),
      ...(title ? { title } : {}),
      message: message.trim(),
    })
  }
  return items
}

export function cwdOfStep({ cwd = '', cmd = '' }, root) {
  const base = root && cwd ? cleanPath(relative(root, cwd)) : cleanPath(cwd)
  const flag = String(cmd).match(/--cwd\s+([^\s'"]+)/)?.[1]
  if (!flag) return base === '.' ? '' : base
  return base && base !== '.' ? posix.normalize(posix.join(base, cleanPath(flag))) : cleanPath(flag)
}

export function parseStepFaults(output, { cwd = '', root, title } = {}) {
  const lines = stripVTControlCharacters(String(output ?? '')).split(/\r?\n/)
  const items = []
  let pending = null
  for (const line of lines) {
    const tsc = line.trim().match(TSC_FAULT)
    if (tsc) {
      const [, rawFile, ln, col, level, message] = tsc
      items.push({
        level: level === 'warning' ? 'warning' : 'error',
        file: resolveFile(rawFile, { cwd, root }),
        line: Number(ln),
        col: Number(col),
        ...(title ? { title } : {}),
        message: message.trim(),
      })
      pending = null
      continue
    }
    const header = line.match(OXLINT_HEADER)
    if (header) {
      pending = header[1].trim()
      continue
    }
    if (pending) {
      const span = line.match(OXLINT_SPAN)
      if (span) {
        const [, rawFile, ln, col] = span
        items.push({
          level: 'error',
          file: resolveFile(rawFile, { cwd, root }),
          line: Number(ln),
          col: Number(col),
          ...(title ? { title } : {}),
          message: pending,
        })
        pending = null
        continue
      }
      if (!line.trim()) pending = null
    }
    const colon = line.trim().match(COLON_FAULT)
    if (colon) {
      const [, rawFile, ln, col, message] = colon
      items.push({
        level: 'error',
        file: resolveFile(rawFile, { cwd, root }),
        line: Number(ln),
        col: Number(col),
        ...(title ? { title } : {}),
        message: message.trim(),
      })
    }
  }
  return items
}

export function emitAnnotations(items, { env = process.env, write = line => console.log(line), limit = MAX_ANNOTATIONS } = {}) {
  if (env.GITHUB_ACTIONS !== 'true') return 0
  const seen = new Set()
  let count = 0
  for (const item of items) {
    if (count >= limit) break
    const formatted = formatAnnotation(item)
    if (seen.has(formatted)) continue
    seen.add(formatted)
    write(formatted)
    count++
  }
  return count
}
