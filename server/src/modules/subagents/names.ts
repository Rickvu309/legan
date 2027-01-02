import type { AgentId, ListedAgent } from '../../../../shared/index.ts'
import { AGENT_IDS, listed } from '../../platform/agents/agentList.ts'
import { shortened } from '../../platform/index.ts'
import { cleaned } from '../runs/index.ts'

const UNSEEN = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}\s]+/gu
const QUOTES = /[\u201c-\u201f\uff02"]/g
const MOST = 500

export const oneLine = (text: string): string => text.replace(UNSEEN, '').replace(BREAKS, ' ').trim()

export const plainName = (name: string): string => cleaned(oneLine(name.replace(QUOTES, ' ')))

export const quoted = (name: string, most = MOST): string => `“${shortened(plainName(name), most)}”`

const folded = (text: string): string => oneLine(text.normalize('NFKC')).toLowerCase().replace(QUOTES, '').replace(/ +/g, ' ').trim()

const namesOf = (id: AgentId, { name, command, maker }: ListedAgent): string[] => [id, name, command, maker].map(folded)

export function agentNamed(asked: string): AgentId | null {
  const wanted = folded(asked)
  return AGENT_IDS.find(id => namesOf(id, listed(id)!).includes(wanted)) ?? null
}

export const sameName = (one: string, other: string): boolean => folded(one) === folded(other)

export function uniqueNames(entries: readonly { id: string; name: string }[]): ReadonlyMap<string, string> {
  const count = Map.groupBy(entries, ({ name }) => folded(plainName(name)))
  const taken = new Set(count.keys())
  return new Map(entries.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map(({ id, name }) => {
    const plain = plainName(name)
    if (count.get(folded(plain))?.length === 1) return [id, plain]
    let n = 1
    while (taken.has(folded(`${plain} ${n}`))) n++
    taken.add(folded(`${plain} ${n}`))
    return [id, `${plain} ${n}`]
  }))
}
