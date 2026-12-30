import type { AgentId, ListedAgent } from '../../../../shared/index.ts'
import { AGENT_IDS, listed } from '../../platform/agents/agentList.ts'

const folded = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim()

const namesOf = (id: AgentId, { name, command, maker }: ListedAgent): string[] => [id, name, command, maker].map(folded)

export function agentNamed(asked: string): AgentId | null {
  const wanted = folded(asked)
  return AGENT_IDS.find(id => namesOf(id, listed(id)!).includes(wanted)) ?? null
}

export const sameName = (one: string, other: string): boolean => folded(one) === folded(other)

const plainName = (name: string): string => name.replace(/[“”"\s]+/g, ' ').trim()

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
