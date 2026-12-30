import type { AgentId, ListedAgent } from '../../../../shared/index.ts'
import { AGENT_IDS, listed } from '../../platform/agents/agentList.ts'

const folded = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim()

const namesOf = (id: AgentId, { name, command, maker }: ListedAgent): string[] => [id, name, command, maker].map(folded)

export function agentNamed(asked: string): AgentId | null {
  const wanted = folded(asked)
  return AGENT_IDS.find(id => namesOf(id, listed(id)!).includes(wanted)) ?? null
}

export const sameName = (one: string, other: string): boolean => folded(one) === folded(other)

export function uniqueNames(entries: readonly { id: string; name: string }[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const taken = new Set(entries.map(({ name }) => folded(name)))
  const given = new Set<string>()
  for (const { id, name } of entries.toSorted((a, b) => (a.id < b.id ? -1 : 1))) {
    const plain = name.replace(/[“”"\s]+/g, ' ').trim()
    let shown = plain
    for (let n = 2; given.has(folded(shown)) || (shown !== plain && taken.has(folded(shown))); n++) shown = `${plain} ${n}`
    given.add(folded(shown))
    names.set(id, shown)
  }
  return names
}
