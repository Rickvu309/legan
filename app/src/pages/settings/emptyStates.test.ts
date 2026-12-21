import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'

const FENCED = new Set(['addComputer.tsx', 'agents.tsx', 'computers.tsx', 'thisComputer.tsx'])
const here = new URL('./', import.meta.url)
const files = [
  ...readdirSync(here).filter(f => f.endsWith('.tsx') && !f.endsWith('.stories.tsx') && !FENCED.has(f)).map(f => new URL(f, here)),
  new URL('../org/Members.tsx', here),
]

function emptyStates(source: string) {
  const found: { tag: string; line: number }[] = []
  let at = source.indexOf('<EmptyState')
  while (at >= 0) {
    let depth = 0
    let end = at
    for (; end < source.length; end++) {
      const ch = source[end]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (ch === '>' && depth === 0 && source[end - 1] !== '=') break
    }
    found.push({ tag: source.slice(at, end + 1), line: source.slice(0, at).split('\n').length })
    at = source.indexOf('<EmptyState', end)
  }
  return found
}

const strings = (expr: string) => [...expr.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map(m => m[1] ?? m[2] ?? m[3]!)

test('every settings empty state has a title, one muted line under about 60 characters and at most one button, passed as action', () => {
  const faults = []
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const name = file.pathname.split('/').slice(-2).join('/')
    for (const { tag, line } of emptyStates(source)) {
      const where = `${name}:${line}`
      if (!tag.endsWith('/>')) faults.push(`${where} passes children; pass the one button as action`)
      if (/\b(secondaryText|after)=/.test(tag)) faults.push(`${where} uses secondaryText or after`)
      if (!/\btitle=/.test(tag)) faults.push(`${where} has no title`)
      const text = /\btext=("[^"]*"|\{.*?\}(?=\s+\w+=|\s*\/?>))/s.exec(tag)?.[1] ?? ''
      for (const words of strings(text)) if (words.length > 60) faults.push(`${where} text is ${words.length} characters: ${words}`)
      const action = /\baction=\{(.*?)\}(?=\s+\w+=|\s*\/>)/s.exec(tag)?.[1] ?? ''
      if ((action.match(/<Button\b/g) ?? []).length > 1) faults.push(`${where} offers more than one button`)
    }
  }
  assert.deepEqual(faults, [])
})
