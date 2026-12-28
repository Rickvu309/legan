import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'regular expressions contain no exponential backtracking (ReDoS) patterns'
export const fix = 'eliminate nested unbounded quantifiers without a mandatory disjoint separator, and remove overlapping repeated alternations.'

const ROOTS = ['app/src', 'server/src', 'runner', 'shared', 'ci', 'site', 'docs-site', 'cli']
const CODE = /\.(?:[cm]?[jt]s|tsx|jsx)$/
const SKIP = /(?:\.test\.|\.stories\.|\/test\/)/

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

function langOf(file) {
  if (file.endsWith('.tsx')) return 'tsx'
  if (file.endsWith('.jsx')) return 'jsx'
  if (file.endsWith('.ts') || file.endsWith('.mts') || file.endsWith('.cts')) return 'ts'
  return 'js'
}

function walk(node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walk(child, fn)
    } else if (value && typeof value.type === 'string') {
      walk(value, fn)
    }
  }
}

function readQuantifier(pattern, index) {
  const ch = pattern[index]
  if (ch === '+' || ch === '*') return { unbounded: true, optional: ch === '*', end: index + 1 + (pattern[index + 1] === '?' ? 1 : 0) }
  if (ch === '?') return { unbounded: false, optional: true, end: index + 1 + (pattern[index + 1] === '?' ? 1 : 0) }
  if (ch === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}\??/.exec(pattern.slice(index))
    if (match) {
      const min = Number(match[1])
      const unbounded = match[2] === ''
      return { unbounded, optional: min === 0, end: index + match[0].length }
    }
  }
  return null
}

function parseGroup(pattern, start) {
  let i = start
  if (pattern[i] === '?' && (pattern[i + 1] === ':' || pattern[i + 1] === '=' || pattern[i + 1] === '!' || pattern[i + 1] === '<')) {
    if (pattern[i + 1] === '<' && pattern[i + 2] !== '=' && pattern[i + 2] !== '!') {
      const close = pattern.indexOf('>', i + 2)
      i = close > 0 ? close + 1 : i + 2
    } else {
      i += pattern[i + 1] === '<' ? 3 : 2
    }
  }
  const branches = [[]]
  while (i < pattern.length && pattern[i] !== ')') {
    const ch = pattern[i]
    if (ch === '|') {
      branches.push([])
      i++
      continue
    }
    let atom
    if (ch === '\\') {
      let end = i + 2
      if ((pattern[i + 1] === 'p' || pattern[i + 1] === 'P') && pattern[i + 2] === '{') {
        const close = pattern.indexOf('}', i + 3)
        if (close > 0) end = close + 1
      } else if (pattern[i + 1] === 'u' && pattern[i + 2] === '{') {
        const close = pattern.indexOf('}', i + 3)
        if (close > 0) end = close + 1
      } else if (pattern[i + 1] === 'x') {
        end = i + 4
      } else if (pattern[i + 1] === 'u') {
        end = i + 6
      }
      atom = { kind: 'token', raw: pattern.slice(i, end) }
      i = end
    } else if (ch === '[') {
      let j = i + 1
      if (pattern[j] === '^') j++
      if (pattern[j] === ']') j++
      while (j < pattern.length && pattern[j] !== ']') {
        if (pattern[j] === '\\') j += 2
        else j++
      }
      atom = { kind: 'class', raw: pattern.slice(i, j + 1) }
      i = j + 1
    } else if (ch === '(') {
      const inner = parseGroup(pattern, i + 1)
      atom = { kind: 'group', branches: inner.branches, raw: pattern.slice(i, inner.end) }
      i = inner.end
    } else {
      atom = { kind: ch === '.' ? 'dot' : 'literal', raw: ch }
      i++
    }
    const q = readQuantifier(pattern, i)
    if (q) {
      atom.quant = q
      i = q.end
    }
    branches[branches.length - 1].push(atom)
  }
  return { branches, end: i < pattern.length ? i + 1 : i }
}

const ANCHOR = /^\\[bB]|\^|\$$/

function sampleCharsFromClass(classRaw) {
  const inner = classRaw.slice(1, -1)
  const chars = []
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      chars.push(inner[i + 1])
      i++
    } else if (i + 2 < inner.length && inner[i + 1] === '-') {
      chars.push(inner[i], inner[i + 2])
      i += 2
    } else {
      chars.push(inner[i])
    }
  }
  return chars
}

function classContainsChar(classRaw, ch) {
  const negated = classRaw.startsWith('[^')
  const inner = classRaw.slice(negated ? 2 : 1, -1)
  if (ch === '\n' || ch === 'n') {
    const hasNewline = inner.includes('\\n') || inner.includes('\\s')
    return negated ? !hasNewline : hasNewline
  }
  if (ch === ' ') {
    const hasSpace = inner.includes(' ') || inner.includes('\\s')
    return negated ? !hasSpace : hasSpace
  }
  if (ch === '-') {
    const hasDash = /(?:^|[^\\])-$|^-|\\-/.test(inner)
    return negated ? !hasDash : hasDash
  }
  const withoutRanges = inner.replace(/[A-Za-z0-9]-[A-Za-z0-9]/g, '')
  let hit = withoutRanges.includes(ch) || inner.includes(`\\${ch}`)
  if (!hit && /[a-z]/.test(ch) && /a-z|\\w/.test(inner)) hit = true
  if (!hit && /[A-Z]/.test(ch) && /A-Z|\\w/.test(inner)) hit = true
  if (!hit && /[0-9]/.test(ch) && /0-9|\\d|\\w/.test(inner)) hit = true
  if (!hit && ch === '_' && inner.includes('\\w')) hit = true
  return negated ? !hit : hit
}

function isDisjointSeparator(atom, otherRaw, flags) {
  if (!atom || atom.quant?.optional || ANCHOR.test(atom.raw)) return false
  if (atom.kind === 'token' && /^\\[1-9]$/.test(atom.raw)) {
    return otherRaw === '\\s'
  }
  if (atom.raw === '\\n' || atom.raw === '\\r') {
    if (otherRaw === '.' && !flags.includes('s')) return true
    if (otherRaw.startsWith('[^') && otherRaw.includes('\\n')) return true
    if (otherRaw.startsWith('[') && !otherRaw.startsWith('[^') && !otherRaw.includes('\\n') && !otherRaw.includes('\\s')) return true
    return false
  }
  if (atom.kind === 'dot' || atom.raw === '\\s' || atom.raw === '\\S' || atom.raw === '\\w' || atom.raw === '\\d') {
    if (atom.raw === '\\s' && (/\\S|\[\^[^\]]*\\s/.test(otherRaw) || (otherRaw.startsWith('[') && !otherRaw.startsWith('[^') && !otherRaw.includes('\\s') && !otherRaw.includes(' ')))) return true
    if (atom.raw === '\\S' && otherRaw === '\\s') return true
    return false
  }
  if (atom.kind === 'literal' || (atom.kind === 'token' && /^\\[^dDsSwWpPbB0-9]/.test(atom.raw))) {
    const ch = atom.raw.startsWith('\\') ? atom.raw.slice(1) : atom.raw
    if (otherRaw === '.' || otherRaw === '[\\s\\S]' || otherRaw === '[^]') return false
    if (otherRaw === '\\w') return !/[A-Za-z0-9_]/.test(ch)
    if (otherRaw === '\\d') return !/[0-9]/.test(ch)
    if (otherRaw === '\\s') return !/\s/.test(ch)
    if (otherRaw === '\\S') return /\s/.test(ch)
    if (otherRaw.startsWith('[')) return !classContainsChar(otherRaw, ch)
    return atom.raw !== otherRaw
  }
  if (atom.kind === 'class' && !atom.raw.startsWith('[^')) {
    if (otherRaw === '\\d') return !/[0-9]|\\d/.test(atom.raw)
    if (otherRaw === '\\s') return !/\s|\\s/.test(atom.raw)
    if (otherRaw.startsWith('[^')) {
      const inner = atom.raw.slice(1, -1).replace(/\\(.)/g, '$1')
      return inner.length > 0 && [...inner].every(ch => otherRaw.includes(ch))
    }
    if (otherRaw.includes('\\p{Cf}') && !atom.raw.includes('\\p{')) return true
    if (otherRaw.startsWith('[') && !otherRaw.startsWith('[^')) {
      const chars = sampleCharsFromClass(atom.raw)
      return chars.length > 0 && chars.every(ch => !classContainsChar(otherRaw, ch))
    }
  }
  if (atom.kind === 'group') {
    return atom.branches.every(branch => branch.some(child => isDisjointSeparator(child, otherRaw, flags)))
  }
  return false
}

function hasMandatoryDelimiter(branch, unboundedAtom, inheritedSeparators, flags) {
  for (const atom of branch) {
    if (atom === unboundedAtom) continue
    if (isDisjointSeparator(atom, unboundedAtom.raw, flags)) return true
  }
  for (const sep of inheritedSeparators) {
    if (isDisjointSeparator(sep, unboundedAtom.raw, flags)) return true
  }
  return false
}

function isLazyBoundedTag(branch, atom) {
  if (!atom.quant?.unbounded) return false
  const idx = branch.indexOf(atom)
  if (idx < 0 || idx >= branch.length - 1) return false
  const before = branch.slice(0, idx).filter(a => a.kind === 'literal').length
  const after = branch.slice(idx + 1).filter(a => a.kind === 'literal').length
  return before >= 2 && after >= 2
}

function literalText(branch) {
  let out = ''
  for (const atom of branch) {
    if (atom.quant) return null
    if (atom.kind === 'literal') out += atom.raw
    else if (atom.kind === 'token' && /^\\[^dDsSwWpPbB0-9]/.test(atom.raw)) out += atom.raw.slice(1)
    else return null
  }
  return out || null
}

export function analyzeRegex(pattern, flags = '') {
  const root = parseGroup(pattern, 0)
  let reason = null

  function inspect(branches, insideUnbounded, inheritedSeparators) {
    if (reason) return
    if (insideUnbounded && branches.length > 1) {
      const words = branches.map(literalText).filter(Boolean)
      for (let i = 0; i < words.length; i++) {
        for (let j = i + 1; j < words.length; j++) {
          const a = words[i]
          const b = words[j]
          if (a === b || a.startsWith(b) || b.startsWith(a)) {
            if (!inheritedSeparators.some(sep => !sep.quant?.optional && sep.kind === 'literal' && !a.includes(sep.raw) && !b.includes(sep.raw))) {
              reason = `overlapping repeated alternation ("${a}" | "${b}")`
              return
            }
          }
        }
      }
    }
    for (const branch of branches) {
      for (const atom of branch) {
        const unbounded = !!atom.quant?.unbounded
        if (insideUnbounded && unbounded && atom.kind !== 'group') {
          if (!hasMandatoryDelimiter(branch, atom, inheritedSeparators, flags) && !isLazyBoundedTag(branch, atom)) {
            reason = `nested unbounded quantifier (${atom.raw}) without a mandatory disjoint separator`
            return
          }
        }
        if (atom.kind === 'group') {
          const groupSeps = [...inheritedSeparators, ...branch.filter(a => a !== atom && !a.quant?.optional)]
          if (insideUnbounded && unbounded && !hasMandatoryDelimiter(branch, atom, inheritedSeparators, flags)) {
            reason = `nested unbounded group ${atom.raw}`
            return
          }
          inspect(atom.branches, insideUnbounded || unbounded, unbounded ? [] : groupSeps)
          if (reason) return
        }
      }
    }
  }

  inspect(root.branches, false, [])
  return reason
}

export function scanSource(file, source) {
  if (!CODE.test(file) || SKIP.test(file)) return []
  const parsed = parseSync(file, source, { lang: langOf(file) })
  const problems = []
  walk(parsed.program, node => {
    if (node.type === 'Literal' && node.regex?.pattern) {
      const reason = analyzeRegex(node.regex.pattern, node.regex.flags ?? '')
      if (reason) {
        problems.push(`${file}:${lineOf(source, node.start)}  redos-regex  /${node.regex.pattern}/${node.regex.flags} has exponential backtracking risk (${reason})`)
      }
    }
  })
  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const listed = execFileSync('git', ['ls-files', '--', ...ROOTS], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const problems = []
  for (const file of listed) {
    if (!CODE.test(file) || SKIP.test(file)) continue
    const full = join(root, file)
    if (!existsSync(full)) continue
    problems.push(...scan(file, readFileSync(full, 'utf8')))
  }
  return problems
}
