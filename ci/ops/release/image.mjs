export const SERVER = 'server/'
export const BUILD_FILES = ['Dockerfile', '.dockerignore']

const escape = text => text.replace(/[.+^${}()|[\]\\]/g, '\\$&')

function toRegExp(pattern) {
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        out += '(?:.*/)?'
        i += 2
      } else {
        out += '.*'
        i += 1
      }
    } else if (c === '*') out += '[^/]*'
    else if (c === '?') out += '[^/]'
    else out += escape(c)
  }
  return new RegExp(`^${out}$`)
}

export function parseIgnore(text) {
  return text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => {
    const negated = line.startsWith('!')
    const pattern = (negated ? line.slice(1) : line).replace(/^\/+/, '').replace(/\/+$/, '')
    return { negated, match: toRegExp(pattern) }
  })
}

export function inImage(rules, path) {
  const parts = path.split('/')
  const prefixes = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
  let excluded = false
  for (const rule of rules) if (prefixes.some(prefix => rule.match.test(prefix))) excluded = !rule.negated
  return !excluded
}

export function judgeServerFiles(files, ignoreText) {
  const rules = parseIgnore(ignoreText ?? '')
  const runtime = []
  const other = []
  for (const file of files) {
    if (!file.startsWith(SERVER)) continue
    const inside = file.slice(SERVER.length)
    if (BUILD_FILES.includes(inside) || inImage(rules, inside)) runtime.push(file)
    else other.push(file)
  }
  return { runtime, other }
}
