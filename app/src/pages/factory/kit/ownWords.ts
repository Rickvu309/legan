import type { Block } from '../../../../../shared/index.ts'
import { plainText } from '../comments/anchor.ts'

type Words = Readonly<Record<string, unknown>>

const TYPED = ['title', 'from', 'body', 'criteria', 'preconditions', 'steps', 'outOfScope']

const partText = (part: unknown): string => {
  if (typeof part === 'string') return part
  if (typeof part !== 'object' || part === null) return ''
  if ('type' in part) return part.type === 'picture' && 'alt' in part ? String(part.alt) : plainText(part as Block)
  return ['text', 'action', 'expected'].map(name => (part as Words)[name]).filter(text => typeof text === 'string').join('\n')
}

const linesOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).flatMap(part => partText(part).split('\n')).filter(line => line.trim())

export function ownWords(mine: Words, base: Words): string {
  return TYPED.flatMap(field => {
    const before = new Set(linesOf(base[field]))
    return linesOf(mine[field]).filter(line => !before.has(line))
  }).join('\n')
}
