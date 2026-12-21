import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'baseline and allow-lists only shrink: outtrue-baseline.json, motion-todo.txt and SCALED_ALLOWED'
export const fix = 'fix the new violation instead of raising a count in app/lint/outtrue-baseline.json, adding a line to app/scripts/motion-todo.txt, or adding a selector to SCALED_ALLOWED in app/scripts/scaled-text.mjs.'
export const needsBase = true

const FILES = {
  baseline: 'app/lint/outtrue-baseline.json',
  motion: 'app/scripts/motion-todo.txt',
  scaled: 'app/scripts/scaled-text.mjs',
}

function renamedCount(before, after, key) {
  const typed = /^(.*)\.(ts|tsx)$/.exec(key)
  if (!typed) return undefined
  const old = [`${typed[1]}.js`, `${typed[1]}.jsx`].find(name => name in before && !(name in after))
  return old === undefined ? undefined : before[old]
}

export function baselineGrowth(beforeJson, afterJson) {
  const before = JSON.parse(beforeJson)
  const after = JSON.parse(afterJson)
  const problems = []
  for (const [file, rules] of Object.entries(after)) {
    const prevRules = before[file]
    if (!prevRules) {
      problems.push(`${FILES.baseline}: added new file ${file}`)
      continue
    }
    for (const [rule, count] of Object.entries(rules)) {
      const prev = prevRules[rule] ?? renamedCount(prevRules, rules, rule) ?? 0
      if (count > prev) {
        problems.push(`${FILES.baseline}: ${file} ${rule} grew from ${prev} to ${count}`)
      }
    }
  }
  return problems
}

function lineCounts(text) {
  const counts = new Map()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return counts
}

function renamedLines(before, after) {
  const spare = new Map()
  return line => {
    const typed = /^(.+? \| .*)\.(ts|tsx)( \| .*)$/.exec(line)
    if (!typed) return 0
    const old = [`${typed[1]}.js${typed[3]}`, `${typed[1]}.jsx${typed[3]}`].find(name => before.has(name) && !after.has(name) && (spare.get(name) ?? before.get(name)) > 0)
    if (old === undefined) return 0
    spare.set(old, (spare.get(old) ?? before.get(old)) - 1)
    return 1
  }
}

export function todoGrowth(beforeText, afterText) {
  const before = lineCounts(beforeText)
  const after = lineCounts(afterText)
  const carry = renamedLines(before, after)
  const problems = []
  for (const [line, count] of after) {
    let prev = before.get(line) ?? 0
    while (count > prev && carry(line)) prev++
    if (count > prev) {
      problems.push(prev === 0
        ? `${FILES.motion}: added "${line}"`
        : `${FILES.motion}: "${line}" count grew from ${prev} to ${count}`)
    }
  }
  return problems
}

export function scaledEntries(src) {
  const { program } = parseSync('scaled-text.mjs', src)
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl?.type !== 'VariableDeclaration') continue
    for (const d of decl.declarations) {
      if (d.id?.type !== 'Identifier' || d.id.name !== 'SCALED_ALLOWED') continue
      if (d.init?.type !== 'ArrayExpression') return { entries: [], nonLiteral: true }
      const entries = []
      let nonLiteral = false
      for (const el of d.init.elements) {
        if (el?.type === 'Literal' && typeof el.value === 'string') entries.push(el.value)
        else if (el?.type === 'TemplateLiteral' && !el.expressions.length) entries.push(el.quasis[0]?.value?.cooked ?? '')
        else nonLiteral = true
      }
      return { entries, nonLiteral }
    }
  }
  return { entries: [], nonLiteral: false }
}

export function scaledGrowth(beforeSrc, afterSrc) {
  const prev = new Set(scaledEntries(beforeSrc).entries)
  const after = scaledEntries(afterSrc)
  const problems = after.entries.filter(entry => !prev.has(entry))
    .map(entry => `${FILES.scaled}: added "${entry}" to SCALED_ALLOWED`)
  if (after.nonLiteral) problems.push(`${FILES.scaled}: SCALED_ALLOWED must contain only plain string literals`)
  return problems
}

function readAt(root, ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    return null
  }
}

export function check({ root, base }) {
  const problems = []
  const readNow = file => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null
  const baseBaseline = readAt(root, base, FILES.baseline)
  const nowBaseline = readNow(FILES.baseline)
  if (baseBaseline && nowBaseline) problems.push(...baselineGrowth(baseBaseline, nowBaseline))

  const baseMotion = readAt(root, base, FILES.motion)
  const nowMotion = readNow(FILES.motion)
  if (baseMotion && nowMotion) problems.push(...todoGrowth(baseMotion, nowMotion))

  const baseScaled = readAt(root, base, FILES.scaled)
  const nowScaled = readNow(FILES.scaled)
  if (baseScaled && nowScaled) problems.push(...scaledGrowth(baseScaled, nowScaled))
  return problems
}
