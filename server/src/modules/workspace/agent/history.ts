import type { ActivityItem } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import type { Mutation, MutationResult, Reader } from '../index.ts'
import { ACTIVITY_COLLECTION, ISSUES_COLLECTION } from '../work.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Entry = Pick<ActivityItem, 'kind' | 'text' | 'session' | 'replies' | 'attach' | 'at'> & { issue: string; who?: string }

export type NewEntry = { key: string; id: string }

export type HistoryWrites = {
  comment(tx: Tx, reader: Reader, agent: Agent, comment: NewEntry & { issue: string; text: string }): Promise<{ added: MutationResult | undefined; marked: MutationResult | null }>
}

export const entryPut = ({ records, platform: { clock } }: AgentParts, reader: Reader, { key, id }: NewEntry, entry: Entry): Mutation =>
  ({ mutationId: key, collection: ACTIVITY_COLLECTION, id, op: 'put', baseRev: 0, data: { who: records().storedPerson(reader), at: clock.now().toISOString(), ...entry } })

export const historyWrites = (parts: AgentParts): HistoryWrites => ({
  async comment(tx, reader, agent, { key, id, issue, text }) {
    const put = entryPut(parts, reader, { key, id }, { issue, kind: 'comment', text: text.trim(), replies: [], attach: [] })
    const records = parts.records()
    const [added] = await records.mutate(reader, 'browser', [put], { tx, agent })
    const about = added?.status === 'applied' ? (await records.get(reader.workspace, ISSUES_COLLECTION, issue, { tx }))?.data : null
    const isMarked = !about || (records.isOutside(about) && !about.web)
    return { added, marked: isMarked ? null : await records.markOutside(reader.workspace, 'server:workspace', { mutationId: `workspace:outside:${key}`, id: issue }, { tx }) }
  },
})
