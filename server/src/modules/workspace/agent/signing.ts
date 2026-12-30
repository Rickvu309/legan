import { isDeepStrictEqual } from 'node:util'
import type { AgentSignature } from '../../../../../shared/index.ts'
import { cut } from '../../../platform/index.ts'

type Data = Readonly<Record<string, unknown>>

export type Agent = AgentSignature

const NAME_CHARS = 80
const LISTS = ['replies', 'value'] as const
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\s]+/gu

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

export const signatureOf = ({ id, name }: Agent): Agent => ({ id, name: cut(name.normalize('NFC').replace(UNSEEN, ' ').trim(), NAME_CHARS) || 'Agent' })

const earlierOf = (item: Data, before: readonly unknown[]): Data | null =>
  before.filter(isData).find(one => (item['id'] === undefined ? isDeepStrictEqual(one, item) : one['id'] === item['id'])) ?? null

export function signed(next: Data, before: Data | null, text: string, agent?: Agent): Record<string, unknown> | null {
  const { agent: sent, ...rest } = next
  const kept = before?.['agent']
  if (sent !== undefined && !isDeepStrictEqual(sent, kept)) return null
  const isWritten = !!agent && (!before || !isDeepStrictEqual(next[text], before[text]))
  const signature = isWritten ? signatureOf(agent) : kept
  const result: Record<string, unknown> = { ...rest, ...(signature !== undefined && { agent: signature }) }
  for (const list of LISTS) {
    if (!Array.isArray(next[list]) || isDeepStrictEqual(next[list], before?.[list])) continue
    const earlier = itemsOf(before?.[list])
    const items = next[list].map((item: unknown) => (isData(item) ? signed(item, earlierOf(item, earlier), text, agent) : item))
    if (items.includes(null)) return null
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

export const wroteWords = (next: Data, before: Data | null): boolean =>
  Object.entries(next).some(([field, value]) => !isEmpty(value) && !isDeepStrictEqual(value, before?.[field]))
