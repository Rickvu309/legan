import { isDeepStrictEqual } from 'node:util'
import type { AgentSignature } from '../../../../../shared/index.ts'
import { cut } from '../../../platform/index.ts'
import { nfc } from '../../../platform/whole.ts'

type Data = Readonly<Record<string, unknown>>

export type Agent = AgentSignature

export const AGENT_WORDS = 'agentWords'

const NAME_CHARS = 80
const LISTS = ['replies', 'value'] as const
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\s]+/gu

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

export const signatureOf = ({ id, name }: Agent): Agent => ({ id, name: cut(nfc(name).replace(UNSEEN, ' ').trim(), NAME_CHARS) || 'Agent' })

const isSigned = (item: Data): boolean => item['agent'] !== undefined || LISTS.some(list => itemsOf(item[list]).some(inner => isData(inner) && isSigned(inner)))

const inOneOrder = (_: string, value: unknown): unknown => (isData(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value)

const ownPart = (item: Data): Data => Object.fromEntries(Object.entries(item).filter(([field]) => !LISTS.some(list => list === field)))

const keyOf = (item: Data): string => JSON.stringify(item['id'] === undefined ? ownPart(item) : [item['id']], inOneOrder)

function signedItems(next: readonly unknown[], before: unknown, text: string, agent?: Agent): unknown[] | null {
  const earlier = Map.groupBy(itemsOf(before).filter(isData), keyOf)
  const earlierOf = (item: Data): Data | null => {
    const same = earlier.get(keyOf(item)) ?? []
    return (same.length > 1 ? same.shift() : same[0]) ?? null
  }
  const items: unknown[] = []
  for (const item of next) {
    const one = isData(item) ? signed(item, earlierOf(item), text, agent) : item
    if (one === null && item !== null) return null
    items.push(one)
  }
  return items
}

export function signedIn(list: string, next: Data, before: Data | null, text: string, agent?: Agent): Record<string, unknown> | null {
  if (!Array.isArray(next[list]) || isDeepStrictEqual(next[list], before?.[list])) return next
  const items = signedItems(next[list], before?.[list], text, agent)
  return items && { ...next, [list]: items }
}

export function signed(next: Data, before: Data | null, text: string, agent?: Agent): Record<string, unknown> | null {
  if (!agent && !isSigned(next) && !(before && isSigned(before))) return next
  const { agent: sent, ...rest } = next
  const kept = before?.['agent']
  if (sent !== undefined && !isDeepStrictEqual(sent, kept)) return null
  const isNewText = !before || !isDeepStrictEqual(next[text], before[text])
  const signature = agent && isNewText ? signatureOf(agent) : kept
  const result: Record<string, unknown> = { ...rest, ...(signature !== undefined && { agent: signature }) }
  if (signature !== undefined) {
    if (before && (isNewText || before['edited'] === true)) result['edited'] = true
    else delete result['edited']
  }
  for (const list of LISTS) {
    if (!Array.isArray(next[list]) || isDeepStrictEqual(next[list], before?.[list])) continue
    const items = signedItems(next[list], before?.[list], text, agent)
    if (!items) return null
    result[list] = items
  }
  return result
}

const saidIn = (item: Data, at: string, isSaid: boolean): [string, unknown][] => [
  ...(isSaid ? [[at, item['text']] satisfies [string, unknown]] : []),
  ...LISTS.flatMap(list => itemsOf(item[list]).flatMap((inner, index) => (isData(inner) ? saidIn(inner, `${at}/${String(inner['id'] ?? index)}`, list === 'replies' || inner['kind'] === 'comment') : []))),
]

export const wordsSaid = (line: Data): Data => Object.fromEntries(saidIn(line, '', line['kind'] === 'comment'))

const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' ? !value.trim() : Array.isArray(value) && !value.length)

const contentsOf = (value: unknown): unknown => (Array.isArray(value) ? value.map((item: unknown) => (isData(item) ? { ...item, id: null } : item)) : value)

export const wroteWords = (next: Data, before: Data | null): boolean =>
  Object.entries(next).some(([field, value]) => !isEmpty(value) && !isDeepStrictEqual(contentsOf(value), contentsOf(before?.[field])))
