import type { ActivityItem } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import type { Mutation, MutationResult, Reader } from '../index.ts'
import { ACTIVITY_COLLECTION } from '../work.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Entry = Pick<ActivityItem, 'kind' | 'text' | 'replies' | 'attach'> & { issue: string }

export type NewEntry = { key: string; id: string }

export type HistoryWrites = {
  comment(tx: Tx, reader: Reader, agent: Agent, comment: NewEntry & { issue: string; text: string }): Promise<MutationResult | undefined>
}

export const entryPut = ({ records, platform: { clock } }: AgentParts, reader: Reader, { key, id }: NewEntry, entry: Entry): Mutation =>
  ({ mutationId: key, collection: ACTIVITY_COLLECTION, id, op: 'put', baseRev: 0, data: { who: records().storedPerson(reader), at: clock.now().toISOString(), ...entry } })

export const historyWrites = (parts: AgentParts): HistoryWrites => ({
  async comment(tx, reader, agent, { key, id, issue, text }) {
    const put = entryPut(parts, reader, { key, id }, { issue, kind: 'comment', text: text.trim().replaceAll('<', ''), replies: [], attach: [] })
    return (await parts.records().mutate(reader, 'browser', [put], { tx, agent }))[0]
  },
})
