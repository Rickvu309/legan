import { withKnownAgents, type PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { Change, WorkspaceRecord } from './index.ts'

export const WITH_AGENTS = ['computers', 'agentAccounts', 'aiSources'] as const
const OF_ONE_AGENT: ReadonlySet<string> = new Set(['agentAccounts', 'aiSources'])

export function recordFor<R extends Pick<WorkspaceRecord, 'collection' | 'data'>>(record: R, page: PageAgents): R | null {
  if (!record.data) return record
  if (record.collection === 'computers') return { ...record, data: withKnownAgents(record.data, page) }
  return OF_ONE_AGENT.has(record.collection) && !page.knows(record.data['agent']) ? null : record
}

export const changeFor = (change: Change, page: PageAgents): Change => recordFor(change, page) ?? { ...change, op: 'delete', data: null, deleted: true }
