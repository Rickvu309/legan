import * as doom from '@airdesign/doom'
import type { Text } from '@airdesign/doom'
import { SIGNED_NUMBER } from './signed-number.js'

const spaced = (chars: string) => chars.replace(/\s+/g, ' ').trim()

function withoutMarks(chars: string): string | null {
  const { chars: read, spans, paras } = doom.textFromMarkdown(chars, 'body')
  return spans.length === 0 && paras.every(({ list }) => list === undefined) && spaced(read) === spaced(chars) ? null : read
}

export const shown = (chars: string): string => withoutMarks(chars.replace(SIGNED_NUMBER, '$1\\$2')) ?? chars

export const asWritten = (chars: string): string =>
  withoutMarks(chars) === null ? chars : doom.textToMarkdown({ chars, spans: [], paras: chars.split('\n').map(() => ({})), style: 'body', resize: 'fixed', alignV: 'top' } as Text)

export const afterNumber = (chars: string): string => asWritten(`0${chars}`).slice(1)

export function everyText(value: unknown, change: (chars: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map(each => everyText(each, change))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, everyText(each, change)]))
}

export function withShownBlocks(fold: doom.Doom): doom.Doom {
  const nodes = new Map(fold.nodes)
  for (const [id, node] of nodes) {
    const origin = doom.propOf(node, 'origin')
    if (origin) nodes.set(id, { ...node, origin: { ...origin, props: everyText(origin.props, shown) } } as doom.Node)
  }
  return { ...fold, nodes }
}
