import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'baseline and allow-lists only shrink: outtrue-baseline.json, motion-todo.txt and SCALED_ALLOWED'
export const fix = 'fix the new violation instead of raising a count in app/lint/outtrue-baseline.json, adding a line to app/scripts/motion-todo.txt, or adding a selector to SCALED_ALLOWED in app/scripts/scaled-text.mjs.'
export const needsBase = true

const FILES = {
  baseline: 'app/lint/outtrue-baseline.json',
  motion: 'app/scripts/motion-todo.txt',
  scaled: 'app/scripts/scaled-text.mjs',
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
      const prev = prevRules[rule] ?? 0
      if (count > prev) {
        problems.push(`${FILES.baseline}: ${file} ${rule} grew from ${prev} to ${count}`)
      }
    }
  }
  return problems
}

export function todoGrowth(beforeText, afterText) {
  const prev = new Set(beforeText.split('\n').map(l => l.trim()).filter(Boolean))
  return afterText.split('\n').map(l => l.trim()).filter(l => l && !prev.has(l))
    .map(line => `${FILES.motion}: added "${line}"`)
}

export function scaledEntries(src) {
  const match = /export const SCALED_ALLOWED\s*=\s*\[([\s\S]*?)\]/.exec(src)
  if (!match) return []
  return [...match[1].matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m => m[2])
}

export function scaledGrowth(beforeSrc, afterSrc) {
  const prev = new Set(scaledEntries(beforeSrc))
  return scaledEntries(afterSrc).filter(entry => !prev.has(entry))
    .map(entry => `${FILES.scaled}: added "${entry}" to SCALED_ALLOWED`)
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
