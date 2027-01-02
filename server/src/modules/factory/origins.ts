import type { FactorySuggestion } from '../../../../shared/index.ts'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

type Data = Readonly<Record<string, unknown>>

const idsIn = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const SIGNS = ['agentWords', 'createdBy', 'textBy'] as const
export const ORIGIN_FIELDS = ['outside', 'tests', ...SIGNS] as const

export async function othersWords(records: Pick<WorkspaceHandle, 'list'>, tx: Tx, accountId: AccountId): Promise<(id: string, data: Data) => boolean> {
  const known = new Set<unknown>()
  for (const { data } of await records.list(accountId, 'factorySuggestions', { tx, fields: ['made', 'of', 'changes'] })) {
    const { made, of, changes } = (data ?? {}) as Partial<FactorySuggestion>
    if (made) known.add(made)
    if (of && idsIn(changes).some(change => (change as { state?: unknown } | null)?.state === 'accepted')) known.add(of)
  }
  for (const collection of ['feedback', 'feedbackThemes'] as const) {
    for (const { data } of await records.list<string>(accountId, collection, { tx, fields: ['requirements', 'workOrders'] })) for (const id of [...idsIn(data?.['requirements']), ...idsIn(data?.['workOrders'])]) known.add(id)
  }
  return (id, data) => data['outside'] === true || SIGNS.some(sign => !!data[sign]) || !!data['tests'] || known.has(id)
}
