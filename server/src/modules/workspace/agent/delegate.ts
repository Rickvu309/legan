import type { Issue } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import type { Mutation, MutationResult, Reader } from '../index.ts'
import { storedPerson } from '../reading.ts'
import { ACTIVITY_COLLECTION, ISSUES_COLLECTION } from '../work.ts'
import { entryPut } from './history.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

const LEGAN = 'legan'
const UNSTARTED: readonly unknown[] = ['triage', 'backlog', 'todo']
const STARTED = { status: 'in-progress', line: 'changed status to In Progress' } as const

export type DelegateWrites = {
  delegateIssue(tx: Tx, reader: Reader, agent: Agent, work: { key: string; issue: string; session: string; newLine: () => Promise<string> }): Promise<MutationResult | null>
}

export const delegateWrites = (parts: AgentParts): DelegateWrites => ({
  async delegateIssue(tx, reader, agent, { key, issue, session, newLine }) {
    const records = parts.records()
    const stored = (await records.get(reader.workspace, ISSUES_COLLECTION, issue, { tx }))?.data
    const starts = UNSTARTED.includes(stored?.status)
    const person = storedPerson(reader.workspace, reader.person)
    const data: Partial<Issue> = {
      ...(stored?.delegate !== LEGAN && { delegate: LEGAN }),
      ...(!stored?.assignee && { assignee: person }),
      ...(starts && { status: STARTED.status }),
    }
    const isSaid = (await records.list(reader.workspace, ACTIVITY_COLLECTION, { issue, fields: ['kind', 'session'], tx })).some(({ data: line }) => line && 'session' in line && line.kind === 'session' && line.session === session)
    const now = parts.platform.clock.now().getTime()
    const lines = isSaid ? [] : [...(starts ? [{ kind: 'event' as const, who: person, text: STARTED.line }] : []), { kind: 'session' as const, who: LEGAN, session }]
    const entries: Mutation[] = []
    for (const [at, line] of lines.entries()) entries.push(entryPut(parts, reader, { key: `${key}:line:${at}`, id: await newLine() }, { issue, at: new Date(now + at).toISOString(), ...line }))
    const patches: Mutation[] = Object.keys(data).length ? [{ mutationId: key, collection: ISSUES_COLLECTION, id: issue, op: 'patch', data }] : []
    const results = await records.mutate<string>(reader, 'browser', [...patches, ...entries], { tx, agent })
    return patches.length ? results[0] ?? null : null
  },
})
