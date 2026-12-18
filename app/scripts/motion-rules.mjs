import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const TODO_FILE = 'scripts/motion-todo.txt'

export const LAYOUT = /^(?:width|height|min-width|min-height|max-width|max-height|margin(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|top|left|right|bottom|inset(?:-[a-z-]+)?|grid-template-(?:rows|columns|areas)|flex-basis|gap|row-gap|column-gap)$/
const QUIET = /^(?:opacity|color|background-color)$/
const HIGHLIGHT = /^(?:background|background-color|color)$/
const KEYWORD_EASING = /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/
const FUNCTION_EASING = /^(?:cubic-bezier|steps|linear)\(/
const TIME = /^-?(?:\d+\.?\d*|\.\d+)m?s$/
const ZERO = /^-?0*\.?0*m?s$/

const splitTop = (text, sep = ',') => {
  const parts = []
  let depth = 0
  let cur = ''
  for (const c of text) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === sep && !depth) {
      parts.push(cur)
      cur = ''
    } else cur += c
  }
  parts.push(cur)
  return parts.map(p => p.trim()).filter(Boolean)
}

export function readEasings(tokensCss) {
  const easing = new Set()
  for (const m of tokensCss.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    const value = m[2].trim()
    if (KEYWORD_EASING.test(value) || FUNCTION_EASING.test(value)) easing.add(m[1])
  }
  return easing
}

const varName = token => /^var\((--[\w-]+)\)$/.exec(token)?.[1] ?? null

function readItem(item, easings) {
  const tokens = splitTop(item.replace(/!important/, ''), ' ')
  const out = { tokens, times: [], easing: null, property: null, rest: [] }
  for (const token of tokens) {
    const name = varName(token)
    if (KEYWORD_EASING.test(token) || FUNCTION_EASING.test(token) || (name && (easings.has(name) || /ease/.test(name)))) out.easing = token
    else if (TIME.test(token) || name) out.times.push(token)
    else if (out.property === null && /^[a-z-]+$/.test(token) && !/^(?:infinite|alternate|reverse|forwards|backwards|both|normal|running|paused|alternate-reverse)$/.test(token)) out.property = token
    else out.rest.push(token)
  }
  return out
}

const literalTime = token => TIME.test(token) && !ZERO.test(token)

export function declarationProblems(input) {
  const merged = new Map()
  for (const p of itemProblems(input)) merged.set(p.rule, merged.has(p.rule) ? `${merged.get(p.rule)}; ${p.message}` : p.message)
  return [...merged].map(([rule, message]) => ({ rule, message }))
}

function itemProblems({ prop, value, body = '', inKeyframes = false, inReduce = false, hovered = true, easings = new Set(), keyframeProps = new Map() }) {
  const problems = []
  const add = (rule, message) => problems.push({ rule, message })
  if (inKeyframes) {
    if (LAYOUT.test(prop)) add('css/no-layout-transition', `animates ${prop}, which moves layout on every frame; animate transform or opacity, or hold the space`)
    return problems
  }
  const loop = /\binfinite\b/.test(body)
  const scrollDriven = /animation-timeline\s*:\s*(?:scroll|view)\(/.test(body)
  if (prop === 'transition' || prop === 'animation') {
    for (const item of splitTop(value)) {
      if (/^none\b/.test(item)) continue
      const read = readItem(item, easings)
      const infinite = /\binfinite\b/.test(item)
      if (!infinite) {
        const raw = read.tokens.filter(literalTime)
        if (raw.length || /cubic-bezier\(/.test(item)) add('css/motion-token-only', `${prop}: ${item} uses ${[...raw, ...(item.match(/cubic-bezier\([^)]*\)/g) ?? [])].join(' and ')}; use var(--duration-…) and var(--ease-…)`)
      }
      if (prop === 'transition') {
        if (!read.easing) add('css/motion-explicit-easing', `transition: ${item} names no timing function, so it runs ease; add var(--ease-…)`)
        else if (read.easing === 'ease') add('css/motion-explicit-easing', `transition: ${item} uses ease; name a var(--ease-…)`)
        const property = read.property ?? 'all'
        if (property === 'all') add('css/no-transition-all', `transition: ${item} ${read.property ? 'transitions all' : 'names no property, so it transitions all'}; name each property`)
        if (LAYOUT.test(property)) add('css/no-layout-transition', `transition: ${item} animates ${property}, which moves layout on every frame; animate transform or opacity, or hold the space`)
        if (hovered && HIGHLIGHT.test(property) && read.times[0] !== 'var(--speed-highlight-out)') add('css/highlight-in-zero', `transition: ${item} lights ${property} over ${read.times[0] ?? '0s'}; use var(--speed-highlight-out) var(--ease-quad-out), with var(--speed-highlight-in) on :hover, or the .hl utility`)
        if (inReduce && !QUIET.test(property)) add('css/reduced-motion-opacity-only', `under reduced motion, transition: ${item} moves ${property}; only opacity, color and background-color may change there`)
      } else if (inReduce && !scrollDriven) {
        const name = read.property
        const moves = [...(keyframeProps.get(name) ?? [])].filter(p => !QUIET.test(p))
        if (moves.length) add('css/reduced-motion-opacity-only', `under reduced motion, animation: ${item} plays ${name}, which changes ${moves.join(', ')}; only opacity, color and background-color may change there`)
      }
    }
    return problems
  }
  if (/^(?:transition|animation)-(?:duration|delay)$/.test(prop) && !(prop.startsWith('animation') && loop)) {
    const raw = splitTop(value).filter(literalTime)
    if (raw.length) add('css/motion-token-only', `${prop}: ${value} uses ${raw.join(' and ')}; use var(--duration-…)`)
  }
  if (/^(?:transition|animation)-timing-function$/.test(prop)) {
    if (/cubic-bezier\(/.test(value)) add('css/motion-token-only', `${prop}: ${value} writes a curve by hand; use var(--ease-…)`)
    if (prop === 'transition-timing-function' && splitTop(value).includes('ease')) add('css/motion-explicit-easing', `${prop}: ease; name a var(--ease-…)`)
  }
  if (prop === 'transition-property') {
    for (const p of splitTop(value)) {
      if (p === 'all') add('css/no-transition-all', 'transition-property: all; name each property')
      if (LAYOUT.test(p)) add('css/no-layout-transition', `transition-property: ${p} moves layout on every frame; animate transform or opacity, or hold the space`)
      if (inReduce && !QUIET.test(p) && p !== 'none') add('css/reduced-motion-opacity-only', `under reduced motion, transition-property: ${p}; only opacity, color and background-color may change there`)
    }
  }
  return problems
}

export const todoKey = ({ rule, file, subject }) => `${rule} | ${file} | ${String(subject).replace(/\s+/g, ' ').trim()}`

export function readTodo(app) {
  const file = join(app, TODO_FILE)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(line => line.trim())
}

export function settleTodo(findings, todo) {
  const left = new Map()
  for (const line of todo) left.set(line, (left.get(line) ?? 0) + 1)
  const fresh = []
  for (const finding of findings) {
    const key = todoKey(finding)
    if (left.get(key)) left.set(key, left.get(key) - 1)
    else fresh.push(finding)
  }
  const stale = [...left].flatMap(([line, n]) => Array(n).fill(line))
  return { fresh, stale }
}

export function pruneTodo(app, stale) {
  const drop = new Map()
  for (const line of stale) drop.set(line, (drop.get(line) ?? 0) + 1)
  const kept = readTodo(app).filter(line => {
    if (!drop.get(line)) return true
    drop.set(line, drop.get(line) - 1)
    return false
  })
  writeFileSync(join(app, TODO_FILE), kept.sort().map(line => `${line}\n`).join(''))
  return kept.length
}
